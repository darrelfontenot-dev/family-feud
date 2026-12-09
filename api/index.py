"""Family Feud API (FastAPI on Vercel, data in Supabase). The front end is static files in ../public."""

from __future__ import annotations

import logging
import os
import re
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import anyio.to_thread  # noqa: E402
from fastapi import FastAPI, HTTPException, Query, Request  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, Response  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from starlette.concurrency import run_in_threadpool  # noqa: E402

import importer  # noqa: E402
import modfeed  # noqa: E402
import rooms  # noqa: E402
import store  # noqa: E402

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("family-feud")

PUBLIC_DIR = Path(__file__).resolve().parent.parent / "public"
MAX_UPLOAD_BYTES = 4 * 1024 * 1024  # Vercel rejects request bodies over 4.5 MB
GAME_ID_RE = re.compile(r"^[\w .&'()\-]{1,60}$")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
LOCAL_DEV = os.environ.get("LOCAL_DEV", "").lower() in {"1", "true", "yes"}

app = FastAPI(title="Family Feud", docs_url=None, redoc_url=None)


async def _call(fn, *args):
    """Run blocking database work off the event loop (long polls hold a thread while they wait)."""
    limiter = anyio.to_thread.current_default_thread_limiter()
    if limiter.total_tokens < 200:
        limiter.total_tokens = 200
    return await run_in_threadpool(fn, *args)


def is_admin(request: Request) -> bool:
    if LOCAL_DEV:
        return True
    supplied = request.headers.get("x-admin-key", "")
    return bool(ADMIN_PASSWORD) and secrets.compare_digest(supplied.encode(), ADMIN_PASSWORD.encode())


def require_admin(request: Request) -> str:
    if not is_admin(request):
        raise HTTPException(status_code=403, detail="Only the question manager can change surveys. Check the admin password.")
    return "admin"


def _game_id(raw: str) -> str:
    game_id = raw.strip()
    if not GAME_ID_RE.match(game_id):
        raise HTTPException(status_code=400, detail="Survey set names can use letters, numbers, spaces and . & ' ( ) -")
    return game_id


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/me")
def me(request: Request) -> dict:
    return {"isAdmin": is_admin(request), "adminConfigured": bool(ADMIN_PASSWORD) or LOCAL_DEV, "canStore": store.database_configured()}


@app.get("/api/games")
def games() -> JSONResponse:
    return JSONResponse(store.list_games(), headers={"Cache-Control": "no-store"})


def _load(game_id: str) -> dict:
    try:
        found = store.get_game(game_id)
    except Exception as exc:  # noqa: BLE001
        log.exception("loading game %s failed", game_id)
        raise HTTPException(status_code=502, detail="The survey table could not be read.") from exc
    if found is None:
        raise HTTPException(status_code=404, detail="That survey set does not exist.")
    return found


@app.get("/api/games/{game_id}")
def game(game_id: str) -> JSONResponse:
    return JSONResponse(_load(game_id), headers={"Cache-Control": "no-store"})


@app.get("/api/admin/template")
def template() -> Response:
    return Response(
        importer.build_template(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="family-feud-template.xlsx"'},
    )


@app.get("/api/games/{game_id}/download")
def download_game(game_id: str) -> Response:
    """The Excel template filled in with one survey set, ready to edit and upload again."""
    found = _load(game_id)
    safe = re.sub(r"[^\w .\-]", "", game_id).strip() or "survey"
    return Response(
        importer.build_template(found),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe}.xlsx"', "Cache-Control": "no-store"},
    )


@app.post("/api/admin/import")
async def import_questions(
    request: Request,
    game_id: str = Query(..., description="Name of the survey set to create or replace"),
    filename: str = Query("upload.xlsx"),
) -> dict:
    user = require_admin(request)
    name = _game_id(game_id)
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="The file is empty.")
    if len(body) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 4 MB.")
    try:
        rows, warnings = importer.parse_upload(body, filename, name)
    except importer.ImportProblem as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # A "Set" column in the file may split it into several sets.
    by_game: dict[str, list[dict]] = {}
    for row in rows:
        by_game.setdefault(_game_id(row["game_id"]), []).append(row)
    try:
        for set_name, set_rows in by_game.items():
            for i, row in enumerate(set_rows):
                row["sort_order"] = i
            await _call(store.replace_game, set_name, set_rows, user)
    except Exception as exc:  # noqa: BLE001
        log.exception("importing surveys failed")
        raise HTTPException(status_code=502, detail=f"Saving to the survey table failed: {exc}") from exc
    return {"imported": {k: len(v) for k, v in by_game.items()}, "warnings": warnings[:50]}


@app.delete("/api/admin/games/{game_id}")
def delete_game(game_id: str, request: Request) -> dict:
    require_admin(request)
    name = _game_id(game_id)
    try:
        store.delete_game(name)
    except Exception as exc:  # noqa: BLE001
        log.exception("deleting %s failed", name)
        raise HTTPException(status_code=502, detail="Deleting from the survey table failed.") from exc
    return {"deleted": name}


# ---------------------------------------------------------------------------- live rooms (player buzzers)


@app.exception_handler(rooms.RoomProblem)
async def room_problem(_: Request, exc: rooms.RoomProblem) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, status_code=exc.status)


async def _json(request: Request) -> dict:
    try:
        body = await request.json()
    except ValueError:
        body = None
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Expected a JSON object.")
    return body


NO_STORE = {"Cache-Control": "no-store"}


@app.post("/api/rooms")
async def room_create() -> dict:
    try:
        return await _call(rooms.create)
    except Exception as exc:  # noqa: BLE001
        log.exception("creating a game code failed")
        raise HTTPException(
            status_code=503,
            detail="The game database is not reachable, so no game code could be made. Check DATABASE_URL in the Vercel project settings.",
        ) from exc


@app.post("/api/rooms/{code}/restore")
async def room_restore(code: str, request: Request) -> dict:
    body = await _json(request)
    roster = body.get("roster") if isinstance(body.get("roster"), list) else []
    return await _call(rooms.restore, code, str(body.get("hostKey", "")), [r for r in roster if isinstance(r, dict)])


@app.get("/api/rooms/{code}/host")
async def room_host_poll(code: str, key: str = Query(...), since: int = Query(-1), after: int = Query(0)) -> JSONResponse:
    def work() -> dict:
        return rooms.host_poll(rooms.host_room(code, key), since, after)

    return JSONResponse(await _call(work), headers=NO_STORE)


@app.post("/api/rooms/{code}/start")
async def room_start(code: str, key: str = Query(...)) -> dict:
    return {"players": await _call(lambda: rooms.start(rooms.host_room(code, key)))}


@app.post("/api/rooms/{code}/kick")
async def room_kick(code: str, request: Request, key: str = Query(...)) -> dict:
    body = await _json(request)
    await _call(lambda: rooms.kick(rooms.host_room(code, key), str(body.get("id", ""))))
    return {"ok": True}


@app.post("/api/rooms/{code}/move")
async def room_move(code: str, request: Request, key: str = Query(...)) -> dict:
    body = await _json(request)
    await _call(lambda: rooms.move(rooms.host_room(code, key), str(body.get("id", "")), body.get("team")))
    return {"ok": True}


@app.post("/api/rooms/{code}/state")
async def room_state(code: str, request: Request, key: str = Query(...)) -> dict:
    body = await _json(request)
    if len(str(body)) > 20000:
        raise HTTPException(status_code=413, detail="State too large.")
    await _call(lambda: rooms.set_state(rooms.host_room(code, key), body))
    return {"ok": True}


@app.delete("/api/rooms/{code}")
async def room_close(code: str, key: str = Query(...)) -> dict:
    await _call(lambda: rooms.close(rooms.host_room(code, key)))
    return {"ok": True}


@app.post("/api/rooms/{code}/join")
async def room_join(code: str, request: Request) -> dict:
    body = await _json(request)
    token = body.get("token")
    return await _call(lambda: rooms.join(rooms.get(code), str(body.get("name", "")), body.get("team"), token if isinstance(token, str) else None))


@app.get("/api/rooms/{code}/player")
async def room_player_poll(code: str, token: str = Query(...), since: int = Query(-1)) -> JSONResponse:
    return JSONResponse(await _call(lambda: rooms.player_poll(rooms.get(code), token, since)), headers=NO_STORE)


@app.post("/api/rooms/{code}/buzz")
async def room_buzz(code: str, request: Request) -> dict:
    body = await _json(request)
    await _call(lambda: rooms.buzz(rooms.get(code), str(body.get("token", ""))))
    return {"ok": True}


# ---------------------------------------------------------------------------- moderator answer feed


@app.exception_handler(modfeed.FeedProblem)
async def feed_problem(_: Request, exc: modfeed.FeedProblem) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, status_code=exc.status)


@app.post("/api/mod")
async def mod_open(request: Request) -> dict:
    body = await _json(request)
    try:
        return await _call(modfeed.open_feed, str(body.get("id") or ""), str(body.get("hostKey") or ""), str(body.get("viewKey") or ""))
    except modfeed.FeedProblem:
        raise
    except Exception as exc:  # noqa: BLE001
        log.exception("opening the moderator feed failed")
        raise HTTPException(
            status_code=503,
            detail="The game database is not reachable. Check DATABASE_URL in the Vercel project settings.",
        ) from exc


@app.post("/api/mod/{fid}/state")
async def mod_state(fid: str, request: Request, key: str = Query(...)) -> dict:
    body = await _json(request)
    if len(str(body)) > modfeed.MAX_STATE_CHARS:
        raise HTTPException(status_code=413, detail="State too large.")
    await _call(lambda: modfeed.set_state(modfeed.host_feed(fid, key), body))
    return {"ok": True}


@app.post("/api/mod/{fid}/cmd")
async def mod_command(fid: str, request: Request, view: str = Query(...)) -> dict:
    body = await _json(request)
    args = body.get("args", [])
    await _call(lambda: modfeed.push_command(modfeed.view_feed(fid, view), str(body.get("name") or ""), args))
    return {"ok": True}


@app.get("/api/mod/{fid}/cmds")
async def mod_commands(fid: str, key: str = Query(...), since: int = Query(-1)) -> JSONResponse:
    return JSONResponse(await _call(lambda: modfeed.poll_commands(modfeed.host_feed(fid, key), since)), headers=NO_STORE)


@app.get("/api/mod/{fid}")
async def mod_poll(fid: str, view: str = Query(...), since: int = Query(-1)) -> JSONResponse:
    return JSONResponse(await _call(lambda: modfeed.poll(modfeed.view_feed(fid, view), since)), headers=NO_STORE)


# ---------------------------------------------------------------------------- local development only
# On Vercel the files in public/ are served by the CDN before a request reaches this app.

if PUBLIC_DIR.is_dir():

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(PUBLIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})

    class RevalidatedStatic(StaticFiles):
        def file_response(self, *args, **kwargs):
            response = super().file_response(*args, **kwargs)
            response.headers["Cache-Control"] = "no-cache"
            return response

    app.mount("/static", RevalidatedStatic(directory=PUBLIC_DIR / "static"), name="static")

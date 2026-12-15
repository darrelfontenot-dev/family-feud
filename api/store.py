"""Survey storage in Supabase Postgres, with built-in sets.

A saved copy (an upload in Manage questions) wins over the built-in set of the same name. If no database is
configured (or it cannot be read) the built-in sets are served and the response says so.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import db

log = logging.getLogger("family-feud")

BASE_DIR = Path(__file__).resolve().parent
SOURCE = "supabase"
BUILTINS = {"family-favorites": "family-favorites.json", "holiday-fun": "holiday-fun.json", "sports-showdown": "sports-showdown.json"}
BUILTINS.update({i: i + ".json" for i in (
    "movie-night", "kitchen-cooking", "road-trip", "back-to-school", "pets-animals", "summer-vacation", "halloween", "birthday-party",
    "office-life", "music-concerts", "fast-food", "at-the-beach", "technology", "weddings", "thanksgiving")})
_builtin: dict[str, dict[str, Any]] = {}


def database_configured() -> bool:
    return db.configured()


def build_game(game_id: str, rows: list[dict[str, Any]], source: str) -> dict[str, Any]:
    """Group flat answer rows into rounds -> questions -> ranked answers (the shape the front end plays)."""
    rounds: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for row in sorted(rows, key=lambda r: r.get("sort_order") or 0):
        rounds.setdefault(row["round"], {}).setdefault(row["question"], []).append({"text": row["answer"], "points": int(row["points"])})

    def number(key: str) -> int:
        return int(key) if key.isdigit() else 0

    def questions(key: str) -> list[dict[str, Any]]:
        return [{"question": q, "answers": sorted(a, key=lambda x: -x["points"])} for q, a in rounds.get(key, {}).items()]

    main = [questions(k) for k in sorted((k for k in rounds if k != "fm"), key=number)]
    return {
        "id": game_id, "title": game_id, "source": source,
        "rounds": [q for group in main for q in group],
        "fastMoney": questions("fm"),
    }


def builtin_game(game_id: str) -> dict[str, Any]:
    if game_id not in _builtin:
        game = json.loads((BASE_DIR / BUILTINS[game_id]).read_text(encoding="utf-8"))
        game["source"] = "sample"
        _builtin[game_id] = game
    return _builtin[game_id]


def _summary(game: dict[str, Any], source: str, updated: str | None = None) -> dict[str, Any]:
    return {
        "id": game["id"], "title": game["title"], "rounds": len(game["rounds"]), "fastMoney": len(game.get("fastMoney") or []),
        "source": source, "updated": updated,
    }


def _builtin_summaries() -> list[dict[str, Any]]:
    return [_summary(builtin_game(i), "sample") for i in BUILTINS]


def list_games() -> dict[str, Any]:
    """{'games': [...], 'source': 'supabase'|'sample', 'warning': str|None}"""
    if not database_configured():
        return {"games": _builtin_summaries(), "source": "sample", "warning": "No database is configured, so only the built-in surveys are shown."}
    try:
        rows = db.fetch_all(
            """
            SELECT game_id,
                   count(DISTINCT CASE WHEN round <> 'fm' THEN round || ':' || question END) AS rounds,
                   count(DISTINCT CASE WHEN round = 'fm' THEN question END) AS fm,
                   max(updated_at) AS updated
            FROM ff_questions GROUP BY game_id ORDER BY game_id
            """
        )
    except Exception as exc:  # noqa: BLE001
        log.warning("could not read ff_questions: %s", exc)
        return {"games": _builtin_summaries(), "source": "sample", "warning": "The survey table could not be read, so only the built-in surveys are shown."}
    games = [
        {
            "id": r["game_id"], "title": r["game_id"], "rounds": int(r["rounds"]), "fastMoney": int(r["fm"]), "source": SOURCE,
            "updated": r["updated"].isoformat() if r["updated"] else None,
        }
        for r in rows
    ]
    games += [s for s in _builtin_summaries() if s["id"] not in {g["id"] for g in games}]
    return {"games": games, "source": SOURCE, "warning": None}


def get_game(game_id: str) -> dict[str, Any] | None:
    rows: list[dict[str, Any]] = []
    if database_configured():
        try:
            rows = db.fetch_all("SELECT round, question, answer, points, sort_order FROM ff_questions WHERE game_id = %s ORDER BY sort_order", (game_id,))
        except Exception:  # noqa: BLE001
            if game_id not in BUILTINS:
                raise
            log.warning("could not read saved copy of %s; using the built-in set", game_id)
    if rows:
        return build_game(game_id, rows, SOURCE)
    return builtin_game(game_id) if game_id in BUILTINS else None


def replace_game(game_id: str, rows: list[dict[str, Any]], user: str) -> None:
    """Replace one survey set. Other sets are untouched."""
    if not database_configured():
        raise RuntimeError("No database is configured for this app.")
    params = [(game_id, r["round"], r["question"], r["answer"], int(r["points"]), int(r["sort_order"]), user) for r in rows]
    with db.connection() as conn:
        with conn.transaction():
            conn.execute("DELETE FROM ff_questions WHERE game_id = %s", (game_id,))
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO ff_questions (game_id, round, question, answer, points, sort_order, updated_by) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                    params,
                )


def delete_game(game_id: str) -> None:
    if not database_configured():
        raise RuntimeError("No database is configured for this app.")
    db.run("DELETE FROM ff_questions WHERE game_id = %s", (game_id,))

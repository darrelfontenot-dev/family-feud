"""Turn an uploaded Excel / CSV file into survey rows, and build the blank template (or a filled-in one).

One row per answer: Set, Round, Question, Answer, Points. Round is 1, 2, 3 ... for the main rounds or
"Fast Money". Column names are matched loosely, so a file the question writers already have usually loads.
"""

from __future__ import annotations

import csv
import io
import re
from typing import Any

MAX_ROWS = 3000
MAX_ANSWERS = 8
HEADERS = ["Set", "Round", "Question", "Answer", "Points"]

_ALIASES: dict[str, set[str]] = {
    "game_id": {"set", "game", "gameid", "surveyset", "questionset", "board"},
    "round": {"round", "roundnumber", "stage"},
    "question": {"question", "survey", "prompt", "surveyquestion"},
    "answer": {"answer", "response", "surveyanswer"},
    "points": {"points", "score", "value", "pts", "count"},
}


class ImportProblem(ValueError):
    """The file cannot be turned into a usable survey set."""


def _norm(header: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(header or "").lower())


def _column_map(header_row: list[Any]) -> dict[str, int]:
    found: dict[str, int] = {}
    for idx, cell in enumerate(header_row):
        key = _norm(cell)
        for canonical, names in _ALIASES.items():
            if key in names and canonical not in found:
                found[canonical] = idx
    return found


def parse_round(raw: Any) -> str | None:
    text = str(raw or "").strip().lower()
    if not text:
        return None
    if "fast" in text or "money" in text or text in {"fm", "f"}:
        return "fm"
    match = re.search(r"\d+", text)
    return str(int(match.group())) if match else None


def _read_table(data: bytes, filename: str) -> list[list[Any]]:
    if filename.lower().endswith(".csv"):
        text = data.decode("utf-8-sig", errors="replace")
        return [row for row in csv.reader(io.StringIO(text))]
    try:
        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001
        raise ImportProblem("That file could not be read. Upload an .xlsx or .csv file.") from exc
    sheet = wb.worksheets[0]
    return [list(row) for row in sheet.iter_rows(values_only=True)]


def parse_upload(data: bytes, filename: str, default_game: str) -> tuple[list[dict[str, Any]], list[str]]:
    table = _read_table(data, filename)
    header_at = next((i for i, row in enumerate(table[:10]) if {"question", "answer"} <= set(_column_map(row))), None)
    if header_at is None:
        raise ImportProblem("Could not find the column headings. The first row needs Round, Question, Answer and Points.")
    cols = _column_map(table[header_at])
    if "points" not in cols:
        raise ImportProblem("The file needs a Points column.")
    warnings: list[str] = []
    rows: list[dict[str, Any]] = []
    last_round, last_question, last_game = None, "", default_game
    for line_no, row in enumerate(table[header_at + 1:], start=header_at + 2):
        def cell(name: str) -> str:
            i = cols.get(name)
            return str(row[i]).strip() if i is not None and i < len(row) and row[i] is not None else ""

        if not any(str(c or "").strip() for c in row):
            continue
        game_id = cell("game_id") or last_game
        round_key = parse_round(cell("round")) or last_round
        question = cell("question") or last_question
        answer = cell("answer")
        if not answer:
            continue
        if round_key is None or not question:
            warnings.append(f"Row {line_no}: needs a round and a question, skipped.")
            continue
        try:
            points = int(float(cell("points").replace(",", "")))
        except ValueError:
            warnings.append(f"Row {line_no}: points must be a number, skipped.")
            continue
        last_game, last_round, last_question = game_id, round_key, question
        rows.append({"game_id": game_id, "round": round_key, "question": question[:300], "answer": answer[:80], "points": points})
        if len(rows) > MAX_ROWS:
            raise ImportProblem(f"The file has more than {MAX_ROWS} answers.")
    if not rows:
        raise ImportProblem("No answers were found in the file.")

    counts: dict[tuple[str, str, str], int] = {}
    for r in rows:
        key = (r["game_id"], r["round"], r["question"])
        counts[key] = counts.get(key, 0) + 1
    for (game_id, round_key, question), n in counts.items():
        if n > MAX_ANSWERS:
            warnings.append(f'"{question[:50]}" has {n} answers; the board shows at most {MAX_ANSWERS}, so only the top {MAX_ANSWERS} are used.')
    kept: list[dict[str, Any]] = []
    seen: dict[tuple[str, str, str], int] = {}
    for r in sorted(rows, key=lambda x: -x["points"]):
        key = (r["game_id"], r["round"], r["question"])
        seen[key] = seen.get(key, 0) + 1
        if seen[key] <= MAX_ANSWERS:
            kept.append(r)
    order = {id(r): i for i, r in enumerate(rows)}
    kept.sort(key=lambda r: order[id(r)])
    for i, r in enumerate(kept):
        r["sort_order"] = i
    return kept, warnings


def _template_rows(game: dict[str, Any] | None) -> list[list[Any]]:
    if game is None:
        sample = [
            ("1", "Name something you take to the beach", [("Towel", 35), ("Sunscreen", 25), ("Umbrella", 15), ("Sunglasses", 10), ("Snacks", 8), ("Book", 5)]),
            ("Fast Money", "Name a fruit that is red", [("Apple", 40), ("Strawberry", 25), ("Cherry", 15), ("Raspberry", 10), ("Watermelon", 8)]),
        ]
        return [["My Survey", rnd, q, a, p] for rnd, q, answers in sample for a, p in answers]
    out: list[list[Any]] = []
    for i, q in enumerate(game["rounds"], start=1):
        out += [[game["title"], i, q["question"], a["text"], a["points"]] for a in q["answers"]]
    for q in game.get("fastMoney") or []:
        out += [[game["title"], "Fast Money", q["question"], a["text"], a["points"]] for a in q["answers"]]
    return out


def build_template(game: dict[str, Any] | None = None) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Survey"
    ws.append(HEADERS)
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for row in _template_rows(game):
        ws.append(row)
    for col, width in zip("ABCDE", (22, 12, 60, 24, 10)):
        ws.column_dimensions[col].width = width
    help_sheet = wb.create_sheet("How to fill this in")
    for line in (
        "One row per answer, with the highest-scoring answer first.",
        "Round: 1, 2, 3 ... for the main rounds, or Fast Money for the Fast Money questions.",
        "Repeat the Round and Question on every row of a question (or leave them blank to continue the one above).",
        "Points: how many people gave that answer (the survey count). Up to 8 answers per question.",
        "Set: the name of the survey set. Uploading to a set that already exists replaces it.",
    ):
        help_sheet.append([line])
    help_sheet.column_dimensions["A"].width = 110
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

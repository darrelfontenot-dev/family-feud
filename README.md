# Family Feud

A host-run Family Feud game. Static front end in `public/`, FastAPI backend in `api/`, data in Supabase, hosted on Vercel.

## Setup

1. **Supabase**: create a project, run [schema.sql](schema.sql) in the SQL editor, and copy the **Transaction pooler** connection string (port 6543) as `DATABASE_URL`.
2. **Vercel**: import this repo (Framework preset: Other) and set the environment variables:
   - `DATABASE_URL`
   - `ADMIN_PASSWORD` (unlocks Manage Surveys)
3. Deploy. Everyone, players included, uses the same site URL.

## Playing

- Pick a survey set, name the teams and press **Start Game**. At the face-off press `A` (Team 1) or `L` (Team 2), or let players buzz from their phones (**Their Own Phones** shows a code and QR).
- Open the **Moderator Link** on a phone to see the answers and run every host button privately.
- Keys: `Space` next step, `1`-`8` the answer given, `X` strike, `U` undo, `H` host panel, `M` sound, `F` full screen.

## Surveys

**Manage Surveys** uploads Excel/CSV files with one row per answer (Set, Round, Question, Answer, Points; round `Fast Money` for Fast Money). Built-in sets can be downloaded, edited and uploaded back to override them.

## Sounds

The mp3 files in `public/static/sounds/` are mapped to game events in `FILES` in `public/static/js/audio.js` (see the README there). Events without a file use built-in synthesised sounds.

## Run locally

```powershell
py -m pip install -r requirements.txt
$env:LOCAL_DEV = '1'
py -m uvicorn api.index:app --port 8766
```

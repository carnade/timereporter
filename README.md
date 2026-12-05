# Time Report

Internal time reporting. React frontend + Python (FastAPI) backend, stored in a local SQLite file. Everything runs in **one container**.

## Run

```bash
docker compose up -d --build
```

Open http://localhost:6101 (or http://<nas-ip>:6101). Port and bind address can be changed in `.env` (`cp .env.example .env`); without a `.env` the defaults are used. The container has a healthcheck (`docker compose ps` shows `healthy`) and restarts after a reboot.

## Data

- The database is a plain file, `./data/timereport.db`, bind-mounted into the container. Rebuilding or recreating the container never touches it. Only deleting the `data` folder does.
- If `./data` doesn't exist, it is created on first start, and the app creates the database inside it.
- **Backup:** `./scripts/backup.sh` writes `data/backups/timereport-<timestamp>.db`. It uses SQLite's online backup, so it is safe while people are reporting, and verifies the copy before keeping it. It keeps the newest 14 (`KEEP=30 ./scripts/backup.sh` to change).
- **Restore:** `docker compose down && cp data/backups/<file>.db data/timereport.db && docker compose up -d`

## Running on the QNAP NAS

Same layout as the other stacks on the NAS: the project lives in `/share/Container/timereport` and its data in `/share/Container/timereport/data`.

**1. Preflight** (once). SSH must be enabled on the NAS (Control Panel → Network & File Services → Telnet / SSH). On the laptop:

```bash
cp .env.example .env              # set REMOTE_HOST=admin@<nas-ip>
ssh-copy-id admin@<nas-ip>        # key login, so the script doesn't hang on a password
./scripts/deploy_nas.sh --check   # verifies SSH and that `docker compose` (v2) works on the NAS
```

**2. Deploy / update.** Same command the first time and for every later update:

```bash
./scripts/deploy_nas.sh
```

It streams the code over ssh (not `scp`, which fails on QTS with *"subsystem request failed on channel 0"* because QTS has no SFTP by default), then runs `docker compose up -d --build` on the NAS. The image is built on the NAS, so Intel and ARM models both work; the first build takes a few minutes. **`data/`, `backups/` and `.env` are never copied**, so a deploy can't overwrite the NAS database.

**3. Moving your existing data** (optional, once). Stop it on the NAS, copy the file over, start again:

```bash
ssh admin@<nas-ip> '. /etc/profile; cd /share/Container/timereport && docker compose stop'
cat data/timereport.db | ssh admin@<nas-ip> 'cat > /share/Container/timereport/data/timereport.db'
ssh admin@<nas-ip> '. /etc/profile; cd /share/Container/timereport && docker compose start'
```

**Gotchas**
- Non-interactive ssh on QTS doesn't load the profile, so `docker` isn't on PATH. That's why the commands above start with `. /etc/profile`. The scripts handle it themselves.
- If the page doesn't load from other machines, check the QNAP firewall (Control Panel → Security) allows port 6101.
- On the NAS, run backups with `./scripts/backup.sh` in `/share/Container/timereport` or schedule it with cron, and/or include the `data` folder in the NAS backup job.

## Features

- **Time report** – week grid Monday–Sunday, ISO weeks for 2026–2027. Prev/next arrows, year + week pickers, "This week". Hours save automatically when you leave a cell (accepts `7,5` or `7.5`). Max 24 h per day. "Copy task rows from last week" adds last week's tasks as empty rows.
- **Red days** – Swedish public holidays (plus midsommar-, jul- and nyårsafton) are shown in red with their name.
- **Autofill week** – replaces the shown week with the user's Base schedule (asks first if the week already has hours). Red days are left untouched.
- **Copy hours from week** – replaces the shown week with the hours from any chosen week (red days in the target week are left untouched).
- **Base schedule** – each user's standard week (tasks × Mon–Sun hours).
- **Users** – add/remove. Choose who is reporting in the top-right "Reporting as" (remembered in the browser). No passwords.
- **Tasks** – add/remove; pick them as rows in the week view.
- **Export** – choose first month, 1–12 months, one user or all. PDF (default; one section per user with logo and month summary), Excel or CSV (semicolon, decimal comma – opens directly in Swedish Excel). **Add details** (off by default) adds the per-day rows grouped by ISO week: after the summary in the PDF, a Details sheet in Excel. With details on, **Details on separate page** (also off by default) forces a page break before them in the PDF. CSV is always the detail rows, so neither checkbox applies there.

Removing a user or task hides it from lists but keeps its reported hours, so old exports stay correct.

## Development

```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/uvicorn app:app --reload
cd frontend && npm install && npm run dev   # http://localhost:5173, proxies /api to :8000
```

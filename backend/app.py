"""Time reporting – FastAPI backend with a local SQLite file."""
import csv
import io
import os
import sqlite3
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from pydantic import BaseModel, Field

DB_PATH = Path(os.environ.get("DB_PATH", Path(__file__).parent / "data" / "timereport.db"))
STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).parent / "static"))
MIN_DATE = date(2025, 12, 29)  # Monday of ISO week 1, 2026
MAX_DATE = date(2028, 1, 2)    # Sunday of ISO week 52, 2027


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with db() as con:
        con.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS entries (
                user_id INTEGER NOT NULL REFERENCES users(id),
                task_id INTEGER NOT NULL REFERENCES tasks(id),
                day TEXT NOT NULL,
                hours REAL NOT NULL,
                PRIMARY KEY (user_id, task_id, day)
            );
            CREATE TABLE IF NOT EXISTS schedule (
                user_id INTEGER NOT NULL REFERENCES users(id),
                task_id INTEGER NOT NULL REFERENCES tasks(id),
                weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
                hours REAL NOT NULL,
                PRIMARY KEY (user_id, task_id, weekday)
            );
            """
        )


@contextmanager
def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        yield con
        con.commit()
    finally:
        con.close()


app = FastAPI(title="Time Report")


@app.on_event("startup")
def _startup():
    init_db()


@app.get("/api/health")
def health():
    with db() as con:
        con.execute("SELECT 1").fetchone()
    return {"ok": True}


# ---------- Users & tasks (same shape, soft delete keeps history intact) ----------

class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)


def _list(table):
    with db() as con:
        rows = con.execute(f"SELECT id, name FROM {table} WHERE active = 1 ORDER BY name COLLATE NOCASE").fetchall()
    return [dict(r) for r in rows]


def _create(table, body: NameIn):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Name is required")
    with db() as con:
        dup = con.execute(f"SELECT 1 FROM {table} WHERE active = 1 AND name = ? COLLATE NOCASE", (name,)).fetchone()
        if dup:
            raise HTTPException(409, f"'{name}' already exists")
        cur = con.execute(f"INSERT INTO {table} (name) VALUES (?)", (name,))
        return {"id": cur.lastrowid, "name": name}


def _remove(table, item_id: int):
    with db() as con:
        cur = con.execute(f"UPDATE {table} SET active = 0 WHERE id = ? AND active = 1", (item_id,))
        if cur.rowcount == 0:
            raise HTTPException(404, "Not found")
    return {"ok": True}


@app.get("/api/users")
def list_users():
    return _list("users")


@app.post("/api/users")
def create_user(body: NameIn):
    return _create("users", body)


@app.delete("/api/users/{item_id}")
def delete_user(item_id: int):
    return _remove("users", item_id)


@app.get("/api/tasks")
def list_tasks():
    return _list("tasks")


@app.post("/api/tasks")
def create_task(body: NameIn):
    return _create("tasks", body)


@app.delete("/api/tasks/{item_id}")
def delete_task(item_id: int):
    return _remove("tasks", item_id)


# ---------- Time entries ----------

def _check_day(d: date):
    if not (MIN_DATE <= d <= MAX_DATE):
        raise HTTPException(400, "Date outside supported range (2026–2027)")


@app.get("/api/entries")
def get_entries(user_id: int, start: date, end: date):
    with db() as con:
        rows = con.execute(
            """SELECT e.task_id, t.name AS task_name, e.day, e.hours
               FROM entries e JOIN tasks t ON t.id = e.task_id
               WHERE e.user_id = ? AND e.day BETWEEN ? AND ?""",
            (user_id, start.isoformat(), end.isoformat()),
        ).fetchall()
    return [dict(r) for r in rows]


class EntryIn(BaseModel):
    user_id: int
    task_id: int
    day: date
    hours: float = Field(ge=0, le=24)


@app.put("/api/entries")
def put_entry(e: EntryIn):
    _check_day(e.day)
    with db() as con:
        if e.hours == 0:
            con.execute("DELETE FROM entries WHERE user_id=? AND task_id=? AND day=?",
                        (e.user_id, e.task_id, e.day.isoformat()))
        else:
            total_other = con.execute(
                "SELECT COALESCE(SUM(hours),0) FROM entries WHERE user_id=? AND day=? AND task_id<>?",
                (e.user_id, e.day.isoformat(), e.task_id),
            ).fetchone()[0]
            if total_other + e.hours > 24:
                raise HTTPException(400, "More than 24 hours in one day")
            con.execute(
                """INSERT INTO entries (user_id, task_id, day, hours) VALUES (?,?,?,?)
                   ON CONFLICT(user_id, task_id, day) DO UPDATE SET hours = excluded.hours""",
                (e.user_id, e.task_id, e.day.isoformat(), e.hours),
            )
    return {"ok": True}


class RowDelete(BaseModel):
    user_id: int
    task_id: int
    start: date
    end: date


@app.post("/api/entries/clear-row")
def clear_row(r: RowDelete):
    with db() as con:
        con.execute("DELETE FROM entries WHERE user_id=? AND task_id=? AND day BETWEEN ? AND ?",
                    (r.user_id, r.task_id, r.start.isoformat(), r.end.isoformat()))
    return {"ok": True}


# ---------- Swedish public holidays ("röda dagar") ----------

def _easter(y: int) -> date:
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = (h + l - 7 * m + 114) % 31 + 1
    return date(y, month, day)


def swedish_holidays(y: int) -> dict[date, str]:
    """Official red days plus the de facto days off (midsommar-, jul- and nyårsafton)."""
    e = _easter(y)
    midsummer_eve = date(y, 6, 19) + timedelta(days=(4 - date(y, 6, 19).weekday()) % 7)
    all_saints = date(y, 10, 31) + timedelta(days=(5 - date(y, 10, 31).weekday()) % 7)
    return {
        date(y, 1, 1): "Nyårsdagen",
        date(y, 1, 6): "Trettondedag jul",
        e - timedelta(days=2): "Långfredagen",
        e: "Påskdagen",
        e + timedelta(days=1): "Annandag påsk",
        date(y, 5, 1): "Första maj",
        e + timedelta(days=39): "Kristi himmelsfärd",
        e + timedelta(days=49): "Pingstdagen",
        date(y, 6, 6): "Nationaldagen",
        midsummer_eve: "Midsommarafton",
        midsummer_eve + timedelta(days=1): "Midsommardagen",
        all_saints: "Alla helgons dag",
        date(y, 12, 24): "Julafton",
        date(y, 12, 25): "Juldagen",
        date(y, 12, 26): "Annandag jul",
        date(y, 12, 31): "Nyårsafton",
    }


def holidays_between(start: date, end: date) -> dict[date, str]:
    out = {}
    for y in range(start.year, end.year + 1):
        out.update({d: n for d, n in swedish_holidays(y).items() if start <= d <= end})
    return out


@app.get("/api/holidays")
def get_holidays(start: date, end: date):
    return [{"day": d.isoformat(), "name": n} for d, n in sorted(holidays_between(start, end).items())]


# ---------- Base schedule (standard week per user) ----------

class ScheduleRow(BaseModel):
    task_id: int
    hours: list[float] = Field(min_length=7, max_length=7)


@app.get("/api/schedule/{user_id}")
def get_schedule(user_id: int):
    with db() as con:
        rows = con.execute(
            """SELECT s.task_id, t.name AS task_name, s.weekday, s.hours
               FROM schedule s JOIN tasks t ON t.id = s.task_id
               WHERE s.user_id = ? AND t.active = 1""",
            (user_id,),
        ).fetchall()
    by_task: dict[int, dict] = {}
    for r in rows:
        item = by_task.setdefault(r["task_id"], {"task_id": r["task_id"], "task_name": r["task_name"], "hours": [0] * 7})
        item["hours"][r["weekday"]] = r["hours"]
    return sorted(by_task.values(), key=lambda x: x["task_name"].lower())


@app.put("/api/schedule/{user_id}")
def put_schedule(user_id: int, rows: list[ScheduleRow]):
    for wd in range(7):
        if sum(r.hours[wd] for r in rows) > 24:
            raise HTTPException(400, "More than 24 hours in one day")
    if any(h < 0 for r in rows for h in r.hours):
        raise HTTPException(400, "Hours cannot be negative")
    with db() as con:
        con.execute("DELETE FROM schedule WHERE user_id = ?", (user_id,))
        con.executemany(
            "INSERT INTO schedule (user_id, task_id, weekday, hours) VALUES (?,?,?,?)",
            [(user_id, r.task_id, wd, h) for r in rows for wd, h in enumerate(r.hours) if h > 0],
        )
    return {"ok": True}


class AutofillIn(BaseModel):
    user_id: int
    start: date  # Monday of the week to fill


@app.post("/api/entries/autofill-week")
def autofill_week(f: AutofillIn):
    """Replace the whole week with the user's standard week. Red days are left untouched."""
    if f.start.weekday() != 0:
        raise HTTPException(400, "Week must start on a Monday")
    reds = holidays_between(f.start, f.start + timedelta(days=6))
    with db() as con:
        sched = con.execute(
            """SELECT s.task_id, s.weekday, s.hours FROM schedule s JOIN tasks t ON t.id = s.task_id
               WHERE s.user_id = ? AND t.active = 1""",
            (f.user_id,),
        ).fetchall()
        if not sched:
            raise HTTPException(400, "No standard week set up for this user – see the Base schedule tab")
        for i in range(7):
            day = f.start + timedelta(days=i)
            if day in reds or not (MIN_DATE <= day <= MAX_DATE):
                continue
            con.execute("DELETE FROM entries WHERE user_id = ? AND day = ?", (f.user_id, day.isoformat()))
            for s in sched:
                if s["weekday"] == i:
                    con.execute("INSERT INTO entries (user_id, task_id, day, hours) VALUES (?,?,?,?)",
                                (f.user_id, s["task_id"], day.isoformat(), s["hours"]))
    return {"skipped_red_days": list(reds.values())}


class CopyWeekIn(BaseModel):
    user_id: int
    source_start: date  # Monday of week to copy from
    target_start: date  # Monday of week to copy into


@app.post("/api/entries/copy-week")
def copy_week(c: CopyWeekIn):
    """Replace the target week with the source week's hours. Red days in the target week are left untouched."""
    if c.source_start.weekday() != 0 or c.target_start.weekday() != 0:
        raise HTTPException(400, "Weeks must start on a Monday")
    if c.source_start == c.target_start:
        raise HTTPException(400, "Choose a different week to copy from")
    t_end = c.target_start + timedelta(days=6)
    reds = holidays_between(c.target_start, t_end)
    with db() as con:
        src = con.execute(
            "SELECT task_id, day, hours FROM entries WHERE user_id = ? AND day BETWEEN ? AND ?",
            (c.user_id, c.source_start.isoformat(), (c.source_start + timedelta(days=6)).isoformat()),
        ).fetchall()
        if not src:
            raise HTTPException(400, "The chosen week has no hours to copy")
        copied = 0
        for i in range(7):
            day = c.target_start + timedelta(days=i)
            if day in reds or not (MIN_DATE <= day <= MAX_DATE):
                continue
            con.execute("DELETE FROM entries WHERE user_id = ? AND day = ?", (c.user_id, day.isoformat()))
            for s in src:
                if date.fromisoformat(s["day"]).weekday() == i:
                    con.execute("INSERT INTO entries (user_id, task_id, day, hours) VALUES (?,?,?,?)",
                                (c.user_id, s["task_id"], day.isoformat(), s["hours"]))
                    copied += 1
    return {"copied": copied, "skipped_red_days": [n for n in reds.values()]}


# ---------- Export ----------

def _add_months(year: int, month: int, n: int):
    idx = year * 12 + (month - 1) + n
    return idx // 12, idx % 12 + 1


@app.get("/api/export")
def export(
    start: str = Query(..., pattern=r"^\d{4}-\d{2}$", description="First month, YYYY-MM"),
    months: int = Query(1, ge=1, le=24),
    user_id: int | None = None,
    fmt: str = Query("pdf", pattern="^(xlsx|csv|pdf)$"),
    details: bool = Query(False, description="Include the per-day detail rows (pdf, xlsx)"),
    details_page: bool = Query(False, description="Start the detail rows on a new page (pdf)"),
):
    y, m = map(int, start.split("-"))
    if not 1 <= m <= 12:
        raise HTTPException(400, "Invalid month")
    first = date(y, m, 1)
    ey, em = _add_months(y, m, months)
    last = date(ey, em, 1) - timedelta(days=1)

    sql = """SELECT e.day, u.name AS user, t.name AS task, e.hours
             FROM entries e JOIN users u ON u.id = e.user_id JOIN tasks t ON t.id = e.task_id
             WHERE e.day BETWEEN ? AND ?"""
    params: list = [first.isoformat(), last.isoformat()]
    user_label = "all"
    if user_id:
        sql += " AND e.user_id = ?"
        params.append(user_id)
    sql += " ORDER BY e.day, u.name, t.name"
    with db() as con:
        rows = [dict(r) for r in con.execute(sql, params).fetchall()]
        if user_id:
            u = con.execute("SELECT name FROM users WHERE id=?", (user_id,)).fetchone()
            user_label = (u["name"] if u else str(user_id)).replace(" ", "_")

    period = f"{first:%Y-%m}" if months == 1 else f"{first:%Y-%m}_to_{last:%Y-%m}"
    filename = f"timereport_{user_label}_{period}.{fmt}"
    ascii_name = filename.encode("ascii", "replace").decode().replace("?", "_")
    headers = {"Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}"}

    for r in rows:
        d = date.fromisoformat(r["day"])
        r["week"] = d.isocalendar().week
        r["weekday"] = d.strftime("%a")

    if fmt == "pdf":
        return StreamingResponse(_build_pdf(rows, first, last, details, details_page), media_type="application/pdf", headers=headers)

    if fmt == "csv":
        buf = io.StringIO()
        buf.write("﻿")  # BOM so Excel picks up UTF-8 (å, ä, ö)
        w = csv.writer(buf, delimiter=";")
        w.writerow(["Date", "Week", "Weekday", "User", "Task", "Hours"])
        for r in rows:
            w.writerow([r["day"], r["week"], r["weekday"], r["user"], r["task"], str(r["hours"]).replace(".", ",")])
        return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv; charset=utf-8", headers=headers)

    wb = Workbook()
    bold = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor="2F4858")

    if details:
        ws = wb.active
        ws.title = "Details"
        ws.append(["Date", "Week", "Weekday", "User", "Task", "Hours"])
        for r in rows:
            ws.append([date.fromisoformat(r["day"]), r["week"], r["weekday"], r["user"], r["task"], r["hours"]])
        for c in ws[1]:
            c.font, c.fill = bold, fill
        for row in ws.iter_rows(min_row=2, max_col=1):
            row[0].number_format = "yyyy-mm-dd"
        for col, width in zip("ABCDEF", (12, 7, 9, 22, 30, 8)):
            ws.column_dimensions[col].width = width
    else:
        wb.remove(wb.active)  # Summary-only workbook; a Workbook always starts with one sheet.

    # Summary per user × month × task
    summary: dict[tuple, float] = {}
    for r in rows:
        key = (r["user"], r["day"][:7], r["task"])
        summary[key] = summary.get(key, 0) + r["hours"]
    ss = wb.create_sheet("Summary")
    ss.append(["User", "Month", "Task", "Hours"])
    for (u, mo, t), h in sorted(summary.items()):
        ss.append([u, mo, t, h])
    ss.append([])
    ss.append(["Total", "", "", sum(summary.values())])
    ss.cell(ss.max_row, 1).font = Font(bold=True)
    ss.cell(ss.max_row, 4).font = Font(bold=True)
    for c in ss[1]:
        c.font, c.fill = bold, fill
    for col, width in zip("ABCD", (22, 10, 30, 8)):
        ss.column_dimensions[col].width = width

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(
        out, headers=headers,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


def _hours(h: float) -> str:
    return f"{h:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def _build_pdf(rows: list[dict], first: date, last: date, details: bool = False,
               details_page: bool = False) -> io.BytesIO:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    navy, orange, light = colors.HexColor("#2F4858"), colors.HexColor("#E8913A"), colors.HexColor("#F3F5F7")
    styles = getSampleStyleSheet()
    h1 = styles["Heading1"].clone("h1", textColor=navy, fontSize=18, spaceAfter=2)
    h2 = styles["Heading2"].clone("h2", textColor=navy, fontSize=12, spaceBefore=10, spaceAfter=4)
    small = styles["Normal"].clone("small", fontSize=9, textColor=colors.HexColor("#6B7985"))
    period = f"{first:%Y-%m-%d} – {last:%Y-%m-%d}"
    reds = holidays_between(first, last)

    def table(data, widths, total_rows=()):
        t = Table(data, colWidths=widths, repeatRows=1)
        style = [
            ("BACKGROUND", (0, 0), (-1, 0), navy),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 9),
            ("ALIGN", (-1, 0), (-1, -1), "RIGHT"),
            ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#E2E6EA")),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]
        for r in total_rows:
            style += [("FONTNAME", (0, r), (-1, r), "Helvetica-Bold"), ("BACKGROUND", (0, r), (-1, r), light)]
        t.setStyle(TableStyle(style))
        return t

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor("#6B7985"))
        canvas.drawString(18 * mm, 10 * mm, f"Time report {period}")
        canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {doc.page}")
        canvas.setStrokeColor(orange)
        canvas.setLineWidth(2)
        canvas.line(18 * mm, A4[1] - 12 * mm, A4[0] - 18 * mm, A4[1] - 12 * mm)
        canvas.restoreState()

    by_user: dict[str, list[dict]] = {}
    for r in rows:
        by_user.setdefault(r["user"], []).append(r)

    story = []
    logo = Path(__file__).parent / "logo.png"
    if not by_user:
        by_user = {"": []}
    for idx, (user, urows) in enumerate(sorted(by_user.items())):
        if idx:
            story.append(PageBreak())
        if logo.exists():
            story.append(Image(str(logo), width=50 * mm, height=15 * mm, hAlign="LEFT"))
            story.append(Spacer(1, 4 * mm))
        story.append(Paragraph(f"Time report – {user}" if user else "Time report", h1))
        story.append(Paragraph(f"Period {period}", small))

        if not urows:
            story.append(Spacer(1, 6 * mm))
            story.append(Paragraph("No hours reported in this period.", styles["Normal"]))
            continue

        # Summary: month × task
        summary: dict[tuple, float] = {}
        for r in urows:
            k = (r["day"][:7], r["task"])
            summary[k] = summary.get(k, 0) + r["hours"]
        data = [["Month", "Task", "Hours"]]
        total_rows = []
        for month in sorted({k[0] for k in summary}):
            items = sorted((t, h) for (m, t), h in summary.items() if m == month)
            for t, h in items:
                data.append([month, t, _hours(h)])
            data.append([f"{month} total", "", _hours(sum(h for _, h in items))])
            total_rows.append(len(data) - 1)
        data.append(["Total", "", _hours(sum(summary.values()))])
        total_rows.append(len(data) - 1)
        story.append(Paragraph("Summary", h2))
        story.append(table(data, [35 * mm, 105 * mm, 30 * mm], total_rows))

        if not details:
            continue

        # Details grouped by ISO week, optionally on a page of their own.
        if details_page:
            story.append(PageBreak())
        data = [["Week", "Date", "Day", "Task", "Hours"]]
        total_rows = []
        week_key, week_sum = None, 0.0
        for r in urows:
            d = date.fromisoformat(r["day"])
            wk = f"{d.isocalendar().year}-W{d.isocalendar().week:02d}"
            if week_key and wk != week_key:
                data.append(["", "", "", f"Week {week_key[-2:]} total", _hours(week_sum)])
                total_rows.append(len(data) - 1)
                week_sum = 0.0
            week_key = wk
            week_sum += r["hours"]
            note = f" ({reds[d]})" if d in reds else ""
            data.append([str(d.isocalendar().week), r["day"], r["weekday"] + note, r["task"], _hours(r["hours"])])
        data.append(["", "", "", f"Week {week_key[-2:]} total", _hours(week_sum)])
        total_rows.append(len(data) - 1)
        story.append(Paragraph("Details", h2))
        story.append(table(data, [14 * mm, 24 * mm, 36 * mm, 76 * mm, 20 * mm], total_rows))

    out = io.BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm,
                            topMargin=18 * mm, bottomMargin=18 * mm,
                            title=f"Time report {period}")
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    out.seek(0)
    return out


# ---------- Frontend (built React app) ----------

if STATIC_DIR.exists():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Not found")
        f = STATIC_DIR / path
        if path and f.is_file() and STATIC_DIR in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(STATIC_DIR / "index.html")

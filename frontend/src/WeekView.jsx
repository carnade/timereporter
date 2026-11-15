import { useEffect, useMemo, useState } from "react";
import { api } from "./api.js";
import {
  DAY_NAMES, YEARS, allWeeks, clampWeek, isFirstWeek, isLastWeek, isoDate, isoWeekOf,
  shiftWeek, shortDate, todayIso, weekDays, weeksInYear,
} from "./weeks.js";
import { fmtHours, parseHours } from "./format.js";
import MonthSummary from "./MonthSummary.jsx";

const key = (taskId, day) => `${taskId}|${day}`;

const wkValue = (w) => `${w.year}-${w.week}`;
const ALL_WEEKS = allWeeks();

export default function WeekView({ user, tasks }) {
  const [wk, setWk] = useState(() => clampWeek(isoWeekOf(new Date())));
  const [hours, setHours] = useState({}); // key -> number
  const [rowTasks, setRowTasks] = useState([]); // [{id, name}] tasks shown as rows
  const [reds, setReds] = useState({}); // isoDate -> holiday name
  const [drafts, setDrafts] = useState({});
  const [cellErr, setCellErr] = useState({});
  const [saving, setSaving] = useState(0);
  const [msg, setMsg] = useState(null); // {text, kind}
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [copySrc, setCopySrc] = useState("");

  const days = useMemo(() => weekDays(wk.year, wk.week), [wk]);
  const dayKeys = days.map(isoDate);
  const start = dayKeys[0];
  const end = dayKeys[6];
  const today = todayIso();

  // Default "copy from" = previous week whenever the shown week changes.
  useEffect(() => {
    setCopySrc(isFirstWeek(wk) ? "" : wkValue(shiftWeek(wk, -1)));
  }, [wk]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDrafts({});
    setCellErr({});
    Promise.all([api.entries(user.id, start, end), api.holidays(start, end)])
      .then(([rows, hol]) => {
        if (cancelled) return;
        const h = {};
        const seen = new Map();
        for (const r of rows) {
          h[key(r.task_id, r.day)] = r.hours;
          seen.set(r.task_id, r.task_name);
        }
        setHours(h);
        setReds(Object.fromEntries(hol.map((x) => [x.day, x.name])));
        setRowTasks(
          [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "sv"))
        );
      })
      .catch((e) => !cancelled && setMsg({ text: e.message, kind: "error" }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [user.id, start, end, reload]);

  // Clear info messages when changing week or user.
  useEffect(() => setMsg(null), [user.id, start]);

  const availableTasks = tasks.filter((t) => !rowTasks.some((r) => r.id === t.id));
  const weekHasHours = Object.keys(hours).length > 0;

  function addRow(taskId) {
    const t = tasks.find((x) => x.id === Number(taskId));
    if (t) setRowTasks((rs) => [...rs, t]);
  }

  async function copyRowsFromLastWeek() {
    const p = shiftWeek(wk, -1);
    const prev = weekDays(p.year, p.week).map(isoDate);
    try {
      const rows = await api.entries(user.id, prev[0], prev[6]);
      const active = new Set(tasks.map((t) => t.id));
      const add = new Map();
      for (const r of rows) {
        if (active.has(r.task_id) && !rowTasks.some((x) => x.id === r.task_id)) add.set(r.task_id, r.task_name);
      }
      if (add.size === 0) {
        setMsg({ text: "No additional tasks found in last week.", kind: "info" });
        return;
      }
      setRowTasks((rs) => [...rs, ...[...add].map(([id, name]) => ({ id, name }))]);
      setMsg(null);
    } catch (e) {
      setMsg({ text: e.message, kind: "error" });
    }
  }

  async function copyHoursFromWeek() {
    const [y, w] = copySrc.split("-").map(Number);
    if (weekHasHours && !confirm(`Replace the hours in week ${wk.week} with the hours from week ${w}, ${y}?`)) return;
    try {
      const res = await api.copyWeek({
        user_id: user.id,
        source_start: isoDate(weekDays(y, w)[0]),
        target_start: start,
      });
      const skipped = res.skipped_red_days.length ? ` Red days left untouched: ${res.skipped_red_days.join(", ")}.` : "";
      setMsg({ text: `Copied hours from week ${w}, ${y}.${skipped}`, kind: "ok" });
      setReload((r) => r + 1);
    } catch (e) {
      setMsg({ text: e.message, kind: "error" });
    }
  }

  async function autofill() {
    if (weekHasHours && !confirm(`Week ${wk.week} already has hours reported. Replace them with your standard week?`)) return;
    try {
      const res = await api.autofillWeek({ user_id: user.id, start });
      const skipped = res.skipped_red_days.length ? ` Red days left untouched: ${res.skipped_red_days.join(", ")}.` : "";
      setMsg({ text: `Week ${wk.week} filled from your standard week.${skipped}`, kind: "ok" });
      setReload((r) => r + 1);
    } catch (e) {
      setMsg({ text: e.message, kind: "error" });
    }
  }

  async function removeRow(task) {
    const has = dayKeys.some((d) => hours[key(task.id, d)]);
    if (has) {
      if (!confirm(`Clear all hours for "${task.name}" this week?`)) return;
      try {
        await api.clearRow({ user_id: user.id, task_id: task.id, start, end });
      } catch (e) {
        setMsg({ text: e.message, kind: "error" });
        return;
      }
      setHours((h) => {
        const n = { ...h };
        dayKeys.forEach((d) => delete n[key(task.id, d)]);
        return n;
      });
    }
    setRowTasks((rs) => rs.filter((r) => r.id !== task.id));
  }

  async function commit(taskId, day) {
    const k = key(taskId, day);
    if (!(k in drafts)) return;
    const value = parseHours(drafts[k]);
    const old = hours[k] || 0;
    if (Number.isNaN(value) || value < 0 || value > 24) {
      setCellErr((e) => ({ ...e, [k]: "Enter hours between 0 and 24" }));
      return;
    }
    if (value === old) {
      setDrafts(({ [k]: _, ...rest }) => rest);
      setCellErr(({ [k]: _, ...rest }) => rest);
      return;
    }
    setSaving((s) => s + 1);
    try {
      await api.putEntry({ user_id: user.id, task_id: taskId, day, hours: value });
      setHours((h) => {
        const n = { ...h };
        if (value) n[k] = value;
        else delete n[k];
        return n;
      });
      setDrafts(({ [k]: _, ...rest }) => rest);
      setCellErr(({ [k]: _, ...rest }) => rest);
    } catch (e) {
      setCellErr((er) => ({ ...er, [k]: e.message }));
    } finally {
      setSaving((s) => s - 1);
    }
  }

  const dayTotal = (d) => rowTasks.reduce((s, t) => s + (hours[key(t.id, d)] || 0), 0);
  const rowTotal = (t) => dayKeys.reduce((s, d) => s + (hours[key(t.id, d)] || 0), 0);
  const weekTotal = dayKeys.reduce((s, d) => s + dayTotal(d), 0);
  const errors = Object.values(cellErr);
  const colClass = (i) =>
    [i >= 5 && "weekend", (reds[dayKeys[i]] || i === 6) && "red", dayKeys[i] === today && "today"]
      .filter(Boolean)
      .join(" ");
  const banner = errors.length ? { text: errors[0], kind: "error" } : msg;

  return (
    <div className="week-layout">
    <section className="card week-card">
      <div className="week-head">
        <div className="week-nav">
          <button className="icon" onClick={() => setWk(shiftWeek(wk, -1))} disabled={isFirstWeek(wk)} aria-label="Previous week">
            ‹
          </button>
          <div className="week-title">
            <h2>Week {wk.week}</h2>
            <span className="muted">
              {shortDate(days[0])} – {shortDate(days[6])} {days[6].getUTCFullYear()}
            </span>
          </div>
          <button className="icon" onClick={() => setWk(shiftWeek(wk, 1))} disabled={isLastWeek(wk)} aria-label="Next week">
            ›
          </button>
        </div>
        <div className="week-pick">
          <select value={wk.year} onChange={(e) => setWk(clampWeek({ year: Number(e.target.value), week: Math.min(wk.week, weeksInYear(Number(e.target.value))) }))}>
            {YEARS.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <select value={wk.week} onChange={(e) => setWk({ year: wk.year, week: Number(e.target.value) })}>
            {Array.from({ length: weeksInYear(wk.year) }, (_, i) => i + 1).map((w) => {
              const d = weekDays(wk.year, w);
              return (
                <option key={w} value={w}>
                  Week {w} ({shortDate(d[0])} – {shortDate(d[6])})
                </option>
              );
            })}
          </select>
          <button onClick={() => setWk(clampWeek(isoWeekOf(new Date())))}>This week</button>
        </div>
      </div>

      <div className="table-wrap">
        <table className="week">
          <thead>
            <tr>
              <th className="task-col">Task</th>
              {days.map((d, i) => (
                <th key={i} className={colClass(i)} title={reds[dayKeys[i]] || ""}>
                  <div>{DAY_NAMES[i]}</div>
                  <div className="date">{shortDate(d)}</div>
                  {reds[dayKeys[i]] && <div className="holiday">{reds[dayKeys[i]]}</div>}
                </th>
              ))}
              <th className="total-col">Total</th>
              <th className="x-col" />
            </tr>
          </thead>
          <tbody>
            {rowTasks.map((t) => (
              <tr key={t.id}>
                <td className="task-col">{t.name}</td>
                {dayKeys.map((d, i) => {
                  const k = key(t.id, d);
                  return (
                    <td key={d} className={colClass(i)}>
                      <input
                        className={cellErr[k] ? "hours invalid" : "hours"}
                        inputMode="decimal"
                        value={k in drafts ? drafts[k] : fmtHours(hours[k])}
                        title={cellErr[k] || ""}
                        onChange={(e) => setDrafts((dr) => ({ ...dr, [k]: e.target.value }))}
                        onBlur={() => commit(t.id, d)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                        onFocus={(e) => e.currentTarget.select()}
                        aria-label={`${t.name} ${DAY_NAMES[i]}`}
                      />
                    </td>
                  );
                })}
                <td className="total-col">{fmtHours(rowTotal(t)) || "0"}</td>
                <td className="x-col">
                  <button className="ghost danger" onClick={() => removeRow(t)} title="Remove row">
                    ×
                  </button>
                </td>
              </tr>
            ))}
            {!loading && rowTasks.length === 0 && (
              <tr>
                <td colSpan={10} className="empty-row">
                  No tasks this week yet – add a row, copy a week, or fill from your standard week.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="task-col">Total</td>
              {dayKeys.map((d, i) => (
                <td key={d} className={colClass(i)}>
                  {fmtHours(dayTotal(d)) || "0"}
                </td>
              ))}
              <td className="total-col grand">{fmtHours(weekTotal) || "0"}</td>
              <td className="x-col" />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="week-actions">
        <select value="" onChange={(e) => addRow(e.target.value)} disabled={availableTasks.length === 0}>
          <option value="">{tasks.length === 0 ? "No tasks – add some under Tasks" : "+ Add task row…"}</option>
          {availableTasks.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <button onClick={copyRowsFromLastWeek} disabled={isFirstWeek(wk)}>Copy task rows from last week</button>
        <span className="status muted">{saving > 0 ? "Saving…" : "All changes saved automatically"}</span>
      </div>

      <div className="week-actions fill">
        <button
          className="primary"
          onClick={autofill}
          title="Fills this week with your Base schedule. Red days are skipped."
        >
          Autofill week
        </button>
        <span className="divider" />
        <label className="copy-week">
          Copy hours from
          <select value={copySrc} onChange={(e) => setCopySrc(e.target.value)}>
            {ALL_WEEKS.filter((w) => wkValue(w) !== wkValue(wk)).map((w) => (
              <option key={wkValue(w)} value={wkValue(w)}>
                Week {w.week}, {w.year}
              </option>
            ))}
          </select>
        </label>
        <button onClick={copyHoursFromWeek} disabled={!copySrc}>Copy</button>
      </div>

      {banner && <div className={`banner ${banner.kind}`}>{banner.text}</div>}
    </section>
    <MonthSummary user={user} days={days} refreshKey={hours} />
    </div>
  );
}

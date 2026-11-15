import { useEffect, useMemo, useState } from "react";
import { api } from "./api.js";
import { isoDate } from "./weeks.js";
import { fmtHours } from "./format.js";

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

// days: the 7 Date objects (UTC) of the open week. refreshKey changes whenever hours change.
export default function MonthSummary({ user, days, refreshKey }) {
  // A week can span two months; offer both, defaulting to the month that owns Thursday
  // (the ISO-week convention: the month with most of the week's days).
  const months = useMemo(() => {
    const seen = new Map();
    for (const d of days) seen.set(`${d.getUTCFullYear()}-${d.getUTCMonth()}`, { y: d.getUTCFullYear(), m: d.getUTCMonth() });
    return [...seen.values()];
  }, [days]);
  const defaultKey = `${days[3].getUTCFullYear()}-${days[3].getUTCMonth()}`;
  const [picked, setPicked] = useState(defaultKey);
  useEffect(() => setPicked(defaultKey), [defaultKey]);

  const current = months.find((x) => `${x.y}-${x.m}` === picked) || months[0];
  const start = isoDate(new Date(Date.UTC(current.y, current.m, 1)));
  const end = isoDate(new Date(Date.UTC(current.y, current.m + 1, 0)));

  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .entries(user.id, start, end)
      .then((r) => {
        if (!cancelled) {
          setRows(r);
          setError("");
        }
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [user.id, start, end, refreshKey]);

  const perTask = useMemo(() => {
    const m = new Map();
    for (const r of rows || []) m.set(r.task_name, (m.get(r.task_name) || 0) + r.hours);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "sv"));
  }, [rows]);
  const total = perTask.reduce((s, [, h]) => s + h, 0);
  const daysReported = new Set((rows || []).map((r) => r.day)).size;
  const max = perTask.length ? perTask[0][1] : 0;

  return (
    <aside className="card month-summary">
      <div className="month-head">
        <h3>{MONTHS[current.m]} {current.y}</h3>
        {months.length > 1 && (
          <div className="seg">
            {months.map((x) => (
              <button
                key={`${x.y}-${x.m}`}
                className={`${x.y}-${x.m}` === picked ? "active" : ""}
                onClick={() => setPicked(`${x.y}-${x.m}`)}
              >
                {MONTHS[x.m].slice(0, 3)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="month-total">
        <span className="big">{fmtHours(total) || "0"}</span>
        <span className="muted">hours</span>
      </div>
      <div className="muted small">{daysReported} day{daysReported === 1 ? "" : "s"} with time reported</div>

      <h4>Per task</h4>
      {error && <div className="banner error">{error}</div>}
      {rows && perTask.length === 0 && <p className="muted small">No hours this month yet.</p>}
      <ul className="task-sums">
        {perTask.map(([name, h]) => (
          <li key={name}>
            <div className="ts-row">
              <span className="ts-name" title={name}>{name}</span>
              <span className="ts-hours">{fmtHours(h)}</span>
            </div>
            <div className="ts-bar"><span style={{ width: `${(h / max) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </aside>
  );
}

import { useEffect, useState } from "react";
import { api } from "./api.js";
import { DAY_NAMES } from "./weeks.js";
import { fmtHours, parseHours } from "./format.js";

export default function ScheduleView({ user, tasks }) {
  const [rows, setRows] = useState([]); // [{task_id, task_name, hours: [string x7]}]
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setMsg(null);
    setDirty(false);
    api
      .schedule(user.id)
      .then((r) => !cancelled && setRows(r.map((x) => ({ ...x, hours: x.hours.map(fmtHours) }))))
      .catch((e) => !cancelled && setMsg({ text: e.message, kind: "error" }));
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const parsed = rows.map((r) => r.hours.map(parseHours));
  const invalid = parsed.some((hs) => hs.some((h) => Number.isNaN(h) || h < 0 || h > 24));
  const dayTotal = (i) => parsed.reduce((s, hs) => s + (hs[i] || 0), 0);
  const rowTotal = (j) => parsed[j].reduce((s, h) => s + (h || 0), 0);
  const weekTotal = DAY_NAMES.reduce((s, _, i) => s + dayTotal(i), 0);
  const available = tasks.filter((t) => !rows.some((r) => r.task_id === t.id));

  function setCell(j, i, value) {
    setRows((rs) => rs.map((r, idx) => (idx === j ? { ...r, hours: r.hours.map((h, k) => (k === i ? value : h)) } : r)));
    setDirty(true);
    setMsg(null);
  }

  function addRow(taskId) {
    const t = tasks.find((x) => x.id === Number(taskId));
    if (!t) return;
    setRows((rs) => [...rs, { task_id: t.id, task_name: t.name, hours: ["", "", "", "", "", "", ""] }]);
    setDirty(true);
  }

  function removeRow(j) {
    setRows((rs) => rs.filter((_, idx) => idx !== j));
    setDirty(true);
  }

  async function save() {
    setBusy(true);
    try {
      await api.saveSchedule(
        user.id,
        rows.map((r, j) => ({ task_id: r.task_id, hours: parsed[j].map((h) => h || 0) }))
      );
      setDirty(false);
      setMsg({ text: "Standard week saved.", kind: "ok" });
    } catch (e) {
      setMsg({ text: e.message, kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Base schedule – {user.name}</h2>
      <p className="muted small">
        The standard week used by <strong>Autofill week</strong> on the Time report tab. Red days are always skipped.
      </p>
      <div className="table-wrap">
        <table className="week">
          <thead>
            <tr>
              <th className="task-col">Task</th>
              {DAY_NAMES.map((d, i) => (
                <th key={d} className={[i >= 5 && "weekend", i === 6 && "red"].filter(Boolean).join(" ")}>{d}</th>
              ))}
              <th className="total-col">Total</th>
              <th className="x-col" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, j) => (
              <tr key={r.task_id}>
                <td className="task-col">{r.task_name}</td>
                {r.hours.map((h, i) => {
                  const bad = Number.isNaN(parsed[j][i]) || parsed[j][i] > 24;
                  return (
                    <td key={i} className={i >= 5 ? "weekend" : ""}>
                      <input
                        className={bad ? "hours invalid" : "hours"}
                        inputMode="decimal"
                        value={h}
                        onChange={(e) => setCell(j, i, e.target.value)}
                        onFocus={(e) => e.currentTarget.select()}
                        aria-label={`${r.task_name} ${DAY_NAMES[i]}`}
                      />
                    </td>
                  );
                })}
                <td className="total-col">{fmtHours(rowTotal(j)) || "0"}</td>
                <td className="x-col">
                  <button className="ghost danger" onClick={() => removeRow(j)} title="Remove row">×</button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="empty-row">No standard week yet – add a task row below.</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="task-col">Total</td>
              {DAY_NAMES.map((d, i) => (
                <td key={d} className={i >= 5 ? "weekend" : ""}>{fmtHours(dayTotal(i)) || "0"}</td>
              ))}
              <td className="total-col grand">{fmtHours(weekTotal) || "0"}</td>
              <td className="x-col" />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="week-actions">
        <select value="" onChange={(e) => addRow(e.target.value)} disabled={available.length === 0}>
          <option value="">{tasks.length === 0 ? "No tasks – add some under Tasks" : "+ Add task row…"}</option>
          {available.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <span className="status muted">{dirty ? "Unsaved changes" : ""}</span>
        <button className="primary" onClick={save} disabled={!dirty || invalid || busy}>
          Save standard week
        </button>
      </div>
      {msg && <div className={`banner ${msg.kind}`}>{msg.text}</div>}
    </section>
  );
}

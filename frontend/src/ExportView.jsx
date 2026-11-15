import { useState } from "react";
import { YEARS } from "./weeks.js";

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

export default function ExportView({ users }) {
  const now = new Date();
  const defaultYear = YEARS.includes(now.getFullYear()) ? now.getFullYear() : YEARS[0];
  const [year, setYear] = useState(defaultYear);
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [months, setMonths] = useState(1);
  const [userId, setUserId] = useState("");
  const [fmt, setFmt] = useState("xlsx");

  const endIdx = year * 12 + (month - 1) + months - 1;
  const endLabel = `${MONTHS[endIdx % 12]} ${Math.floor(endIdx / 12)}`;
  const startLabel = `${MONTHS[month - 1]} ${year}`;

  const params = new URLSearchParams({
    start: `${year}-${String(month).padStart(2, "0")}`,
    months: String(months),
    fmt,
  });
  if (userId) params.set("user_id", userId);

  return (
    <section className="card narrow">
      <h2>Export time reports</h2>
      <div className="form-grid">
        <label>
          First month
          <div className="inline">
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </select>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {YEARS.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
        </label>
        <label>
          Number of months
          <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{n} {n === 1 ? "month" : "months"}</option>
            ))}
          </select>
        </label>
        <label>
          User
          <select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">All users</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
        </label>
        <label>
          Format
          <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
            <option value="xlsx">Excel (.xlsx) – details + summary</option>
            <option value="pdf">PDF – printable report, one page per user</option>
            <option value="csv">CSV (semicolon separated)</option>
          </select>
        </label>
      </div>
      <p className="muted">
        Period: <strong>{months === 1 ? startLabel : `${startLabel} – ${endLabel}`}</strong>
      </p>
      <a className="button primary" href={`/api/export?${params}`}>
        Download export
      </a>
    </section>
  );
}

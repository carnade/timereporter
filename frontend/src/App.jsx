import { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import WeekView from "./WeekView.jsx";
import ManageList from "./ManageList.jsx";
import ExportView from "./ExportView.jsx";
import ScheduleView from "./ScheduleView.jsx";

const TABS = [
  ["week", "Time report"],
  ["schedule", "Base schedule"],
  ["users", "Users"],
  ["tasks", "Tasks"],
  ["export", "Export"],
];

function load(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export default function App() {
  const [tab, setTab] = useState("week");
  const [users, setUsers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [userId, setUserId] = useState(() => Number(load("currentUser", 0)) || null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [u, t] = await Promise.all([api.users(), api.tasks()]);
      setUsers(u);
      setTasks(t);
      setError("");
    } catch (e) {
      setError(`Could not reach server: ${e.message}`);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Keep the selected user valid when users are added/removed.
  useEffect(() => {
    if (users.length === 0) return;
    if (!users.some((u) => u.id === userId)) setUserId(users[0].id);
  }, [users, userId]);

  useEffect(() => {
    if (userId) save("currentUser", String(userId));
  }, [userId]);

  const currentUser = users.find((u) => u.id === userId);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/logo.png" alt="Logo" />
          <span className="brand-sub">Time report</span>
        </div>
        <nav className="tabs">
          {TABS.map(([key, label]) => (
            <button key={key} className={tab === key ? "tab active" : "tab"} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </nav>
        <label className="whoami">
          <span>Reporting as</span>
          <select
            value={userId ?? ""}
            onChange={(e) => setUserId(Number(e.target.value))}
            disabled={users.length === 0}
          >
            {users.length === 0 && <option value="">No users yet</option>}
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {error && <div className="banner error">{error}</div>}

      <main>
        {(tab === "week" || tab === "schedule") &&
          (currentUser ? (
            tab === "week" ? (
              <WeekView user={currentUser} tasks={tasks} />
            ) : (
              <ScheduleView user={currentUser} tasks={tasks} />
            )
          ) : (
            <div className="empty">
              <h2>Welcome</h2>
              <p>Start by adding the people who report time.</p>
              <button className="primary" onClick={() => setTab("users")}>
                Add users
              </button>
            </div>
          ))}
        {tab === "users" && (
          <ManageList
            title="Users"
            noun="user"
            items={users}
            onAdd={api.addUser}
            onRemove={api.removeUser}
            onChange={refresh}
            highlightId={userId}
            removeNote="Removed users disappear from the lists, but their reported hours are kept in exports."
          />
        )}
        {tab === "tasks" && (
          <ManageList
            title="Tasks"
            noun="task"
            items={tasks}
            onAdd={api.addTask}
            onRemove={api.removeTask}
            onChange={refresh}
            removeNote="Removed tasks can no longer be chosen, but hours already reported on them are kept."
          />
        )}
        {tab === "export" && <ExportView users={users} />}
      </main>
    </div>
  );
}

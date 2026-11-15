async function req(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  users: () => req("GET", "/api/users"),
  addUser: (name) => req("POST", "/api/users", { name }),
  removeUser: (id) => req("DELETE", `/api/users/${id}`),
  tasks: () => req("GET", "/api/tasks"),
  addTask: (name) => req("POST", "/api/tasks", { name }),
  removeTask: (id) => req("DELETE", `/api/tasks/${id}`),
  entries: (userId, start, end) =>
    req("GET", `/api/entries?user_id=${userId}&start=${start}&end=${end}`),
  putEntry: (e) => req("PUT", "/api/entries", e),
  clearRow: (r) => req("POST", "/api/entries/clear-row", r),
  holidays: (start, end) => req("GET", `/api/holidays?start=${start}&end=${end}`),
  schedule: (userId) => req("GET", `/api/schedule/${userId}`),
  saveSchedule: (userId, rows) => req("PUT", `/api/schedule/${userId}`, rows),
  autofillWeek: (b) => req("POST", "/api/entries/autofill-week", b),
  copyWeek: (b) => req("POST", "/api/entries/copy-week", b),
};

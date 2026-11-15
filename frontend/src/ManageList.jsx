import { useState } from "react";

export default function ManageList({ title, noun, items, onAdd, onRemove, onChange, highlightId, removeNote }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  async function add(e) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await onAdd(name.trim());
      setName("");
      setError("");
      onChange();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(item) {
    if (!confirm(`Remove ${noun} "${item.name}"?`)) return;
    try {
      await onRemove(item.id);
      onChange();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="card narrow">
      <h2>{title}</h2>
      <form className="add-row" onSubmit={add}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={`New ${noun} name`}
          maxLength={100}
        />
        <button className="primary" type="submit" disabled={!name.trim()}>
          Add {noun}
        </button>
      </form>
      {error && <div className="banner error">{error}</div>}
      {items.length === 0 ? (
        <p className="muted">No {noun}s yet.</p>
      ) : (
        <ul className="list">
          {items.map((it) => (
            <li key={it.id} className={it.id === highlightId ? "current" : ""}>
              <span>
                {it.name}
                {it.id === highlightId && <span className="pill">reporting now</span>}
              </span>
              <button className="ghost danger" onClick={() => remove(it)} title={`Remove ${it.name}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">{removeNote}</p>
    </section>
  );
}

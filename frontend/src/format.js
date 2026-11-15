export const fmtHours = (h) => (h ? String(Math.round(h * 100) / 100).replace(".", ",") : "");

export function parseHours(s) {
  const t = String(s).trim().replace(",", ".");
  if (t === "") return 0;
  if (!/^\d*\.?\d*$/.test(t)) return NaN;
  return Number(t);
}

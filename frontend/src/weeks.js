// ISO-week helpers. All dates handled in UTC to avoid DST surprises.
export const YEARS = [2026, 2027];
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const DAY = 86400000;

export function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

export function mondayOf(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dow = jan4.getUTCDay() || 7;
  return new Date(jan4.getTime() - (dow - 1) * DAY + (week - 1) * 7 * DAY);
}

export function isoWeekOf(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(year, 0, 1)) / DAY + 1) / 7);
  return { year, week };
}

export function weeksInYear(year) {
  return isoWeekOf(new Date(year, 11, 28)).week;
}

export function weekDays(year, week) {
  const mon = mondayOf(year, week);
  return Array.from({ length: 7 }, (_, i) => new Date(mon.getTime() + i * DAY));
}

export function clampWeek({ year, week }) {
  if (year < YEARS[0]) return { year: YEARS[0], week: 1 };
  const last = YEARS[YEARS.length - 1];
  if (year > last) return { year: last, week: weeksInYear(last) };
  return { year, week };
}

export function shiftWeek({ year, week }, delta) {
  let w = week + delta;
  let y = year;
  if (w < 1) {
    y -= 1;
    w = weeksInYear(y);
  } else if (w > weeksInYear(y)) {
    y += 1;
    w = 1;
  }
  return { year: y, week: w };
}

export function isFirstWeek({ year, week }) {
  return year === YEARS[0] && week === 1;
}

export function isLastWeek({ year, week }) {
  const last = YEARS[YEARS.length - 1];
  return year === last && week === weeksInYear(last);
}

export function todayIso() {
  const n = new Date();
  return isoDate(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())));
}

export function allWeeks() {
  return YEARS.flatMap((year) => Array.from({ length: weeksInYear(year) }, (_, i) => ({ year, week: i + 1 })));
}

const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const shortDate = (d) => fmt.format(d);

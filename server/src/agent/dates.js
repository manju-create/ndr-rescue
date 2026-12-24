// All delivery dates are calendar dates in India (IST), as "YYYY-MM-DD".
export const SLOTS = ['morning', 'afternoon', 'evening'];
const SLOT_END_HOUR = { morning: 12, afternoon: 16, evening: 20 };
const IST_MS = 5.5 * 3600_000;

const ist = (now) => new Date(now.getTime() + IST_MS);
export const todayIST = (now = new Date()) => ist(now).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (date) => new Date(date).getUTCDay(); // 0 = Sunday

export function isBookable(date, slot, now = new Date()) {
  const today = todayIST(now);
  if (date < today || date > addDays(today, 3) || weekday(date) === 0) return false;
  return !(date === today && slot && ist(now).getUTCHours() >= SLOT_END_HOUR[slot]);
}

// The closest bookable date to what the customer asked for: later first, then earlier.
export function nearestBookable(date, slot, now = new Date()) {
  const today = todayIST(now);
  const window = [0, 1, 2, 3].map((n) => addDays(today, n)).filter((d) => isBookable(d, slot, now));
  return window.find((d) => d >= date) ?? window.at(-1);
}

// Turns what the classifier heard ({dayOffset} | {weekday} | {dayOfMonth}) into a date.
export function resolveDate({ date, dayOffset, weekday: wd, dayOfMonth }, now = new Date()) {
  const today = todayIST(now);
  if (date) return date;
  if (dayOffset !== undefined && dayOffset !== null) return addDays(today, dayOffset);
  if (wd !== undefined && wd !== null) return addDays(today, (wd - weekday(today) + 7) % 7 || 7);
  if (dayOfMonth) {
    for (let n = 0; n <= 31; n++) {
      if (Number(addDays(today, n).slice(8)) === dayOfMonth) return addDays(today, n);
    }
  }
  return null;
}

const LOCALES = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };
export const prettyDate = (date, lang) =>
  new Intl.DateTimeFormat(LOCALES[lang] ?? 'en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  }).format(new Date(date));

// Which day of the year calendar today is (clock.ts, YearCalendar.astro). Days are Türkiye days.
import { dayIndex, trDay, type Ymd } from "./dates";

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "2027-01-01" → { y: 2027, m: 1, d: 1 } (the calendar's data-start / data-end). */
export function isoYmd(s: string | undefined): Ymd | null {
  const m = ISO.exec(s ?? "");
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

/** Today's position in the calendar (0 = its first day); null outside it, or when either end is not a date. */
export function todayIndex(now: number, startIso: string | undefined, endIso: string | undefined): number | null {
  const start = isoYmd(startIso), end = isoYmd(endIso);
  if (!start || !end) return null;
  const n = trDay(now) - dayIndex(start);
  return n >= 0 && trDay(now) <= dayIndex(end) ? n : null;
}

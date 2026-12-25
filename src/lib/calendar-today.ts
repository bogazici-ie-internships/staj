// Where today sits on the calendar strip (clock.ts, CalendarStrip.astro). Days are Türkiye days. Inside the strip:
// the centre of today's column, as a percentage of the strip's width. Outside it: no mark.
import { DAY_MS, TR_OFFSET_MS, type Ymd } from "./dates";

export type TodayOnStrip = { on: true; x: number } | { on: false };

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "2027-01-01" → { y: 2027, m: 1, d: 1 } (the strip's data-start / data-end). */
export function isoYmd(s: string | undefined): Ymd | null {
  const m = ISO.exec(s ?? "");
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

/** startIso and endIso are the strip's first and last day (inclusive). Null when either is not a date. */
export function todayOnStrip(now: number, startIso: string | undefined, endIso: string | undefined): TodayOnStrip | null {
  if (!isoYmd(startIso) || !isoYmd(endIso)) return null;
  const start = Date.parse(`${startIso}T00:00:00+03:00`);
  const end = Date.parse(`${endIso}T00:00:00+03:00`) + DAY_MS;
  if (now < start || now >= end) return { on: false };
  const day = Math.floor((now + TR_OFFSET_MS) / DAY_MS) - Math.floor((start + TR_OFFSET_MS) / DAY_MS);
  const total = Math.round((end - start) / DAY_MS);
  return { on: true, x: ((day + 0.5) / total) * 100 };
}

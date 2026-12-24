// Where today sits on the calendar strip (clock.ts, CalendarStrip.astro). Days are Türkiye days. Inside the strip:
// the centre of today's column, as a percentage of the strip's width. Outside it: the edge today lies beyond, so the
// strip can still say where we are (in December the winter window is open but a calendar-year strip has not begun).
import { DAY_MS, TR_OFFSET_MS, type Ymd } from "./dates";

export type TodayOnStrip = { on: true; x: number } | { on: false; side: "start" | "end" };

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
  if (now < start) return { on: false, side: "start" };
  if (now >= end) return { on: false, side: "end" };
  const day = Math.floor((now + TR_OFFSET_MS) / DAY_MS) - Math.floor((start + TR_OFFSET_MS) / DAY_MS);
  const total = Math.round((end - start) / DAY_MS);
  return { on: true, x: ((day + 0.5) / total) * 100 };
}

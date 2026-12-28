// The year calendar's months, day by day (YearCalendar.astro). Pure: everything comes from the periods it is given.
import { dayIndex, type Ymd } from "./dates";
import type { Span } from "./calendar-windows";

/** open: an internship is possible · cond: only without courses · next: the next period, dates not announced · closed: classes */
export type DayKind = "open" | "cond" | "next" | "closed";
export interface Period extends Span { kind: DayKind; name: string }
/** A period's days in one month, 1-based; `whole` when it fills the month. */
export interface MonthPart { kind: DayKind; name: string; from: number; to: number; whole: boolean }
export interface CalendarMonth { y: number; m: number; /** Column of the 1st: 1 = Monday. */ first: number; days: (DayKind | null)[]; parts: MonthPart[] }

/** Where periods overlap, the more specific one holds: Summer School inside the summer period, and the campaign's own
 *  dates inside the term they reach into. */
const ORDER: DayKind[] = ["cond", "open", "next", "closed"];

export function calendarMonths(strip: Span, periods: Period[]): CalendarMonth[] {
  const sorted = [...periods].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const months: CalendarMonth[] = [];
  for (let y = strip.start.y, m = strip.start.m; y * 12 + m <= strip.end.y * 12 + strip.end.m; m === 12 ? (y++, m = 1) : m++) {
    const one = dayIndex({ y, m, d: 1 } satisfies Ymd), length = dayIndex(m === 12 ? { y: y + 1, m: 1, d: 1 } : { y, m: m + 1, d: 1 }) - one;
    const held = Array.from({ length }, (_, i) => sorted.find((p) => dayIndex(p.start) <= one + i && one + i <= dayIndex(p.end)) ?? null);
    const parts: MonthPart[] = [];
    held.forEach((p, i) => {
      if (!p) return;
      const last = parts.at(-1);
      if (last && last.name === p.name && last.kind === p.kind && last.to === i) last.to = i + 1;
      else parts.push({ kind: p.kind, name: p.name, from: i + 1, to: i + 1, whole: false });
    });
    for (const x of parts) x.whole = x.from === 1 && x.to === length;
    months.push({ y, m, first: ((((one + 3) % 7) + 7) % 7) + 1, days: held.map((p) => p?.kind ?? null), parts });   // day 0 (1 January 1970) is a Thursday
  }
  return months;
}

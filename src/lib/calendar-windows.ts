// The periods in which an internship is possible, derived from settings.yml (no field of their own): the gaps between
// the closed terms (takvim › staj_durum: kapali). The gap of the current campaign takes donem.staj_baslangic /
// staj_bitis instead, which may reach into the next term by a Faculty Board decision.
// Pure functions: the calendar (YearCalendar.astro) builds from them, tests/unit/calendar-windows.test.ts checks them.
import { dayIndex, fromDayIndex, iso, type Ymd } from "./dates";

export interface Span { start: Ymd; end: Ymd }
export interface OpenWindow extends Span {
  season: "winter" | "summer";
  /** The current campaign's window: its dates are fixed. */
  campaign: boolean;
  /** The window reaches into the closed term after it (the current campaign only). */
  intoTerm: boolean;
  /** Its end follows from a term whose dates are an estimate. */
  est: boolean;
}

const seasonOf = (start: Ymd): OpenWindow["season"] => (start.m >= 11 || start.m <= 2 ? "winter" : "summer");

export function openWindows(closed: (Span & { est?: boolean })[], campaign: Span | null, strip: Span): OpenWindow[] {
  const terms = [...closed].sort((a, b) => dayIndex(a.start) - dayIndex(b.start));
  const gaps = [];
  for (let i = -1; i < terms.length; i++) {
    const prev = terms[i], next = terms[i + 1];
    const start = prev ? dayIndex(prev.end) + 1 : dayIndex(strip.start), end = next ? dayIndex(next.start) - 1 : dayIndex(strip.end);
    if (start <= end) gaps.push({ start, end, prev, next });
  }
  const shared = (g: { start: number; end: number }) => campaign ? Math.min(g.end, dayIndex(campaign.end)) - Math.max(g.start, dayIndex(campaign.start)) + 1 : 0;
  const own = gaps.reduce<(typeof gaps)[number] | null>((best, g) => (shared(g) > Math.max(0, best ? shared(best) : 0) ? g : best), null);
  return gaps.flatMap((g) => {
    const isOwn = g === own;
    // A gap cut by the strip's edge has no known start or end, so it is not named (unless it is the campaign's).
    if (!isOwn && !(g.prev && g.next)) return [];
    const start = isOwn ? campaign!.start : fromDayIndex(g.start), end = isOwn ? campaign!.end : fromDayIndex(g.end);
    return [{ start, end, season: seasonOf(start), campaign: isOwn,
      intoTerm: isOwn && !!g.next && dayIndex(end) >= dayIndex(g.next.start), est: !isOwn && !!g.next?.est }];
  });
}

/** The days after the last closed term, up to the strip's end, when no open period is known there yet: the next
 *  internship period, whose dates are still to be announced. */
export function upcomingWindow(open: Span[], closed: Span[], strip: Span): (Span & { season: OpenWindow["season"] }) | null {
  if (!closed.length) return null;
  const from = Math.max(...closed.map((c) => dayIndex(c.end))) + 1;
  if (from > dayIndex(strip.end) || open.some((o) => dayIndex(o.end) >= from)) return null;
  const start = fromDayIndex(from);
  return { start, end: strip.end, season: seasonOf(start) };
}

export type NowState = { from: string; to: string; kind: "campaign" | "open" | "cond" | "closed"; until?: Ymd; next?: Ymd };
/** What holds on a day, most specific first: the first range that contains the day is the answer. */
export function nowStates(open: OpenWindow[], closed: Span[], cond: Span[]): NowState[] {
  return [
    ...cond.map((c) => ({ from: iso(c.start), to: iso(c.end), kind: "cond" as const })),
    ...open.map((o) => ({ from: iso(o.start), to: iso(o.end), kind: o.campaign ? "campaign" as const : "open" as const, until: o.end })),
    ...closed.map((c) => ({ from: iso(c.start), to: iso(c.end), kind: "closed" as const, next: open.find((o) => dayIndex(o.start) > dayIndex(c.start))?.start })),
  ];
}

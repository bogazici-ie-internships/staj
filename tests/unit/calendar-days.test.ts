// The year calendar's months, day by day (src/lib/calendar-days.ts), on fixed dates.
import { describe, expect, it } from "vitest";
import { calendarMonths, type DayKind, type Period } from "../../src/lib/calendar-days";
import type { Ymd } from "../../src/lib/dates";

const d = (s: string): Ymd => { const [y, m, day] = s.split("-").map(Number); return { y, m, d: day }; };
const p = (kind: DayKind, name: string, a: string, b: string): Period => ({ kind, name, start: d(a), end: d(b) });
const months = calendarMonths({ start: d("2027-01-01"), end: d("2027-12-31") }, [
  p("closed", "Spring", "2027-01-18", "2027-04-22"), p("open", "Winter", "2026-12-12", "2027-01-22"), p("open", "Summer", "2027-04-23", "2027-09-19"),
  p("cond", "Summer School", "2027-06-30", "2027-08-10"), p("closed", "Fall", "2027-09-20", "2027-12-10"), p("next", "Winter", "2027-12-11", "2027-12-31"),
]);
const parts = (m: number) => months[m - 1].parts.map((x) => [x.kind, x.name, x.from, x.to, x.whole]);

describe("calendarMonths", () => {
  it("twelve months with their own length and first weekday (1 = Monday)", () => {
    expect(months.map((m) => m.days.length)).toEqual([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
    expect(months.map((m) => m.first)).toEqual([5, 1, 1, 4, 6, 2, 4, 7, 3, 5, 1, 3]);
    expect(calendarMonths({ start: d("2028-02-01"), end: d("2028-02-29") }, [])[0]).toMatchObject({ first: 2, parts: [] });
  });
  it("the campaign's dates hold inside the term they reach into", () => {
    expect(parts(1)).toEqual([["open", "Winter", 1, 22, false], ["closed", "Spring", 23, 31, false]]);
  });
  it("Summer School holds inside the summer period", () => {
    expect(parts(6)).toEqual([["open", "Summer", 1, 29, false], ["cond", "Summer School", 30, 30, false]]);
    expect(parts(7)).toEqual([["cond", "Summer School", 1, 31, true]]);
    expect(parts(8)).toEqual([["cond", "Summer School", 1, 10, false], ["open", "Summer", 11, 31, false]]);
  });
  it("every day of the year has its state, to the end of December", () => {
    expect(months.flatMap((m) => m.days).filter((k) => k === null)).toEqual([]);
    expect(parts(12)).toEqual([["closed", "Fall", 1, 10, false], ["next", "Winter", 11, 31, false]]);
  });
});

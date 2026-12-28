// Which day of the year calendar today is: Türkiye days, midnight edges, none outside the calendar.
import { describe, expect, it } from "vitest";
import { todayIndex } from "../../src/lib/calendar-today";

const S = "2027-01-01", E = "2027-12-31", at = (s: string) => Date.parse(s);

describe("todayIndex", () => {
  it.each([
    ["2026-12-31T23:59:00+03:00", null], ["2027-01-01T00:00:00+03:00", 0], ["2026-12-31T21:30:00Z", 0],   // 00:30 in Türkiye
    ["2027-07-02T12:00:00+03:00", 182], ["2027-12-31T23:59:00+03:00", 364], ["2028-01-01T00:00:00+03:00", null],
  ])("%s → %s", (now, n) => expect(todayIndex(at(now), S, E)).toBe(n));
  it("null when either end is not a date", () => {
    expect(todayIndex(at("2027-01-05T12:00:00+03:00"), "", E)).toBeNull();
    expect(todayIndex(at("2027-01-05T12:00:00+03:00"), S, "31.12.2027")).toBeNull();
  });
});

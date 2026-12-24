// Where today sits on the calendar strip (src/lib/calendar-today.ts, used by clock.ts): the centre of its day inside
// the strip, else no mark. Days are counted in Türkiye time.
import { describe, expect, it } from "vitest";
import { todayOnStrip } from "../../src/lib/calendar-today";

const at = (s: string) => Date.parse(s);
const S = "2027-01-01", E = "2027-12-31";

describe("todayOnStrip", () => {
  it("before the strip's first day: no mark", () => {
    expect(todayOnStrip(at("2026-11-27T12:00:00+03:00"), S, E)).toEqual({ on: false });
    expect(todayOnStrip(at("2026-12-20T12:00:00+03:00"), S, E)).toEqual({ on: false });
    expect(todayOnStrip(at("2026-12-31T23:59:00+03:00"), S, E)).toEqual({ on: false });
  });
  it("on the first and the last day: the centre of the day", () => {
    expect(todayOnStrip(at("2027-01-01T00:00:00+03:00"), S, E)).toEqual({ on: true, x: (0.5 / 365) * 100 });
    expect(todayOnStrip(at("2027-12-31T23:59:00+03:00"), S, E)).toEqual({ on: true, x: (364.5 / 365) * 100 });
  });
  it("after the strip's last day: no mark", () => {
    expect(todayOnStrip(at("2028-01-01T00:00:00+03:00"), S, E)).toEqual({ on: false });
    expect(todayOnStrip(at("2028-03-01T12:00:00+03:00"), S, E)).toEqual({ on: false });
  });
  it("a Türkiye day, not a UTC day: 00:30 TSİ on 1 January is 31 December in UTC", () => {
    expect(todayOnStrip(at("2027-01-01T00:30:00+03:00"), S, E)).toEqual({ on: true, x: (0.5 / 365) * 100 });
  });
  it("inside the strip: the same position as before for every day of the year (12:00 TSİ)", () => {
    // The formula clock.ts used inline before.
    const start = Date.parse(`${S}T00:00:00+03:00`), end = Date.parse(`${E}T00:00:00+03:00`) + 86_400_000;
    const old = (now: number) => {
      const day = Math.floor((now + 3 * 3600_000) / 86_400_000) - Math.floor((start + 3 * 3600_000) / 86_400_000);
      return ((day + 0.5) / Math.round((end - start) / 86_400_000)) * 100;
    };
    for (let n = 0; n < 365; n++) {
      const now = start + n * 86_400_000 + 12 * 3600_000;
      expect(todayOnStrip(now, S, E)).toEqual({ on: true, x: old(now) });
    }
  });
  it("no position for a strip without valid dates", () => {
    expect(todayOnStrip(at("2027-01-05T12:00:00+03:00"), "", E)).toBeNull();
    expect(todayOnStrip(at("2027-01-05T12:00:00+03:00"), S, "31.12.2027")).toBeNull();
  });
});

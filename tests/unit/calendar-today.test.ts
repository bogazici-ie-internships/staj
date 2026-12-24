// Where today sits on the calendar strip (src/lib/calendar-today.ts, used by clock.ts): the centre of its day inside
// the strip, else the edge it lies beyond. Days are counted in Türkiye time.
import { describe, expect, it } from "vitest";
import { todayOnStrip } from "../../src/lib/calendar-today";
import { ui } from "../../src/i18n/ui";

const at = (s: string) => Date.parse(s);
const S = "2027-01-01", E = "2027-12-31";

describe("todayOnStrip", () => {
  it("before the strip's first day: the start edge", () => {
    expect(todayOnStrip(at("2026-11-27T12:00:00+03:00"), S, E)).toEqual({ on: false, side: "start" });
    expect(todayOnStrip(at("2026-12-20T12:00:00+03:00"), S, E)).toEqual({ on: false, side: "start" });
    expect(todayOnStrip(at("2026-12-31T23:59:00+03:00"), S, E)).toEqual({ on: false, side: "start" });
  });
  it("on the first and the last day: the centre of the day", () => {
    expect(todayOnStrip(at("2027-01-01T00:00:00+03:00"), S, E)).toEqual({ on: true, x: (0.5 / 365) * 100 });
    expect(todayOnStrip(at("2027-12-31T23:59:00+03:00"), S, E)).toEqual({ on: true, x: (364.5 / 365) * 100 });
  });
  it("after the strip's last day: the end edge", () => {
    expect(todayOnStrip(at("2028-01-01T00:00:00+03:00"), S, E)).toEqual({ on: false, side: "end" });
    expect(todayOnStrip(at("2028-03-01T12:00:00+03:00"), S, E)).toEqual({ on: false, side: "end" });
  });
  it("a Türkiye day, not a UTC day: 00:30 TSİ on 1 January is 31 December in UTC", () => {
    expect(todayOnStrip(at("2027-01-01T00:30:00+03:00"), S, E)).toEqual({ on: true, x: (0.5 / 365) * 100 });
  });
  it("inside the strip: the same position as before for every day of the year (12:00 TSİ)", () => {
    // The formula clock.ts used inline before the edge marker existed.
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

describe("the edge marker's screen-reader text (ui.ts › cal)", () => {
  it("names today and the strip's first or last day, in both languages", () => {
    expect(ui.tr.cal.beforeStart("20 Aralık 2026", "1 Ocak 2027")).toBe("Bugün (20 Aralık 2026) takvimin başladığı 1 Ocak 2027 tarihinden önce.");
    expect(ui.en.cal.beforeStart("20 December 2026", "1 January 2027")).toBe("Today (20 December 2026) is before the calendar starts on 1 January 2027.");
    expect(ui.tr.cal.afterEnd("3 Ocak 2028", "31 Aralık 2027")).toBe("Bugün (3 Ocak 2028) takvimin bittiği 31 Aralık 2027 tarihinden sonra.");
    expect(ui.en.cal.afterEnd("3 January 2028", "31 December 2027")).toBe("Today (3 January 2028) is after the calendar ends on 31 December 2027.");
  });
});

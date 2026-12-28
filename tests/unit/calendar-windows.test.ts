// The open internship periods derived from settings.yml (src/lib/calendar-windows.ts), on fixed dates.
import { describe, expect, it } from "vitest";
import { nowStates, openWindows, upcomingWindow } from "../../src/lib/calendar-windows";
import { iso, type Ymd } from "../../src/lib/dates";

const d = (s: string): Ymd => { const [y, m, day] = s.split("-").map(Number); return { y, m, d: day }; };
const span = (a: string, b: string, est = false) => ({ start: d(a), end: d(b), est });
const spring = span("2027-01-18", "2027-04-22"), fall = span("2027-09-20", "2027-12-10", true), summerSchool = span("2027-06-30", "2027-08-10");
const strip = span("2026-12-12", "2027-12-10");
const brief = (w: ReturnType<typeof openWindows>) => w.map((o) => [o.season, iso(o.start), iso(o.end), o.campaign, o.intoTerm, o.est]);

describe("openWindows", () => {
  it("winter campaign that reaches into the Spring term, then the summer gap", () => {
    expect(brief(openWindows([fall, spring], span("2026-12-12", "2027-01-22"), strip))).toEqual([
      ["winter", "2026-12-12", "2027-01-22", true, true, false],
      ["summer", "2027-04-23", "2027-09-19", false, false, true]]);
  });
  it("a winter campaign that ends before the term: no exception note", () => {
    expect(brief(openWindows([spring, fall], span("2026-12-12", "2027-01-17"), strip))[0]).toEqual(["winter", "2026-12-12", "2027-01-17", true, false, false]);
  });
  it("a summer campaign names the summer gap; a gap cut by the strip's edge is left out", () => {
    expect(brief(openWindows([spring, fall], span("2027-04-23", "2027-09-17"), span("2027-01-01", "2027-12-31")))).toEqual([
      ["summer", "2027-04-23", "2027-09-17", true, false, false]]);
  });
  it("no closed term or no campaign: nothing is invented", () => {
    expect(openWindows([], null, strip)).toEqual([]);
    expect(brief(openWindows([spring, fall], null, strip))).toEqual([["summer", "2027-04-23", "2027-09-19", false, false, true]]);
  });
});

describe("upcomingWindow", () => {
  const year = span("2027-01-01", "2027-12-31"), winter = span("2026-12-12", "2027-01-22");
  it("the days after the last term, until their dates are known", () => {
    const u = upcomingWindow(openWindows([spring, fall], winter, year), [spring, fall], year)!;
    expect([u.season, iso(u.start), iso(u.end)]).toEqual(["winter", "2027-12-11", "2027-12-31"]);
  });
  it("none when the strip ends with the term, when the campaign is there, or without terms", () => {
    expect(upcomingWindow([], [spring, fall], strip)).toBeNull();
    const own = span("2027-12-11", "2028-01-15");
    expect(upcomingWindow(openWindows([spring, fall], own, year), [spring, fall], year)).toBeNull();
    expect(upcomingWindow([], [], year)).toBeNull();
  });
});

describe("nowStates", () => {
  const states = nowStates(openWindows([spring, fall], span("2026-12-12", "2027-01-22"), strip), [spring, fall], [summerSchool]);
  const on = (day: string) => states.find((s) => s.from <= day && day <= s.to);
  it.each([
    ["2026-12-11", undefined], ["2026-12-12", "campaign"], ["2027-01-22", "campaign"], ["2027-01-23", "closed"], ["2027-04-22", "closed"],
    ["2027-04-23", "open"], ["2027-06-30", "cond"], ["2027-08-10", "cond"], ["2027-08-11", "open"], ["2027-09-20", "closed"], ["2027-12-11", undefined],
  ])("%s → %s", (day, kind) => expect(on(day)?.kind).toBe(kind));
  it("a closed term names the next period, the last one has none", () => {
    expect(iso(on("2027-02-01")!.next!)).toBe("2027-04-23");
    expect(on("2027-10-01")!.next).toBeUndefined();
  });
});

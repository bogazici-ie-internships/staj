// The results list read from the published PDF (the Sonuçlar lookup). A layout it does not know must stop the build:
// a wrong or missing result is worse than no update. Error texts never carry a student number (public CI logs).
import { describe, expect, it } from "vitest";
import { parseResults } from "../../src/lib/results-parse.mjs";
import { resultsPdf, STUDENTS } from "../fixtures/results-pdf.mjs";

const one = (over: object) => [{ ...STUDENTS[0], ...over }];
const err = async (pdf: Buffer) => { try { await parseResults(pdf); } catch (e) { return (e as Error).message; } return "no error"; };

describe("parseResults", () => {
  it("reads students, wrapped notes, a page split, and the list date", async () => {
    const r = await parseResults(resultsPdf());
    expect(r).toEqual({ date: "2026-11-03", pages: 2, rows: 4, students: {
      "2099400101": [[2025, "summer", "production", 20, ""]],
      "2099400175": [[2023, "summer", "general", 24, "-2 Sample Note"], [2024, "winter", "production", 14, "-1 Sample Note | -1 Wrapped Note"], [2025, "summer", "it", 1, ""]],
    } });
  });

  it.each([
    ["a total that does not add up", resultsPdf([{ ...STUDENTS[1], total: "40" }]), /total/],
    ["several internships without a total", resultsPdf([{ ...STUDENTS[1], total: undefined }]), /total/],
    ["the same number twice", resultsPdf([STUDENTS[0], STUDENTS[0]]), /twice/],
    ["a number without internships", resultsPdf([STUDENTS[0], { id: "2099400102", rows: [] }]), /no internships/],
    ["an unknown type", resultsPdf(one({ rows: [["2025", "Summer", "OTHER", "20", ""]] })), /unexpected text/],
    ["a missing day count", resultsPdf(one({ rows: [["2025", "Summer", "IT", "", ""]] })), /incomplete/],
    ["text outside the known columns", resultsPdf(STUDENTS, { extra: [[420, 300, "2099400101 stray"]] }), /unexpected text/],
    ["two list dates", resultsPdf(STUDENTS, { footerDate: "4 November 2026" }), /date/],
    ["an unreadable date", resultsPdf(STUDENTS, { date: "31 February 2026" }), /date/],
    ["no students", resultsPdf([]), /no students/],
  ])("stops on %s, without naming a student", async (_n, pdf, want) => {
    const m = await err(pdf);
    expect(m).toMatch(want);
    expect(m).not.toMatch(/\d{10}/);
  });
});

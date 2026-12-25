// Reads the published results list (Data Store's "All Internships" PDF) into records, for the lookup on Sonuçlar.
// One reader for the Astro build (src/lib/results.ts) and for `npm run results:publish`, so a layout change in the
// report is caught before it is committed. It is strict on purpose: anything unknown stops the build and the live
// site stays as it was, because a wrong or missing result is worse than a late one.
// Error texts give a page, never a student number: they end up in public CI logs.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// Left edge of each column in points. The PDF's text order is: number, then its rows, then TOTAL.
const X = { id: 52, year: 138, season: 173, type: 224, total: 254, note: 343 };
const at = (x, col) => Math.abs(x - col) <= 2;
const DAYS = (x) => x > 300 && x < 330;                       // right-aligned
const FURNITURE = /^(DAYS|IEInternshipRecords|LastUpdated:.*|Page\d+of\d+)$/i;   // page head and foot, spaces removed

/** @param {string} s @returns {string | null} "3 November 2026" → "2026-11-03" */
function isoDate(s) {
  const m = /^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/.exec(s);
  const month = m ? MONTHS.indexOf(m[2]) : -1;
  if (!m || month < 0) return null;
  const d = new Date(Date.UTC(Number(m[3]), month, Number(m[1])));
  return d.getUTCMonth() === month ? d.toISOString().slice(0, 10) : null;
}

/** year, season, type, accepted days, note (as printed)
 * @typedef {[number, "summer" | "winter", "it" | "general" | "production", number, string]} ResultRow */

/** @param {Uint8Array} bytes
 *  @returns {Promise<{ date: string, pages: number, rows: number, students: Record<string, ResultRow[]> }>} */
export async function parseResults(bytes) {
  const doc = await getDocument({ data: new Uint8Array(bytes), disableFontFace: true, isEvalSupported: false, verbosity: 0 }).promise;
  /** @type {Map<string, { page: number, rows: string[][], total: number | null }>} */
  const all = new Map();
  const dates = new Set();
  /** @type {{ page: number, rows: string[][], total: number | null } | null} */
  let student = null;
  /** @type {string[] | null} */
  let row = null;
  let inTotal = false;
  /** @type {(page: number, what: string) => never} */
  const fail = (page, what) => { throw new Error(`results PDF, page ${page}: ${what}`); };

  for (let p = 1; p <= doc.numPages; p++) {
    const { items } = await (await doc.getPage(p)).getTextContent();
    for (const item of items) {
      if (!("str" in item)) continue;
      const s = item.str.trim(), x = item.transform[4];
      if (!s) continue;
      const updated = /^last updated:? (.+)$/i.exec(s);
      if (updated) dates.add(updated[1]);
      if (updated || FURNITURE.test(s.replace(/\s/g, ""))) continue;
      if (at(x, X.id) && /^\d{10}$/.test(s)) {
        if (all.has(s)) fail(p, "a student number appears twice");
        all.set(s, (student = { page: p, rows: [], total: null }));
        row = null; inTotal = false;
      } else if (!student) {
        if (at(x, X.year) && /^\d{4}$/.test(s)) fail(p, "a row before the first student number");
        // the report's title block
      } else if (at(x, X.year) && /^20\d\d$/.test(s) && student.total === null) student.rows.push((row = [s, "", "", "", ""]));
      else if (row && !row[1] && at(x, X.season) && /^(Summer|Winter)$/.test(s)) row[1] = s;
      else if (row && !row[2] && at(x, X.type) && /^(IT|GENERAL|PRODUCTION)$/.test(s)) row[2] = s;
      else if (at(x, X.total) && s === "TOTAL") { inTotal = true; row = null; }
      else if (inTotal && DAYS(x) && /^\d+$/.test(s)) { student.total = Number(s); inTotal = false; }
      else if (row && !row[3] && DAYS(x) && /^\d+$/.test(s)) row[3] = s;
      else if (row && at(x, X.note)) row[4] = `${row[4]} ${s}`.trim();   // a long note wraps over several lines
      else fail(p, `unexpected text at x=${Math.round(x)}`);
    }
  }

  if (!all.size) fail(1, "no students found");
  const date = dates.size === 1 ? isoDate([...dates][0]) : null;
  if (!date) fail(1, `expected one readable "Last updated" date, found ${dates.size} different`);
  let rows = 0;
  /** @type {Record<string, ResultRow[]>} */
  const students = {};
  for (const [id, st] of all) {
    if (!st.rows.length) fail(st.page, "a student number with no internships");
    if (st.rows.some((r) => r.slice(0, 4).some((v) => !v))) fail(st.page, "an incomplete row");
    const sum = st.rows.reduce((n, r) => n + Number(r[3]), 0);
    if (st.total === null ? st.rows.length > 1 : st.total !== sum) fail(st.page, "a total is missing or does not match its rows");
    students[id] = st.rows.map((r) => /** @type {ResultRow} */ ([Number(r[0]), r[1].toLowerCase(), r[2].toLowerCase(), Number(r[3]), r[4]]));
    rows += st.rows.length;
  }
  return { date: /** @type {string} */ (date), pages: doc.numPages, rows, students };
}

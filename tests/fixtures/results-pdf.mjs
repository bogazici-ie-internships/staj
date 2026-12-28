// A small PDF laid out like Data Store's "All Internships" report (same columns, same text order), with invented
// records only. Used by the unit tests and by the e2e fixture builds.
//   lines: per page, [x, y, text][] in stream order
/** @typedef {{ id: string, rows: (string | string[])[][], total?: string, splitAfter?: number }} Student */
/** @typedef {[number, number, string]} Line */
const esc = /** @param {string} s */ (s) => s.replace(/[\\()]/g, "\\$&");
/** @param {Line[][]} pages */
export function writePdf(pages) {
  /** @type {string[]} */
  const objs = [];
  const add = /** @param {string} body */ (body) => objs.push(body);   // object n is the n-th one added
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((lines, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    const s = lines.map(([x, y, t]) => `BT /F1 8 Tf 1 0 0 1 ${x} ${y} Tm (${esc(t)}) Tj ET`).join("\n");
    add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}

/** Invented records. No real number starts with 2099. Notes given as an array are wrapped over several lines. */
/** @type {Student[]} */
export const STUDENTS = [
  { id: "2099400101", rows: [["2025", "Summer", "PRODUCTION", "20", ""]] },
  { id: "2099400175", rows: [["2023", "Summer", "GENERAL", "24", "-2 Sample Note"], ["2024", "Winter", "PRODUCTION", "14", ["-1 Sample Note | -1", "Wrapped Note"]], ["2025", "Summer", "IT", "1", ""]], total: "39", splitAfter: 1 },
];
export const DATE = "3 November 2026";

/** `splitAfter: n` starts a new page after that student's n-th row.
 *  @param {Student[]} students @param {{ date?: string, footerDate?: string, extra?: Line[] }} opts */
export function resultsPdf(students = STUDENTS, { date = DATE, footerDate = date, extra = [] } = {}) {
  /** @type {Line[][]} */
  const pages = [];
  /** @type {Line[]} */
  let page = [];
  let y = 0;
  const start = () => { page = pages.length ? [[304, 779, "DAY S"]] : [[45, 800, "INDUSTRIAL ENGINEERING"], [45, 770, "IE Internship Records"], [480, 780, `Last updated ${date}`], [500, 765, "2019-2026"], [304, 779, "DAY S"]]; pages.push(page); y = 747; };
  start();
  for (const s of students) {
    page.push([52, y - 5, s.id]);
    s.rows.forEach(([year, season, type, days, note], i) => {
      page.push([138, y, String(year)], [173, y, String(season)], [224, y, String(type)], [315, y, String(days)]);
      for (const n of [note].flat()) if (n) { page.push([343, y, n]); y -= 11; }
      y -= 22;
      if (s.splitAfter === i + 1) start();
    });
    if (s.total) { page.push([254, y, "TOTAL"], [315, y - 1, s.total]); y -= 30; }
  }
  page.push(...extra);
  pages.forEach((p, i) => p.push([45, 22, `Last Updated: ${footerDate}`], [257, 22, "IE Internship Records"], [505, 22, `Page ${i + 1} of ${pages.length}`]));
  return writePdf(pages);
}

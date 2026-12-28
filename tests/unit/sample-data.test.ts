// REVIEW-03 Note 1 (D-132): no real-looking student data in the repository's own files. Fails on any IE-looking
// student number (20YY402NNN with a plausible entry year, 2000–2029) and on any @std.bogazici.edu.tr address other
// than the one placeholder in src/lib/submission/sample.json, in src/, tests/, design/ and _maintainer/.
// The live site's docs/ is the frozen migration reference and is not scanned; generated review documents that
// quote it are redacted by scripts/lib/redact-sample.mjs.
// Devlet katkısı (3308): also fails on any checksum-valid T.C. Kimlik No or TR IBAN, and on any Yabancı Kimlik No (11
// digits starting with 99, with or without the T.C. check digits: the form takes either), other than the invented
// values in sample.json. Hits are printed masked (path:line and the first/last two characters), never in full.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { isTckn, isTrIban, refundProblems } from "../../src/lib/submission/contract";
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };

const ROOTS = ["src", "tests", "design", "_maintainer"];
const SKIP_DIRS = new Set(["node_modules", "__screenshots__", "test-results", ".astro"]);
const TEXT = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".astro", ".json", ".yaml", ".yml", ".md", ".html", ".css", ".gs", ".txt", ".csv", ".svg"]);
const SID = /20[0-2]\d402\d{3}/g;
const ADDRESS = /[a-z0-9._%+-]+@std\.bogazici\.edu\.tr/gi;
const TC_RUN = /(?<!\d)[1-9]\d{10}(?!\d)/g;
// Not inside a longer token (a hex hash, an id): every such run counts, since a YKN has no check digits to rule it out.
const YKN_RUN = /(?<![0-9A-Za-z])99\d{9}(?![0-9A-Za-z])/g;
const IBAN_RUN = /TR\d{2}(?: ?\d{4}){5} ?\d{2}(?!\d)/gi; // compact or grouped by four

/** Checksum-valid T.C. Kimlik No / TR IBAN values in a text; IBANs without spaces, upper case. */
function idsIn(s: string): { value: string; index: number }[] {
  const out: { value: string; index: number }[] = [];
  for (const m of s.matchAll(TC_RUN)) if (isTckn(m[0])) out.push({ value: m[0], index: m.index });
  for (const m of s.matchAll(YKN_RUN)) if (!isTckn(m[0])) out.push({ value: m[0], index: m.index });
  for (const m of s.matchAll(IBAN_RUN)) { const v = m[0].replace(/ /g, "").toUpperCase(); if (isTrIban(v)) out.push({ value: v, index: m.index }); }
  return out;
}
/** The invented values: whatever sample.json holds, plus the sample IBAN with its fixed "TR". */
const ALLOWED = new Set([...idsIn(JSON.stringify(SAMPLE)).map((x) => x.value), "TR" + SAMPLE.refund.iban]);
const mask = (v: string) => `${v.slice(0, 2)}…${v.slice(-2)}`;

function files(dir: string, out: string[] = [], ext = TEXT): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(f)) files(p, out, ext); }
    else if (ext.has(extname(f).toLowerCase())) out.push(p);
  }
  return out;
}
// The T.C. Kimlik No / IBAN pass reads more: also scripts/, .github/ and the top-level text files (docs/, dist*,
// public/ and node_modules/ stay out).
const ID_TEXT = new Set([...TEXT, ".py", ".sh"]);
const idFiles = () => [
  ...readdirSync(".").filter((f) => statSync(f).isFile() && ID_TEXT.has(extname(f).toLowerCase())),
  ...[...ROOTS, "scripts", ".github"].flatMap((root) => files(root, [], ID_TEXT)),
];

describe("sample data", () => {
  it("the shared sample passes the portal's checks and is clearly invented", () => {
    for (const sid of [SAMPLE.sid, SAMPLE.sid2]) { expect(sid).toMatch(/^20\d{8}$/); expect(Number(sid.slice(2, 4))).toBeGreaterThan(90); }
    expect(SAMPLE.email).toMatch(/^[a-z.]+@std\.bogazici\.edu\.tr$/);
    expect(refundProblems(SAMPLE.refund)).toEqual([]);
    expect(isTckn(SAMPLE.refundYkn) && SAMPLE.refundYkn.startsWith("99")).toBe(true);
    expect(SAMPLE.refundYknNoCheck).toMatch(/^99\d{9}$/);
    expect(isTckn(SAMPLE.refundYknNoCheck)).toBe(false);
    expect([...ALLOWED].sort()).toEqual([SAMPLE.refund.tc, SAMPLE.refundYkn, SAMPLE.refundYknNoCheck, "TR" + SAMPLE.refund.iban].sort());
    for (const v of [...ALLOWED, SAMPLE.refund.sgk]) expect(v).not.toMatch(new RegExp(SID.source));
  });
  it("the T.C. Kimlik No / IBAN scanner finds a checksum-valid value that is not the sample", () => {
    // Built at run time with the published check-digit rules, so no such literal sits in the repository.
    const tc = (nine: string) => {
      const d = [...nine].map(Number);
      const d10 = (((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10 + 10) % 10;
      return nine + d10 + ([...d, d10].reduce((a, b) => a + b, 0) % 10);
    };
    const iban = (bban: string) => {
      let r = 0;
      for (const ch of bban + "292700") r = (r * 10 + Number(ch)) % 97;
      return "TR" + String(98 - r).padStart(2, "0") + bban;
    };
    const t = tc("135792468"), i = iban("9999800000000000067890");
    const text = `x ${t} y ${i.replace(/(.{4})/g, "$1 ").trim()} z ${i.toLowerCase()} ${SAMPLE.refund.tc} TR${SAMPLE.refund.iban}`;
    expect(idsIn(text).map((x) => x.value).filter((v) => !ALLOWED.has(v)).map(mask)).toEqual([t, i, i].map(mask));
    expect(idsIn(`${t}1 0${t.slice(1)}`)).toEqual([]);
    // A Yabancı Kimlik No is found with or without the T.C. check digits; not inside a hex hash or a longer number.
    const y = "99" + "86420" + "1357", y2 = tc("998642013").slice(0, 11);
    expect(idsIn(`a ${y} b ${y2}`).map((x) => x.value).sort()).toEqual([y, y2].sort());
    expect(idsIn(`f0${y}e 1${y} ${y}5`)).toEqual([]);
  });
  it("no real-looking student number or student address anywhere else", () => {
    const hits: string[] = [];
    for (const root of ROOTS) for (const p of files(root)) {
      const s = readFileSync(p, "utf8");
      for (const m of s.matchAll(SID)) hits.push(`${p}: ${m[0]}`);
      for (const m of s.matchAll(ADDRESS)) if (m[0].toLowerCase() !== SAMPLE.email) hits.push(`${p}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
  });
  it("no real-looking T.C. Kimlik No or TR IBAN anywhere (only the invented sample values)", () => {
    const hits: string[] = [];
    for (const p of idFiles()) {
      const s = readFileSync(p, "utf8");
      for (const { value, index } of idsIn(s)) if (!ALLOWED.has(value)) hits.push(`${p}:${s.slice(0, index).split("\n").length}: ${mask(value)}`);
    }
    expect(hits).toEqual([]);
  });
});

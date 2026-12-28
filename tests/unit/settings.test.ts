import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isoYmd } from "../../src/lib/calendar-today";
import { AY_TAM, MONTHS_EN, dayIndex, fromDayIndex, parseEnDate, parseTrDate, yearRange, type Ymd } from "../../src/lib/dates";
import { deriveSite, formKey, headingYear, loadSettings, stripRange, stripYearLabel } from "../../src/lib/settings";

const real = readFileSync("settings.yml", "utf8");
// Every edit below is derived from the real file, so a term rollover needs no change here.
const S = loadSettings();
const nextDay = (a: Ymd) => fromDayIndex(dayIndex(a) + 1);
const trText = (a: Ymd) => `${a.d} ${AY_TAM[a.m - 1]} ${a.y}`;
const enText = (a: Ymd) => `${MONTHS_EN[a.m - 1]} ${a.d}, ${a.y}`;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function variant(edit: (s: string) => string) {
  const dir = mkdtempSync(join(tmpdir(), "staj-"));
  const p = join(dir, "settings.yml");
  writeFileSync(p, edit(real));
  return p;
}

describe("settings.yml", () => {
  it("the real file loads and derives", () => {
    const s = loadSettings();
    const site = deriveSite(s);
    expect(site.lock?.time).toBe("10:00");
    expect(site.closesMs! - site.deadlineMs!).toBe(s.donem.gec_teslim_gun * 86_400_000);
  });
  it("an _en date naming another day fails the build", () => {
    const row = S.takvim.find((r) => parseEnDate(r.baslangic_en))!;
    const p = variant((t) => t.replaceAll(`baslangic_en: "${row.baslangic_en}"`, `baslangic_en: "${enText(nextDay(parseEnDate(row.baslangic_en)!))}"`));
    expect(() => loadSettings(p)).toThrow(/aynı gün değil/);
  });
  it("a calendar deadline that drifts from teslim_kilit fails the build", () => {
    const row = S.takvim.find((r) => r.kategori === "teslim")!;
    const next = nextDay(parseTrDate(row.tarih)!);
    const p = variant((t) => t.replaceAll(`tarih: "${row.tarih}"`, `tarih: "${trText(next)}"`).replaceAll(`tarih_en: "${row.tarih_en}"`, `tarih_en: "${enText(next)}"`));
    expect(() => deriveSite(loadSettings(p))).toThrow(/uyuşmuyor/);
  });
  it("teslim_kilit: \"\" (no lock) and an unannounced term still build", () => {
    // The last dated term becomes "to be announced" (an undated term is listed last).
    const term = S.takvim.filter((r) => r.staj_durum === "kapali" && parseTrDate(r.baslangic) && parseTrDate(r.bitis)).at(-1)!;
    const p = variant((t) => t
      .replace(`teslim_kilit: "${S.donem.teslim_kilit}"`, 'teslim_kilit: ""')
      // (global: the file's header comments may quote the same example dates)
      .replace(new RegExp(`baslangic: "${esc(term.baslangic!)}",\\s*bitis: "${esc(term.bitis!)}",`, "g"), 'tarih: "Güncellenecektir",')
      .replace(new RegExp(`baslangic_en: "${esc(term.baslangic_en!)}",\\s*bitis_en: "${esc(term.bitis_en!)}",`, "g"), 'tarih_en: "To be announced",'));
    const site = deriveSite(loadSettings(p));
    expect(site.lock).toBeNull();
    expect(site.serit.tr.liste.at(-1)).toMatchObject({ ad: term.baslik, aralik: "Güncellenecektir" });
  });
  it("the strip's year label: one year, or both years with an en dash", () => {
    expect(yearRange({ y: 2027, m: 1, d: 1 }, { y: 2027, m: 12, d: 31 })).toBe("2027");
    expect(yearRange({ y: 2026, m: 12, d: 1 }, { y: 2027, m: 12, d: 31 })).toBe("2026\u20132027");
    expect(stripYearLabel()).toBe(String(S.donem.year_done));   // from donem.year_done
  });
  it("the strip is the calendar year of year_done, with nothing to set", () => {
    expect(stripRange(2027)).toEqual({ stripStart: { y: 2027, m: 1, d: 1 }, stripEnd: { y: 2027, m: 12, d: 31 } });
    const p = variant((t) => t.replace(`year_done: ${S.donem.year_done}`, `year_done: ${S.donem.year_done + 1}`));
    const next = loadSettings(p);
    expect(deriveSite({ ...next, takvim: [], donem: { ...next.donem, teslim_kilit: "" } }).stripStart).toEqual({ y: S.donem.year_done + 1, m: 1, d: 1 });
    // The current campaign's own period ends on it (a winter one starts in the December before).
    const { stripStart, stripEnd } = deriveSite(S);
    const at = (iso: string) => dayIndex(isoYmd(iso)!);
    expect(at(S.donem.staj_bitis)).toBeGreaterThanOrEqual(dayIndex(stripStart));
    expect(at(S.donem.staj_bitis)).toBeLessThanOrEqual(dayIndex(stripEnd));
  });
  it("the calendar heading carries the year only for a one-year strip (never a dash in a heading)", () => {
    expect(headingYear({ stripStart: { y: 2027, m: 1, d: 1 }, stripEnd: { y: 2027, m: 12, d: 31 } })).toBe("2027");
    expect(headingYear({ stripStart: { y: 2026, m: 12, d: 1 }, stripEnd: { y: 2027, m: 12, d: 31 } })).toBeNull();
    expect(headingYear()).toBe(String(S.donem.year_done));
  });
  it("CI refuses a missing form key; a local build only proceeds", () => {
    const s = loadSettings();
    const ci = process.env.CI;
    try {
      process.env.CI = "true";
      expect(() => formKey({ ...s, baglantilar: { ...s.baglantilar, form_key: "" } })).toThrow(/form anahtari/);
      delete process.env.CI;
      expect(formKey({ ...s, baglantilar: { ...s.baglantilar, form_key: "" } })).toBe("");
    } finally { if (ci === undefined) delete process.env.CI; else process.env.CI = ci; }
  });
});

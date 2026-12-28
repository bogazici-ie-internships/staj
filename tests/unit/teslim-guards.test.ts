// Devlet katkısı (3308) safeguards that never change the payload: the pay plausibility notice, the review-build portal's
// scenarios (src/lib/submission/fake-portal.ts) and the EK-1 wording of the Teslim page: the EK-1 uploaded with a
// government-contribution submission is the copy signed by the internship coordinator (settings.yml ›
// iletisim.staj_sorumlusu, filled in as {coordinatorName}), not the company-signed one sent before the internship.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import YAML from "yaml";
import { PAY_CHECK_KURUS, parseTl, payLooksOff } from "../../src/lib/submission/contract";

describe("pay plausibility notice (never blocks)", () => {
  it("below 500 TL or above 2.000.000 TL in total; both bounds are allowed", () => {
    expect(PAY_CHECK_KURUS).toEqual({ min: 50_000, max: 200_000_000 });
    for (const [typed, off] of [["499,99", true], ["500,00", false], ["500", false], ["25.000,50", false], ["2.000.000,00", false],
      ["2.000.000,01", true], ["0,01", true], ["250", true], ["90.000.000.000.000", true]] as const)
      expect(payLooksOff(parseTl(typed)), typed).toBe(off);
  });
  it("no notice without a usable amount (the field's own error covers that)", () => {
    for (const v of [null, parseTl(""), parseTl("abc"), parseTl("0"), Number.NaN]) expect(payLooksOff(v), String(v)).toBe(false);
  });
});

describe("review-build portal scenarios", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  async function run(scenario: string, body: Record<string, unknown>) {
    vi.useFakeTimers();
    vi.stubGlobal("location", { search: scenario ? `?fake=${scenario}` : "" });
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { fakePortal } = await import("../../src/lib/submission/fake-portal");
    const portal = fakePortal({ campaignId: "test" });
    const get = portal.getContract(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_000);
    const post = portal.submit(JSON.stringify(body), new AbortController().signal);
    await vi.advanceTimersByTimeAsync(10_000);
    return { get: (await (await get).json()) as Record<string, any>, post: (await (await post).json()) as Record<string, any> };
  }
  const REFUND = { flags: { reimbursement: true }, refund: { payKurus: 2_500_050 } };
  it("a current Code.gs: features.refund, and refundSaved only when the details were sent", async () => {
    const withRefund = await run("", REFUND);
    expect(withRefund.get.features).toEqual({ refund: 1 });
    expect(withRefund.post).toMatchObject({ ok: true, refundSaved: true });
    const without = await run("", { flags: { reimbursement: false } });
    expect(without.post.ok).toBe(true);
    expect("refundSaved" in without.post).toBe(false);
  });
  it("kayitsiz: the submission is accepted but the Geri Ödeme row is not confirmed (no refundSaved)", async () => {
    const r = await run("kayitsiz", REFUND);
    expect(r.get.features).toEqual({ refund: 1 });
    expect(r.post.ok).toBe(true);
    expect(typeof r.post.submissionId).toBe("string");
    expect("refundSaved" in r.post).toBe(false);
  });
  it("eski: an older Code.gs announces no features", async () => {
    expect("features" in (await run("eski", REFUND)).get).toBe(false);
  });
});

describe("EK-1 at submission is the coordinator-signed copy (teslim.yaml)", () => {
  const T = YAML.parse(readFileSync("src/content/pages/teslim.yaml", "utf8"));
  const COORDINATOR = String(YAML.parse(readFileSync("settings.yml", "utf8")).iletisim.staj_sorumlusu.ad);
  const strings: { key: string; tr: string; en: string }[] = [];
  (function walk(o: unknown, path: string) {
    if (o && typeof o === "object" && !Array.isArray(o) && typeof (o as any).tr === "string" && typeof (o as any).en === "string")
      strings.push({ key: path, tr: (o as any).tr, en: (o as any).en });
    else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, path ? `${path}.${k}` : k);
  })(T, "");
  const TR = "staj koordinatörü {coordinatorName} tarafından imzalanmış";
  const EN = "signed by the internship coordinator, {coordinatorName}";
  it("the situation hint, the EK-1 slot hint, the side-panel line and the missing-EK-1 text name the signed copy", () => {
    for (const s of [T.situations.reimbursement.hint, T.documents.ek1Hint, T.prep.ek1Short, T.serverErrors.missing_ek1]) {
      expect(s.tr.toLocaleLowerCase("tr")).toContain(TR.toLocaleLowerCase("tr"));
      expect(s.en).toContain(EN);
    }
    // Where it helps: the company-signed copy alone is not enough.
    for (const s of [T.situations.reimbursement.hint, T.documents.ek1Hint]) {
      expect(s.tr).toContain("yalnızca şirketin imzaladığı nüsha yeterli değildir");
      expect(s.en).toContain("a copy signed only by the company is not enough");
    }
  });
  it("no submission text asks for the EK-1 used at the start of the internship, and the coordinator is never hardcoded", () => {
    expect(strings.length).toBeGreaterThan(100);
    expect(COORDINATOR.length).toBeGreaterThan(3);
    for (const { key, tr, en } of strings) {
      expect(tr, key).not.toMatch(/aynı EK-1|staj başında kullanılan|staj başındaki|aynı formun/i);
      expect(en, key).not.toMatch(/same EK-1|EK-1 used at the start|start of the internship|same form/i);
      expect(`${tr} ${en}`, key).not.toContain(COORDINATOR);
    }
  });
  // Home is the first page students read: its "Stajdan Sonra" upload line asks for the same signed copy.
  it("Home's 'Stajdan Sonra' upload line names the signed copy too, through the placeholder", () => {
    const H = YAML.parse(readFileSync("src/content/pages/home.yaml", "utf8"));
    const after = (H.process.phases as { anchor: string; items: { tr: string; en: string }[] }[]).find((p) => p.anchor === "sonrasi")!;
    const upload = after.items.filter((s) => s.tr.includes("EK-1") && s.tr.includes("yükleyiniz"));
    expect(upload.length).toBe(1);
    // Only with the government contribution (maintainer, 2026-11-28): a student without it is not asked for this EK-1.
    expect(upload[0].tr.replace(/\*\*/g, "")).toContain(`Şirket devlet katkısı talep ediyorsa ödeme dekontu veya bordro ile ${TR} EK-1'i de yükleyiniz.`);
    expect(upload[0].en.replace(/\*\*/g, "")).toContain(`If the company claims the government contribution, also upload the payment receipt or payslip and the EK-1 ${EN}.`);
    expect(`${upload[0].tr} ${upload[0].en}`).not.toContain(COORDINATOR);
  });
});

// The payment receipt or payslip of a government-contribution submission must show the student's and the company's
// details: on the Kimlik situation, the receipt slot and the side panel (addressing the student) and on the process,
// forms and FAQ pages (about the student).
describe("the payment receipt shows the student's and the company's details", () => {
  const T = YAML.parse(readFileSync("src/content/pages/teslim.yaml", "utf8"));
  /** Every { tr, en } pair of a content file (comments are not text). */
  const pairs = (f: string) => {
    const out: { tr: string; en: string }[] = [];
    (function walk(o: unknown) {
      if (o && typeof o === "object" && !Array.isArray(o) && typeof (o as any).tr === "string" && typeof (o as any).en === "string") out.push(o as any);
      else if (o && typeof o === "object") for (const v of Object.values(o)) walk(v);
    })(YAML.parse(readFileSync(`src/content/${f}`, "utf8")));
    return out;
  };
  it("the situation hint, the receipt slot hint and the side-panel line say so to the student", () => {
    for (const s of [T.situations.reimbursement.hint, T.documents.dekontHint, T.prep.dekontShort]) {
      expect(s.tr).toMatch(/sizin ve şirketin bilgileri/u);
      expect(s.en).toMatch(/your details and the company's/);
    }
  });
  it("the process, forms and FAQ pages say so in one text, in both languages", () => {
    for (const f of ["docs/surec.yaml", "docs/formlar.yaml", "docs/sss.yaml"]) {
      const hit = pairs(f).filter((p) => /öğrencinin ve şirketin bilgileri/u.test(p.tr) && /the student's and the company's details/.test(p.en));
      expect(hit.length, f).toBe(1);
    }
  });
});

// When results come out: on average within settings.yml › sonuclar.ilan_gun days of the deadline, written as
// {resultsDays} so the number lives in one place; "periodically" alone is gone.
describe("results timing comes from settings.yml (sonuclar.ilan_gun)", () => {
  const S = YAML.parse(readFileSync("settings.yml", "utf8"));
  const files = ["docs/sss.yaml", "docs/sonuclar.yaml", "pages/home.yaml", "pages/teslim.yaml"];
  it("settings.yml holds the number", () => {
    expect(Number.isInteger(S.sonuclar.ilan_gun) && S.sonuclar.ilan_gun > 0).toBe(true);
  });
  it("Home, the Teslim receipt, Sonuçlar and SSS use the placeholder, never a typed number or 'periodically'", () => {
    for (const f of files) {
      const s = readFileSync(`src/content/${f}`, "utf8");
      expect(s, f).toContain("ortalama {resultsDays} gün içinde");
      expect(s, f).toContain("on average within {resultsDays} days");
      expect(s, f).not.toMatch(/periyodik|periodically/i);
      expect(s, f).not.toMatch(/ortalama \d+ gün|within (about )?\d+ days/i);
    }
  });
});

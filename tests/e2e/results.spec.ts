// RESULTS-02: the lookup by student number on Sonuçlar. Own builds (STAJ_RESULTS_DIR, test builds only) from a
// temporary git repository with an invented list (tests/fixtures/results-pdf.mjs) and a fixed commit time, so the
// default dist/ may or may not hold the real file.  file — All_Internships.pdf · empty — no file
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { resultsPdf } from "../fixtures/results-pdf.mjs";
import { open } from "./helpers";

const ID = "2099400175", SINGLE = "2099400101", UNKNOWN = "2099999999";   // invented
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
function repo(name: string, files: [name: string, iso: string][]) {
  const dir = mkdtempSync(join(tmpdir(), `staj-results-${name}-`));
  const g = (args: string[], extra = {}) => execFileSync("git", ["-C", dir, "-c", "commit.gpgsign=false", ...args], { env: { ...env, ...extra }, stdio: "ignore" });
  g(["init", "-q"]);
  for (const [c, iso] of files) {
    writeFileSync(join(dir, c), resultsPdf());
    g(["add", "-A"]); g(["commit", "-q", "-m", c], { GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso });
  }
  return dir;
}
function build(name: string, results: string) {
  const out = join(mkdtempSync(join(tmpdir(), `staj-results-${name}-out-`)), "dist");
  execFileSync("npx", ["astro", "build"], { env: { ...process.env, STAJ_RESULTS_DIR: results, STAJ_OUT: out }, stdio: "ignore" });
  mkdirSync(join(out, "internships"), { recursive: true });
  for (const f of readdirSync(results).filter((x) => x.endsWith(".pdf"))) copyFileSync(join(results, f), join(out, "internships", f));
  return out;
}
const UPDATED = "2026-10-12T16:30:00+03:00";   // → ?v=1791811800
let file: string, empty: string;
test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(240_000);
  file = build("file", repo("file", [["All_Internships.pdf", UPDATED]]));
  const none = mkdtempSync(join(tmpdir(), "staj-results-none-"));
  empty = build("empty", none);
});

const ask = async (page: Page, no: string) => { await page.locator("#results-no").fill(no); await page.locator("#results-no").press("Enter"); };
const out = (page: Page) => page.locator("[data-results-out]");
const items = (page: Page) => page.locator(".results__item").evaluateAll((ls) => ls.map((l) => l.textContent!.replace(/\s+/g, " ").trim()));

test("sorgu: dönem, tür, gün, not ve toplam; tek stajda toplam yok (TR)", async ({ page }) => {
  await open(page, "sonuclar/", { site: file });
  await expect(page.locator(".results__date")).toHaveText("Listenin tarihi: 3 Kasım 2026");
  await ask(page, ID);
  await expect(out(page).locator("h3")).toHaveText(ID);
  expect(await items(page)).toEqual(["2023 Yaz Genel 24 gün -2 Sample Note", "2024 Kış Üretim 14 gün -1 Sample Note | -1 Wrapped Note", "2025 Yaz IT 1 gün", "Toplam 39 gün"]);
  await expect(page.locator(".results__note").first()).toHaveAttribute("lang", "en");
  await ask(page, SINGLE);
  await expect(out(page).locator("h3")).toHaveText(SINGLE);
  expect(await items(page)).toEqual(["2025 Yaz Üretim 20 gün"]);
});

test("sorgu: EN metinler, tekil gün", async ({ page }) => {
  await open(page, "en/sonuclar/", { site: file });
  await expect(page.locator(".results__date")).toHaveText("List date: 3 November 2026");
  await ask(page, ID);
  await expect(out(page).locator("h3")).toHaveText(ID);
  expect(await items(page)).toEqual(["2023 Summer General 24 workdays -2 Sample Note", "2024 Winter Production 14 workdays -1 Sample Note | -1 Wrapped Note", "2025 Summer IT 1 workday", "Total 39 workdays"]);
});

test("geçersiz ve listede olmayan numara; boşluklu yapıştırma kabul edilir", async ({ page }) => {
  await open(page, "sonuclar/", { site: file });
  const input = page.locator("#results-no");
  for (const bad of ["", "2099", "20994001755", "209940017a"]) {
    await ask(page, bad);
    await expect(out(page)).toHaveText("Öğrenci numarası 10 haneli olmalıdır.");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeFocused();
  }
  await ask(page, UNKNOWN);
  await expect(out(page)).toContainText("Bu numara listede yok.");
  await expect(input).not.toHaveAttribute("aria-invalid");
  await ask(page, ` ${ID.slice(0, 4)} ${ID.slice(4)} `);
  await expect(out(page).locator("h3")).toHaveText(ID);
});

test("veri sayfayla değil ilk sorguda, bir kez yüklenir; numara adrese ve isteklere girmez", async ({ page }) => {
  const urls: string[] = [], bodies: string[] = [];
  page.on("request", (r) => { urls.push(r.url()); bodies.push(r.postData() ?? ""); });
  await open(page, "sonuclar/", { site: file });
  await page.waitForLoadState("networkidle");
  const lists = () => urls.filter((u) => u.includes("/internships/"));
  expect(lists()).toEqual([]);
  await ask(page, ID);
  await expect(out(page).locator("h3")).toHaveText(ID);
  await ask(page, SINGLE);
  await expect(out(page).locator("h3")).toHaveText(SINGLE);
  expect(lists().map((u) => new URL(u).pathname + new URL(u).search)).toEqual(["/staj/internships/results.json?v=1791811800"]);
  expect([...urls, ...bodies, page.url()].join("\n")).not.toMatch(new RegExp(`${ID}|${SINGLE}`));
});

test("veri yüklenemezse açıklama ve PDF bağlantısı; sonraki sorgu yeniden dener", async ({ page }) => {
  await open(page, "sonuclar/", { site: file });
  await page.route("**/results.json*", (r) => r.abort());
  await ask(page, ID);
  await expect(out(page)).toHaveText("Sonuçlar yüklenemedi. Yeniden deneyiniz veya tüm listeyi açınız.");
  await page.unroute("**/results.json*");
  await ask(page, ID);
  await expect(out(page).locator("h3")).toHaveText(ID);
});

test("tüm liste PDF olarak açılır; gömülü görüntüleyici ve dış bağlantı yok", async ({ page }) => {
  await open(page, "sonuclar/", { site: file });
  const href = "/staj/internships/All_Internships.pdf?v=1791811800", link = page.locator("[data-results-open]");
  await expect(link).toHaveAttribute("href", href);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toContainText("Tüm listeyi aç (PDF)");
  const res = await page.evaluate(async (u) => { const r = await fetch(u); return [r.status, r.headers.get("content-type")]; }, href);
  expect(res).toEqual([200, "application/pdf"]);
  await expect(page.locator('main iframe, main a[href*="//drive."]')).toHaveCount(0);
});

test("JavaScript kapalıyken form yok, PDF bağlantısı var", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await open(page, "sonuclar/", { site: file });
  await expect(page.locator("[data-results-form]")).toBeHidden();
  await expect(page.locator("[data-results-open]")).toBeVisible();
  await ctx.close();
});

test("yerleşim: masaüstünde yan yana, telefonda alt alta ve taşma yok; dosya olsa da olmasa da", async ({ page }) => {
  const box = () => page.locator(".doc__main > .ds").evaluateAll((s) => s.map((x) => { const r = x.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; }));
  for (const site of [file, empty]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "sonuclar/", { site });
    let [a, b, c] = await box();
    expect(a.y).toBe(b.y); expect(b.x).toBeGreaterThan(a.x); expect(c.x).toBe(b.x); expect(c.y).toBeGreaterThan(b.y);
    for (const w of [320, 375]) {
      await page.setViewportSize({ width: w, height: 812 });
      await open(page, "sonuclar/", { site });
      if (site === file) { await ask(page, ID); await expect(out(page).locator("h3")).toHaveText(ID); }
      [a, b, c] = await box();
      expect([b.x, c.x]).toEqual([a.x, a.x]); expect(b.y).toBeGreaterThan(a.y); expect(c.y).toBeGreaterThan(b.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${w}px`).toBeLessThanOrEqual(0);
    }
  }
});

// Same WCAG tags as a11y.spec.ts; with a result and with an error on the page.
test("axe: sonuç ve hata görünürken (açık ve koyu tema)", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await open(page, "sonuclar/", { site: file });
    for (const no of [ID, "1"]) {
      await ask(page, no);
      await expect(out(page).locator(no === ID ? "h3" : ".results__err")).toBeVisible();
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`), scheme).toEqual([]);
    }
  }
});

test("dosya yoksa tek satır, form ve veri dosyası yok (TR/EN)", async ({ page }) => {
  expect(existsSync(join(empty, "internships", "results.json"))).toBe(false);
  for (const [rel, text] of [["sonuclar/", "Sonuçlar henüz yayımlanmadı."], ["en/sonuclar/", "Results have not been published yet."]] as const) {
    await open(page, rel, { site: empty });
    await expect(page.locator("[data-results='empty'] .results__empty")).toHaveText(text);
    await expect(page.locator("[data-results-form], [data-results-open]")).toHaveCount(0);
  }
});

test("öğrenci kayıtları yalnız veri dosyasında: arama dizininde ve sayfada yok", () => {
  const read = (...p: string[]) => readFileSync(join(file, ...p), "utf8");
  expect(read("internships", "results.json")).toContain(ID);
  expect(read("search", "tr.json")).toContain("Tüm listeyi aç (PDF)");
  expect(read("search", "en.json")).toContain("Open the full list (PDF)");
  for (const s of [read("search", "tr.json"), read("search", "en.json"), read("sonuclar", "index.html"), read("en", "sonuclar", "index.html")]) { expect(s).not.toContain(ID); expect(s).not.toContain("Sample Note"); }
  expect(readFileSync(join(empty, "search", "tr.json"), "utf8")).toContain("Sonuçlar henüz yayımlanmadı.");
});

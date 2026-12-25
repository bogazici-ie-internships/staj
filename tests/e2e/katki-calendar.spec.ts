// The calendar beside the date boxes on the Devlet Katkısı step (maintainer, 2026-11-28; Submission.tsx, DatePick.tsx):
//  - the three boxes stay (typing works as before); "Takvimden seç" opens a month view in the page's language,
//    Monday first, at the term's internship start (or the start date, for the end) from settings.yml;
//  - picking a day fills all three boxes, closes it and puts focus back on its button; Escape closes it unchanged;
//  - it offers only days the checks accept (the end from the start on, within 180 days);
//  - opening it does not raise the date's error, and a shown error follows the picked date;
//  - axe-clean while open; no sideways scroll at 320 px.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { SETTINGS, flow, open } from "./helpers";
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };

type Lang = "tr" | "en";
const D = SETTINGS.donem;
const LOCALE: Record<Lang, string> = { tr: "tr-TR", en: "en-GB" };
/** "Aralık 2026" / "December 2026" for an ISO date, as the calendar's heading says it. */
const monthOf = (iso: string, lang: Lang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const PICK = { tr: "Takvimden seç", en: "Choose from calendar" };
const LABEL = { tr: { start: "Staj başlangıç tarihi", end: "Staj bitiş tarihi" }, en: { start: "Internship start date", end: "Internship end date" } };
const boxes = (page: Page, w: "start" | "end") =>
  Promise.all([`#suf-${w}`, `#suf-${w}-m`, `#suf-${w}-y`].map((s) => page.inputValue(s))).then((v) => v.join("."));
const pop = (page: Page) => page.locator(".suf-cal-pop");
/** Wait until focus is on the calendar's focused day (its autoFocus runs just after the popover shows). */
const inGrid = (page: Page) => expect(pop(page).locator('.suf-cal__day[tabindex="0"]')).toBeFocused();
const day = (page: Page, n: number) => pop(page).locator(".suf-cal__day:not([data-outside-month])").getByText(String(n), { exact: true });

async function toKatki(page: Page, lang: Lang) {
  await open(page, `${lang === "en" ? "en/" : ""}teslim/`); await flow.ready(page);
  await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
  await page.waitForSelector('.suf[data-step="katki"]');
  await expect(page.locator("#suf-h-katki")).toBeFocused();          // the step moves focus to its heading first
}

for (const lang of ["tr", "en"] as const) test(`takvim: tıklayarak başlangıç ve bitiş seçilir, adım geçilir (${lang})`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page, lang);
  const startBtn = page.locator("#suf-start-cal");
  await expect(startBtn).toHaveText(PICK[lang]);
  await expect(startBtn).toHaveAccessibleName(`${PICK[lang]}, ${LABEL[lang].start}`);
  await expect(startBtn).toHaveAttribute("aria-expanded", "false");
  // Start: opens at the term's internship start, in the page's language, Monday first.
  await startBtn.click();
  await expect(pop(page)).toBeVisible();
  await expect(page.getByRole("dialog", { name: LABEL[lang].start })).toBeVisible();
  await expect(startBtn).toHaveAttribute("aria-expanded", "true");
  await expect(pop(page).locator(".suf-cal__title")).toHaveText(monthOf(D.staj_baslangic, lang));
  await expect(pop(page).locator(".suf-cal__wd").first()).toHaveText(lang === "tr" ? "Pzt" : "Mon");
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  await day(page, 14).click();
  await expect(pop(page)).toHaveCount(0);
  await expect(startBtn).toBeFocused();
  const [sy, sm] = String(D.staj_baslangic).split("-");
  expect(await boxes(page, "start")).toBe(`14.${Number(sm)}.${sy}`);
  // Back on the button, a screen reader hears the date now in the boxes.
  const words = new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${sy}-${sm}-14T00:00:00Z`));
  await expect(startBtn).toHaveAccessibleDescription(`${lang === "tr" ? "Girilen tarih" : "Date entered"}: ${words}`);
  await expect(page.locator("#suf-end-cal")).not.toHaveAttribute("aria-describedby");
  // End: opens at the start date; the days before it are not offered.
  await page.locator("#suf-end-cal").click();
  await expect(pop(page).locator(".suf-cal__title")).toHaveText(monthOf(`${sy}-${sm}-14`, lang));
  await expect(day(page, 13)).toHaveAttribute("data-disabled", "true");
  await expect(day(page, 14)).not.toHaveAttribute("data-disabled", "true");
  await pop(page).locator(".suf-cal__nav").nth(1).click();          // next month
  await day(page, 15).click();
  await expect(page.locator("#suf-end-cal")).toBeFocused();
  const next = new Date(Date.UTC(Number(sy), Number(sm), 15));       // the month after the start's
  expect(await boxes(page, "end")).toBe(`15.${next.getUTCMonth() + 1}.${next.getUTCFullYear()}`);
  await expect(page.locator(".suf-date__err")).toHaveCount(0);
  // The rest typed as before; the picked dates pass the same checks.
  for (const [k, sel] of [["tc", "#suf-tc"], ["workdays", "#suf-days"], ["company", "#suf-company"], ["vkn", "#suf-vkn"], ["sgk", "#suf-sgk"],
    ["iban", "#suf-iban"], ["staff", "#suf-staff"], ["pay", "#suf-pay"]] as const) await page.fill(sel, SAMPLE.refund[k]);
  await flow.next(page);
  await expect(page.locator('.suf[data-step="belgeler"]')).toBeVisible();
});

test("takvim: klavyeyle seçilir, Escape değiştirmeden kapatır (EN, 360 px)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await toKatki(page, "en");
  const btn = page.locator("#suf-start-cal");
  await btn.focus();
  await page.keyboard.press("Enter");
  await expect(pop(page).locator(".suf-cal__title")).toHaveText(monthOf(D.staj_baslangic, "en"));
  await inGrid(page);
  // Focus is on the term's start day; one day right, one week down, Enter.
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  await expect(pop(page)).toHaveCount(0);
  await expect(btn).toBeFocused();
  const s = new Date(`${D.staj_baslangic}T00:00:00Z`); s.setUTCDate(s.getUTCDate() + 8);
  expect(await boxes(page, "start")).toBe(`${s.getUTCDate()}.${s.getUTCMonth() + 1}.${s.getUTCFullYear()}`);
  // Escape: closed, focus back, nothing changed.
  await page.keyboard.press("Enter");
  await expect(pop(page)).toBeVisible();
  await inGrid(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(pop(page)).toHaveCount(0);
  await expect(btn).toBeFocused();
  expect(await boxes(page, "start")).toBe(`${s.getUTCDate()}.${s.getUTCMonth() + 1}.${s.getUTCFullYear()}`);
  await expect(page.locator(".suf-date__err")).toHaveCount(0);
});

test("takvim: açmak hata çıkarmaz; gösterilen hata seçilen tarihle düzelir (TR)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page, "tr");
  // Half-typed, then the calendar: no error while choosing, none after the pick.
  await page.fill("#suf-start", "14");
  await page.locator("#suf-start-cal").click();
  await expect(pop(page)).toBeVisible();
  await inGrid(page);
  await expect(page.locator("#suf-start-err")).toHaveCount(0);
  // Closed without a pick: focus is back on the button, inside the date, so still no error.
  await page.keyboard.press("Escape");
  await expect(page.locator("#suf-start-cal")).toBeFocused();
  await expect(page.locator("#suf-start-err")).toHaveCount(0);
  await page.locator("#suf-start-cal").click();
  await inGrid(page);
  await day(page, 20).click();
  await expect(page.locator("#suf-start-err")).toHaveCount(0);
  expect((await boxes(page, "start")).startsWith("20.")).toBe(true);
  // A date that does not exist, typed and left: the error shows; a picked day clears it.
  await page.fill("#suf-end", "31"); await page.fill("#suf-end-m", "2"); await page.fill("#suf-end-y", "2027");
  await page.locator("#suf-days").focus();
  await expect(page.locator("#suf-end-err")).toBeVisible();
  await page.locator("#suf-end-cal").click();
  await day(page, 25).click();
  await expect(page.locator("#suf-end-err")).toHaveCount(0);
});

test("takvim: 320 px'te sayfaya sığar, yana kaydırma yok", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await toKatki(page, "tr");
  await page.locator("#suf-end-cal").scrollIntoViewIfNeeded();
  await page.locator("#suf-end-cal").click();
  await expect(pop(page)).toBeVisible();
  const box = (await pop(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  // The three boxes still share one line; the button may sit under them.
  const ys = await Promise.all(["#suf-end", "#suf-end-m", "#suf-end-y"].map(async (s) => (await page.locator(s).boundingBox())!.y));
  expect(new Set(ys).size).toBe(1);
});

test("takvim yüklenemezse form yerinde kalır: düğme gizlenir, kutulara yazılır (TR)", async ({ page }) => {
  // Offline, or a deploy replaced the chunk while the page was open: the calendar's own chunk does not load.
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "teslim/"); await flow.ready(page);
  await page.route(/\/DatePick\.[^/]+\.js$/, (r) => r.abort());
  await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
  await expect(page.locator("#suf-h-katki")).toBeFocused();
  await page.locator("#suf-start-cal").click();
  await expect(page.locator(".suf-date__pick")).toHaveCount(0);
  await expect(page.locator("#suf-h-katki")).toBeVisible();
  await expect(page.locator("#suf-start")).toBeFocused();
  await flow.refund(page);
  await flow.next(page);
  await expect(page.locator('.suf[data-step="belgeler"]')).toBeVisible();
});

test("takvim açıkken adımdan çıkılırsa (geri hareketi) dönüşte kendiliğinden açılmaz (TR)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page, "tr");
  await page.locator("#suf-end-cal").click();
  await expect(pop(page)).toBeVisible();
  await page.goBack();
  await expect(page.locator('.suf[data-step="kimlik"]')).toBeVisible();
  await expect(pop(page)).toHaveCount(0);
  await flow.next(page);
  await expect(page.locator("#suf-h-katki")).toBeFocused();
  await expect(pop(page)).toHaveCount(0);
  await expect(page.locator("#suf-end-cal")).toHaveAttribute("aria-expanded", "false");
});

test("takvim: düğmeye basılırken kutu hedefsiz odak kaybederse (Safari) hata çıkmaz (TR)", async ({ page }) => {
  // Safari does not focus a pressed button, so the box blurs with no relatedTarget; played here by keeping the focus
  // off the button and blurring the box between pointer down and up.
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page, "tr");
  await page.fill("#suf-start", "14");
  await page.locator("#suf-start-cal").evaluate((b) => b.addEventListener("mousedown", (e) => e.preventDefault(), { once: true }));
  // hover() waits until the button stands still (the step opens with a smooth scroll) and puts the pointer on it; a
  // position read from boundingBox() during that scroll would press beside the button.
  await page.locator("#suf-start-cal").hover();
  await page.mouse.down();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.up();
  await expect(pop(page)).toBeVisible();
  await inGrid(page);
  await expect(page.locator("#suf-start-err")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pop(page)).toHaveCount(0);
  // Leaving the group for real still shows the error for the half-typed date.
  await page.locator("#suf-days").focus();
  await expect(page.locator("#suf-start-err")).toBeVisible();
});

test("takvim önizlemesi: girilen gün seçili, son seçilebilir gün başlangıç + 180; kapanınca odak düğmede (TR)", async ({ page }) => {
  // ?preview=katki-takvim opens the end date's calendar without a press, so React Aria has nothing to give focus back
  // to: the button gets it from Submission.tsx (as after a press in Safari).
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "teslim/?preview=katki-takvim");
  await expect(pop(page)).toBeVisible();
  await inGrid(page);
  const [ey, em, ed] = [SAMPLE.refund.endY, SAMPLE.refund.endM, SAMPLE.refund.endD];
  await expect(pop(page).locator(".suf-cal__title")).toHaveText(monthOf(`${ey}-${em}-${ed.padStart(2, "0")}`, "tr"));
  await expect(day(page, Number(ed))).toHaveAttribute("data-selected", "true");
  // The start is 14.12.2026 in the sample: the last day offered is 180 days later.
  const last = new Date(Date.UTC(Number(SAMPLE.refund.startY), Number(SAMPLE.refund.startM) - 1, Number(SAMPLE.refund.startD) + 180));
  const months = (last.getUTCFullYear() - Number(ey)) * 12 + last.getUTCMonth() + 1 - Number(em);
  for (let i = 0; i < months; i++) await pop(page).locator(".suf-cal__nav").nth(1).click();
  await expect(pop(page).locator(".suf-cal__title")).toHaveText(monthOf(last.toISOString().slice(0, 10), "tr"));
  await expect(day(page, last.getUTCDate())).not.toHaveAttribute("data-disabled", "true");
  await expect(day(page, last.getUTCDate() + 1)).toHaveAttribute("data-disabled", "true");
  await expect(pop(page).locator(".suf-cal__nav").nth(1)).toHaveAttribute("data-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(pop(page)).toHaveCount(0);
  await expect(page.locator("#suf-end-cal")).toBeFocused();
});

test("takvim: kısa ekranda (yan tutulan telefon) çerçevenin içinde kayar, son hafta seçilebilir (TR)", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 340 });
  await toKatki(page, "tr");
  // The button mid-screen: neither the room above nor below holds the month, and the page cannot scroll while it is open.
  await page.locator("#suf-end-cal").evaluate((b) => b.scrollIntoView({ block: "center" }));
  await page.locator("#suf-end-cal").click();
  await inGrid(page);
  const box = (await pop(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(340 + 1);
  // The month's last day: reached by scrolling inside the frame (never drawn outside it), and picked.
  const lastDay = pop(page).locator(".suf-cal__day:not([data-outside-month])").last();
  const n = Number(await lastDay.textContent());
  await lastDay.scrollIntoViewIfNeeded();
  const [d, f] = [(await lastDay.boundingBox())!, (await pop(page).boundingBox())!];
  expect(d.y).toBeGreaterThanOrEqual(f.y);
  expect(d.y + d.height).toBeLessThanOrEqual(f.y + f.height + 1);
  await lastDay.click();
  await expect(pop(page)).toHaveCount(0);
  expect((await boxes(page, "end")).startsWith(`${n}.`)).toBe(true);
});

/** Presses a calendar button while focus stays where it is (no blur at all), as a tap can in Safari. */
async function pressKeepingFocus(page: Page, sel: string) {
  await page.locator(sel).evaluate((b) => b.addEventListener("mousedown", (e) => e.preventDefault(), { once: true }));
  await page.locator(sel).hover();                                         // waits until it stands still (see above)
  await page.mouse.down();
  await page.mouse.up();
}

test("takvim: odak kutuda kalsa da (Safari dokunuşu) açılır (TR)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page, "tr");
  await page.fill("#suf-start", "14");
  await expect(page.locator("#suf-start")).toBeFocused();
  await pressKeepingFocus(page, "#suf-start-cal");
  await expect(pop(page)).toBeVisible();
  await inGrid(page);
  await expect(page.locator("#suf-start-err")).toHaveCount(0);
});

test("takvim yavaş gelirse: tarihte kalan öğrenciye açılır, başka alana geçene açılmaz (TR)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "teslim/"); await flow.ready(page);
  // The chunk takes 1.5 s (a slow network): pressed before it is here.
  await page.route(/\/DatePick\.[^/]+\.js$/, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.fallback(); });
  await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
  await expect(page.locator("#suf-h-katki")).toBeFocused();
  // Moved on to another field while it loads: it does not open by itself and take the focus.
  await page.locator("#suf-end-cal").click();
  await page.locator("#suf-days").focus();
  await page.waitForTimeout(2500);
  await expect(pop(page)).toHaveCount(0);
  await expect(page.locator("#suf-days")).toBeFocused();
  await expect(page.locator("#suf-end-cal")).toHaveAttribute("aria-expanded", "false");
  // Now it is here: a press opens it at once, also with the focus left in a box of the date.
  await page.fill("#suf-start", "14");
  await pressKeepingFocus(page, "#suf-start-cal");
  await expect(pop(page)).toBeVisible();
  await inGrid(page);
});

test("takvim yavaş gelirse ve öğrenci tarihte kalırsa geldiğinde açılır (TR)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "teslim/"); await flow.ready(page);
  await page.route(/\/DatePick\.[^/]+\.js$/, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.fallback(); });
  await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
  await expect(page.locator("#suf-h-katki")).toBeFocused();
  await page.fill("#suf-start", "14");
  await pressKeepingFocus(page, "#suf-start-cal");
  await expect(pop(page)).toBeVisible({ timeout: 6000 });
  await inGrid(page);
  await expect(page.locator("#suf-start-err")).toHaveCount(0);
});

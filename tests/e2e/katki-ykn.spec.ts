// Foreign nationals on the Devlet Katkısı step (maintainer, 2026-11-29; specs: Yabancı Kimlik No):
//  - "Uyruğunuz" above the identity number: T.C. vatandaşıyım (default) / Yabancı uyrukluyum;
//  - a foreign national enters the Yabancı Kimlik No: 11 digits starting with 99, no T.C. check digits;
//  - the label, hint, messages, Kontrol row and receipt follow the choice; the payload carries the number only;
//  - a 99 number typed with T.C. chosen (and not meeting the T.C. rule) points to "Yabancı uyrukluyum";
//  - a shown error follows a switch of the choice; the draft keeps the choice.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEADLINE, HOUR, flow, open, pdf, umamiStub } from "./helpers";
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };

const YKN = SAMPLE.refundYknNoCheck;            // invented; does not meet the T.C. rule (only the 99 rule applies)
const R = SAMPLE.refund;
const T = {
  tr: { choice: "Uyruğunuz", tc: "T.C. vatandaşıyım", ykn: "Yabancı uyrukluyum", tcLabel: "T.C. Kimlik No", yknLabel: "Yabancı Kimlik No",
    yknHint: "99 ile başlayan 11 haneli numaranız; ikamet izni kartınızda yazar" },
  en: { choice: "Your nationality", tc: "I am a Turkish citizen", ykn: "I am a foreign national", tcLabel: "T.C. Identity Number",
    yknLabel: "Foreign Identity Number", yknHint: "Your 11-digit number starting with 99, shown on your residence permit card" },
};
// They also appear in the error summary at the top, so they name the question rather than saying "above".
const MSG = {
  tcYkn: "99 ile başlayan numara Yabancı Kimlik No'dur; yabancı uyruklu iseniz “Uyruğunuz” sorusunda “Yabancı uyrukluyum”u seçiniz.",
  yknTc: "Bu numara bir T.C. Kimlik No'dur; T.C. vatandaşı iseniz “Uyruğunuz” sorusunda “T.C. vatandaşıyım”ı seçiniz.",
  yknInvalid: "Yabancı Kimlik No 99 ile başlayan 11 haneden oluşmalıdır; numaranızı kontrol ediniz.",
  yknEmpty: "Yabancı Kimlik Numaranızı giriniz.",
};
const choose = (page: Page, name: string) => page.locator("label.suf-radio", { hasText: name }).click();
const tcErr = (page: Page) => page.locator(".suf-field").filter({ has: page.locator("#suf-tc") }).locator(".react-aria-FieldError");

async function toKatki(page: Page, lang: "tr" | "en" = "tr", opts: Parameters<typeof open>[2] = {}) {
  const net = await open(page, `${lang === "en" ? "en/" : ""}teslim/`, opts); await flow.ready(page);
  await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
  await expect(page.locator("#suf-h-katki")).toBeFocused();
  return net;
}

test("yabancı uyruklu: Yabancı Kimlik No ile gönderilir; Kontrol ve makbuz etiketi seçime uyar; payload'da yalnız numara", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await umamiStub(page);
  const at = DEADLINE - 2 * HOUR;
  const net = await toKatki(page, "tr", { at,
    reply: () => ({ ok: true, submissionId: "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f", submittedAt: new Date(at).toISOString(), lateDays: 0, refundSaved: true }) });
  const tcRadio = page.getByRole("radio", { name: T.tr.tc });
  await expect(page.getByRole("radiogroup", { name: T.tr.choice })).toBeVisible();
  await expect(tcRadio).toBeChecked();
  await expect(page.locator("#suf-tc")).toHaveAccessibleName(T.tr.tcLabel);
  await choose(page, T.tr.ykn);
  await expect(page.getByRole("radio", { name: T.tr.ykn })).toBeChecked();
  await expect(page.locator("#suf-tc")).toHaveAccessibleName(T.tr.yknLabel);
  await expect(page.locator("#suf-tc")).toHaveAccessibleDescription(T.tr.yknHint);
  await flow.refund(page, { tc: YKN });
  await flow.next(page);
  await expect(page.locator('.suf[data-step="belgeler"]')).toBeVisible();
  for (const [k, f] of Object.entries({ rapor: pdf("rapor.pdf", 20), sicil: pdf("sicil.pdf", 20), anketi: pdf("anket.pdf", 20), dekont: pdf("dekont.pdf", 20), ek1: pdf("ek1.pdf", 20) }))
    await flow.attach(page, k, f);
  await flow.next(page);
  const row = page.locator(".suf-katki-list div").filter({ hasText: YKN });
  await expect(row).toContainText(T.tr.yknLabel);
  await expect(page.locator(".suf-katki-list")).not.toContainText(T.tr.tcLabel);
  await flow.submit(page);
  await expect(page.locator("#suf-done")).toBeVisible();
  const sent = net.posts[0];
  expect(sent.refund.tc).toBe(YKN);
  expect(Object.keys(sent.refund)).not.toContain("idType");
  const done = page.locator("#suf-done-tc");
  await expect(done).toHaveText("•••••••" + YKN.slice(-4));
  await expect(page.locator("#suf-done div").filter({ has: done }).locator("dt")).toHaveText(T.tr.yknLabel);
  expect((await page.content()).replace(/\s/g, "")).not.toContain(YKN);
});

test("T.C. seçiliyken 99'lu numara yol gösterir; seçim değişince gösterilen hata yeni seçime uyar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page);
  await page.fill("#suf-tc", YKN);
  await page.locator("#suf-days").focus();
  await expect(tcErr(page)).toHaveText(MSG.tcYkn);
  await choose(page, T.tr.ykn);
  await expect(tcErr(page)).toHaveCount(0);
  // Neither a 99 number nor a T.C. one with Yabancı chosen: the YKN rule.
  await page.fill("#suf-tc", "12345678901");
  await page.locator("#suf-days").focus();
  await expect(tcErr(page)).toHaveText(MSG.yknInvalid);
  // A T.C. number with Yabancı chosen points back to T.C.; switching clears it and keeps the number.
  await page.fill("#suf-tc", R.tc);
  await page.locator("#suf-days").focus();
  await expect(tcErr(page)).toHaveText(MSG.yknTc);
  await choose(page, T.tr.tc);
  await expect(tcErr(page)).toHaveCount(0);
  await expect(page.locator("#suf-tc")).toHaveValue(R.tc);                 // the number is kept across a switch
  // In the error summary at the top the message reads the same and names the question.
  await page.fill("#suf-tc", YKN);
  await flow.next(page);
  await expect(page.locator(".suf-summary")).toContainText(MSG.tcYkn);
  await expect(page.locator(".suf-summary")).not.toContainText("yukarıda");
});

test("Yabancı Kimlik No: ayraçlarla yapıştırılan numara temizlenir; boş bırakılınca kendi iletisi (özet dahil)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page);
  await choose(page, T.tr.ykn);
  await page.fill("#suf-tc", "99 123.456-789");
  await expect(page.locator("#suf-tc")).toHaveValue(YKN);
  await page.locator("#suf-days").focus();
  await expect(tcErr(page)).toHaveCount(0);
  await page.fill("#suf-tc", "");
  await flow.next(page);
  await expect(page.locator(".suf-summary")).toContainText(MSG.yknEmpty);
  await expect(tcErr(page)).toHaveText(MSG.yknEmpty);
});

test("EN: seçim, etiket ve açıklama İngilizce; axe temiz (yabancı seçili)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page, "en");
  await expect(page.getByRole("radiogroup", { name: T.en.choice })).toBeVisible();
  await expect(page.getByRole("radio", { name: T.en.tc })).toBeChecked();
  await expect(page.locator("#suf-tc")).toHaveAccessibleName(T.en.tcLabel);
  await choose(page, T.en.ykn);
  await expect(page.locator("#suf-tc")).toHaveAccessibleName(T.en.yknLabel);
  await expect(page.locator("#suf-tc")).toHaveAccessibleDescription(T.en.yknHint);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
});

test("taslak seçimi saklar: geri yüklenince yabancı seçili ve numara yerinde", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toKatki(page);
  await choose(page, T.tr.ykn);
  await flow.refund(page, { tc: YKN });
  await page.waitForTimeout(600);                                           // autosave is debounced
  await open(page, "teslim/");
  await flow.ready(page);
  await page.locator("[data-recovery] [data-recovery-restore]").click();
  await flow.next(page);
  await expect(page.locator('.suf[data-step="katki"]')).toBeVisible();
  await expect(page.getByRole("radio", { name: T.tr.ykn })).toBeChecked();
  await expect(page.locator("#suf-tc")).toHaveValue(YKN);
  await expect(page.locator("#suf-tc")).toHaveAccessibleName(T.tr.yknLabel);
});

test("yüksek karşıtlık (forced colors): seçili seçeneğin noktası görünür kalır", async ({ page }) => {
  // Windows high contrast drops backgrounds: the dot is drawn with a border, which it keeps (in the system colour).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ forcedColors: "active" });
  await toKatki(page);
  const dot = (name: string) => page.locator("label.suf-radio", { hasText: name }).locator(".suf-radio__dot");
  const mark = (name: string) => dot(name).evaluate((el) => {
    const a = getComputedStyle(el, "::after");
    return { content: a.content, border: parseFloat(a.borderTopWidth), style: a.borderTopStyle };
  });
  expect(await mark(T.tr.tc)).toEqual({ content: '""', border: 6, style: "solid" });
  expect((await mark(T.tr.ykn)).content).toBe("none");                     // the other one shows no dot
  await choose(page, T.tr.ykn);
  expect(await mark(T.tr.ykn)).toEqual({ content: '""', border: 6, style: "solid" });
});

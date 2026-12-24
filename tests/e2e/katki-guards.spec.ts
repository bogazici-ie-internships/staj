// Devlet katkısı (3308) safeguards around the step, end to end:
//  - the EK-1 uploaded with the government contribution is the copy signed by the internship coordinator
//    (settings.yml › iletisim.staj_sorumlusu), on Hazırlık, the side panel, Kimlik, Belgeler and the server text;
//  - the payment receipt or payslip shows the student's and the company's details (the same places but the server text);
//  - an unusual total pay gets a notice that never blocks and never changes the payload;
//  - a portal that does not take the details (an older Code.gs) says so on Kimlik already, and Gönder stays disabled;
//  - a success reply that does not confirm the Geri Ödeme row (no refundSaved) asks the student to email the assistants;
//  - the Kontrol declaration covers the details typed in.
// Without the situation none of it shows (the flag-off flow is covered, unchanged, by flow.spec.ts and contract.spec.ts).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEADLINE, HOUR, PORTAL_GET, SETTINGS, events, flow, open, pdf, umamiStub } from "./helpers";

const NAME = String(SETTINGS.iletisim.staj_sorumlusu.ad);
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SIGNED = { tr: new RegExp(`staj koordinatörü ${reEsc(NAME)} tarafından imzalanmış`, "i"), en: new RegExp(`signed by the internship coordinator, ${reEsc(NAME)}`) };
const ONLY = { tr: "yalnızca şirketin imzaladığı nüsha yeterli değildir", en: "a copy signed only by the company is not enough" };
/** The payment receipt or payslip must show the student's and the company's details (said to the student on Teslim). */
const RECEIPT = { tr: /sizin ve şirketin bilgileri/u, en: /your details and the company's/ };
const KATKI = { dekont: pdf("dekont.pdf", 30), ek1: pdf("ek1.pdf", 30) };
const OLD_PORTAL = { contract: { ...PORTAL_GET, features: undefined } };
const REF = "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f";
const okReply = (at: number, extra: Record<string, unknown> = {}) => () =>
  ({ ok: true, submissionId: REF, submittedAt: new Date(at).toISOString(), lateDays: 0, ...extra });
const step = (page: Page, s: string) => page.locator(`.suf[data-step="${s}"]`);
const prefix = (lang: "tr" | "en") => (lang === "en" ? "en/" : "");
async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}
/** On Belgeler: the three required documents and the two of the government contribution. */
async function attachAll(page: Page) {
  await expect(step(page, "belgeler")).toBeVisible();
  for (const [k, f] of Object.entries({ rapor: pdf("rapor.pdf", 20), sicil: pdf("sicil.pdf", 20), anketi: pdf("anket.pdf", 20), ...KATKI })) await flow.attach(page, k, f);
}

test.describe("devlet katkısı: EK-1 teslimde koordinatörün imzaladığı nüsha", () => {
  for (const lang of ["tr", "en"] as const) test(`Hazırlık, yan panel, Kimlik ve Belgeler aynı kuralı söyler (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, `${prefix(lang)}teslim/`); await flow.ready(page);
    expect(await page.content()).not.toContain("{coordinatorName}");
    // Hazırlık: under the EK-1 row of the government-contribution documents; the side panel says it in short.
    const prep = page.locator("#suf-ek1-note");
    await expect(prep).toContainText(SIGNED[lang]);
    await expect(prep).toContainText(ONLY[lang]);
    await expect(page.locator(".suf-doclist__group").filter({ has: prep })).toContainText(lang === "en" ? "EK-1 Form" : "EK-1 Formu");
    await expect(page.locator(".teslim__side .ts-docs")).toContainText(SIGNED[lang]);
    // The payment receipt: whose details it shows, on Hazırlık (before the EK-1 note) and in the side panel.
    await expect(page.locator("#suf-dekont-note")).toContainText(RECEIPT[lang]);
    await expect(page.locator("#suf-dekont-note + #suf-ek1-note")).toHaveCount(1);
    await expect(page.locator(".suf-doclist__group").filter({ has: page.locator("#suf-dekont-note") })).toContainText(lang === "en" ? "Payment Receipt or Payslip" : "Ödeme Dekontu veya Bordro");
    await expect(page.locator(".teslim__side .ts-docs")).toContainText(RECEIPT[lang]);
    // Kimlik: the situation's own hint; a portal that takes the details shows no gate.
    await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement");
    const sit = page.locator('[data-flag="reimbursement"]');
    await expect(sit).toContainText(SIGNED[lang]);
    await expect(sit).toContainText(ONLY[lang]);
    await expect(sit).toContainText(RECEIPT[lang]);
    await expect(sit).toContainText(lang === "en" ? "The government contribution details are requested in the next step." : "Sonraki adımda devlet katkısı bilgileri istenecektir.");
    await expect(page.locator("#suf-refund-gate")).toHaveCount(0);
    // Belgeler: the EK-1 slot carries the rule, read with its Choose button; no other slot has a hint.
    await flow.next(page); await flow.refund(page); await flow.next(page);
    await expect(step(page, "belgeler")).toBeVisible();
    const hint = page.locator('[data-slot="ek1"] .suf-slot__hint');
    await expect(hint).toContainText(SIGNED[lang]);
    await expect(hint).toContainText(ONLY[lang]);
    // The payment receipt slot says whose details it shows, also read with its Choose button; no other slot has a hint.
    const receiptHint = page.locator('[data-slot="dekont"] .suf-slot__hint');
    await expect(receiptHint).toContainText(RECEIPT[lang]);
    await expect(page.locator('[data-slot="dekont"] .suf-slot__pick')).toHaveAttribute("aria-describedby", await receiptHint.getAttribute("id") ?? "missing id");
    await expect(page.locator(".suf-slot__hint")).toHaveCount(2);
    await expect(page.locator('[data-slot="ek1"] .suf-slot__pick')).toHaveAttribute("aria-describedby", await hint.getAttribute("id") ?? "missing id");
    expect(await page.content()).not.toContain("{coordinatorName}");
  });

  for (const lang of ["tr", "en"] as const) test(`sunucu EK-1'i eksik bulursa metin imzalı nüshayı ister (${lang})`, async ({ page }) => {
    await open(page, `${prefix(lang)}teslim/`, { reply: () => ({ ok: false, error: "Geri ödeme için EK-1 Formu zorunludur." }) }); await flow.ready(page);
    await flow.toReview(page, { flags: ["reimbursement"], files: KATKI });
    await flow.submit(page);
    await expect(page.locator("#suf-msg")).toContainText(SIGNED[lang]);
    await expect(page.locator("#suf-msg")).not.toContainText("{coordinatorName}");
  });
});

test.describe("devlet katkısı: toplam ücret için yumuşak uyarı", () => {
  test("yazarken çıkmaz; alandan çıkınca görünür, düzeltince kalkar; Devam ve Gönder çalışır; Kontrol'de de; payload aynı", async ({ page }) => {
    await umamiStub(page);
    const at = DEADLINE - 2 * HOUR;
    const net = await open(page, "teslim/", { at, reply: okReply(at, { refundSaved: true }) }); await flow.ready(page);
    await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
    const pay = page.locator("#suf-pay"), note = page.locator("#suf-pay-check");
    const noNote = async () => { await expect(note).toHaveText(""); await expect(pay).not.toHaveAttribute("aria-describedby", /suf-pay-check/); };
    await flow.refund(page);                                                   // 25.000,50 TL: in range
    await pay.blur(); await noNote();
    await pay.fill("2.000.000,01"); await noNote();                            // typing never raises it
    await pay.blur();
    await expect(note).toContainText("toplam net ücreti");
    await expect(pay).toHaveAttribute("aria-describedby", /suf-pay-check/);
    await expect(pay).not.toHaveAttribute("aria-invalid", "true");
    await pay.fill("25.000,50"); await noNote();                               // typing clears it at once
    await pay.fill("250"); await noNote();
    await pay.blur();
    await expect(note).toContainText("Staj süresinin tamamı için");
    await flow.next(page);                                                     // never blocks
    await expect(page.locator(".suf-summary")).toHaveCount(0);
    await attachAll(page);
    await flow.next(page);
    await expect(step(page, "kontrol")).toBeVisible();
    const row = page.locator(".suf-katki-list .suf-review__row").filter({ hasText: "Staj boyunca alınan toplam net ücret" });
    await expect(row).toContainText("250,00 TL");
    await expect(row.locator("#suf-pay-review-check")).toContainText("toplam net ücreti");
    await expect(page.locator("#suf-submit")).toBeEnabled();
    expect(await axe(page)).toEqual([]);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    expect(net.posts[0].refund.payKurus).toBe(25_000);
    expect((await events(page)).map((e) => e[0])).toEqual(["submit_start", "submit_attempt", "submit_success"]);
  });

  test("EN: the notice under the field, and none on Kontrol for a usual amount", async ({ page }) => {
    await open(page, "en/teslim/?preview=katki");
    await page.locator("#suf-pay").fill("0,50");
    await page.locator("#suf-pay").blur();
    await expect(page.locator("#suf-pay-check")).toContainText("Check that you have entered the total net pay for the whole internship, in TL.");
    expect(await axe(page)).toEqual([]);
    await open(page, "en/teslim/?preview=kontrol-katki");
    await expect(page.locator(".suf-katki-list")).toContainText("25,000.50 TL");
    await expect(page.locator("#suf-pay-review-check")).toHaveCount(0);
  });
});

test.describe("devlet katkısı: bu bilgileri almayan portal (eski Code.gs)", () => {
  test("uyarı Kimlik'te kutunun altında çıkar; Gönder kapalı ve uyarıya bağlı; analitikte refund_unavailable bir kez", async ({ page }) => {
    await umamiStub(page);
    const net = await open(page, "teslim/", OLD_PORTAL); await flow.ready(page);
    await flow.start(page); await flow.identity(page);
    await expect(page.locator("#suf-refund-gate")).toHaveCount(0);           // not before the situation is ticked
    await flow.situation(page, "reimbursement");
    const gate = page.locator('[data-flag="reimbursement"] #suf-refund-gate');
    await expect(gate).toHaveText("Devlet katkısı bilgileri şu anda gönderilemiyor. Durumunuzu e-posta ile staj asistanlarına iletiniz.");
    await expect(gate.locator("a")).toHaveAttribute("href", "/staj/iletisim/");
    await expect(page.locator('[data-flag="reimbursement"] input[type=checkbox]')).toHaveAttribute("aria-describedby", /suf-refund-gate/);
    expect(await axe(page)).toEqual([]);
    await flow.situation(page, "reimbursement", false);
    await expect(page.locator("#suf-refund-gate")).toHaveCount(0);
    await flow.situation(page, "reimbursement");
    await expect(gate).toBeVisible();
    await flow.next(page); await flow.refund(page); await flow.next(page);
    await attachAll(page);
    await flow.next(page);
    await expect(step(page, "kontrol")).toBeVisible();
    const submit = page.locator("#suf-submit");
    await expect(page.locator("#suf-refund-gate")).toBeVisible();
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAttribute("aria-describedby", "suf-refund-gate");
    await submit.dispatchEvent("click");
    await page.waitForTimeout(300);
    expect(net.posts).toHaveLength(0);
    // One event, under the contract check's stage, with its own code; "unavailable" stays for a build without a portal.
    expect((await events(page)).filter(([n]) => n === "submit_error")).toEqual([["submit_error", { stage: "gate", code: "refund_unavailable" }]]);
  });

  test("durum seçilmezse aynı portalla hiçbir uyarı yok, Gönder açık ve gönderir", async ({ page }) => {
    await umamiStub(page);
    const net = await open(page, "teslim/", OLD_PORTAL); await flow.ready(page);
    await flow.toReview(page);
    await expect(page.locator("#suf-refund-gate")).toHaveCount(0);
    await expect(page.locator("#suf-submit")).toBeEnabled();
    await expect(page.locator("#suf-submit")).not.toHaveAttribute("aria-describedby", /.*/);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    expect(net.posts).toHaveLength(1);
    expect((await events(page)).filter(([n]) => n === "submit_error")).toEqual([]);
  });
});

test.describe("devlet katkısı: geri ödeme kaydı doğrulanamazsa", () => {
  for (const lang of ["tr", "en"] as const) test(`makbuzda staj asistanlarına yazma notu (ekranda), refund_unsaved olayı, tek A4 sayfa (${lang})`, async ({ page }) => {
    await umamiStub(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const at = DEADLINE - 2 * HOUR;
    await open(page, `${prefix(lang)}teslim/`, { at, reply: okReply(at) }); await flow.ready(page);
    await flow.toReview(page, { flags: ["saturday", "reimbursement"], files: { ...KATKI, cumartesi: pdf("cumartesi.pdf", 20) } });
    await flow.submit(page);
    const done = page.locator("#suf-done");
    await expect(done).toBeVisible();
    const note = done.locator("#suf-done-refund-unsaved");
    await expect(note).toContainText(lang === "en" ? "it could not be confirmed that your government contribution details were saved" : "devlet katkısı bilgilerinizin kaydedildiği doğrulanamadı");
    await expect(note.locator("a")).toHaveAttribute("href", `/staj/${prefix(lang)}iletisim/`);
    await expect(note.locator("a")).toHaveText(lang === "en" ? "internship assistants" : "staj asistanlarına");
    await expect(done.locator("#suf-ref")).toHaveText(REF);                 // the number the note asks them to quote
    const ev = await events(page);
    expect(ev.map((e) => e[0])).toEqual(["submit_start", "submit_attempt", "submit_success", "submit_error"]);
    expect(ev.at(-1)).toEqual(["submit_error", { stage: "server", code: "refund_unsaved" }]);
    for (const scheme of ["light", "dark"] as const) { await page.emulateMedia({ colorScheme: scheme }); expect(await axe(page), scheme).toEqual([]); }
    // On screen only, like the other screen-only notes: the printed receipt stays the one-page proof of submission.
    // On paper a one-line status takes its place, on the Devlet Katkısı heading's line: the details were not confirmed.
    const printLine = done.locator("#suf-done-refund-unsaved-print");
    await expect(printLine).toBeHidden();
    await page.emulateMedia({ media: "print", colorScheme: "light" });
    await expect(note).toBeHidden();
    await expect(printLine).toBeVisible();
    await expect(printLine).toHaveText(lang === "en" ? "Not confirmed as saved; contact the internship assistants." : "Kaydedildiği doğrulanamadı; staj asistanlarına başvurunuz.");
    const head = (await done.locator("#suf-done-katki").boundingBox())!, line = (await printLine.boundingBox())!;
    expect(line.x, "beside the heading").toBeGreaterThanOrEqual(head.x + head.width);
    expect(line.y < head.y + head.height && line.y + line.height > head.y, "on the heading's line").toBe(true);
    const pdfBytes = (await page.pdf({ format: "A4", printBackground: true })).toString("latin1");
    expect(pdfBytes.match(/\/Type\s*\/Page(?!s)/g)?.length).toBe(1);
  });

  test("refundSaved gelince ya da durum seçilmeyince not ve olay yok", async ({ page }) => {
    await umamiStub(page);
    const at = DEADLINE - 2 * HOUR;
    await open(page, "teslim/", { at, reply: okReply(at, { refundSaved: true }) }); await flow.ready(page);
    await flow.toReview(page, { flags: ["reimbursement"], files: KATKI });
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    await expect(page.locator("#suf-done-refund-unsaved")).toHaveCount(0);
    await expect(page.locator("#suf-done-refund-unsaved-print")).toHaveCount(0);
    expect((await events(page)).map((e) => e[0])).toEqual(["submit_start", "submit_attempt", "submit_success"]);
    // Without the situation the reply never carries refundSaved, and nothing is missing.
    await open(page, "teslim/", { at, reply: okReply(at) }); await flow.ready(page);
    await flow.toReview(page);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    await expect(page.locator("#suf-done-refund-unsaved")).toHaveCount(0);
    await expect(page.locator("#suf-done-refund-unsaved-print")).toHaveCount(0);
    expect((await events(page)).filter(([n]) => n === "submit_error")).toEqual([]);
  });
});

test.describe("devlet katkısı: Kontrol beyanı girilen bilgileri de kapsar", () => {
  const PLAIN = {
    tr: "Yüklediğim belgelerin bana ait, eksiksiz ve doğru olduğunu; eksik veya hatalı belgelerin değerlendirme sürecini geciktirebileceğini kabul ederim.",
    en: "I confirm that the documents I have uploaded are my own, complete and accurate, and I acknowledge that missing or incorrect documents may delay the evaluation.",
  };
  const REFUND = {
    tr: "Yüklediğim belgelerin bana ait olduğunu, belgelerin ve girdiğim bilgilerin eksiksiz ve doğru olduğunu; eksik veya hatalı belgelerin değerlendirme sürecini geciktirebileceğini kabul ederim.",
    en: "I confirm that the documents I have uploaded are my own and that they and the details I have entered are complete and accurate, and I acknowledge that missing or incorrect documents may delay the evaluation.",
  };
  for (const lang of ["tr", "en"] as const) test(`beyan: durum yoksa eskisi gibi, devlet katkısında bilgileri de anar (${lang})`, async ({ page }) => {
    await open(page, `${prefix(lang)}teslim/?preview=kontrol`);
    await expect(page.locator(".suf-declaration")).toHaveText(PLAIN[lang]);
    await open(page, `${prefix(lang)}teslim/?preview=kontrol-katki`);
    await expect(page.locator(".suf-declaration")).toHaveText(REFUND[lang]);
  });
});

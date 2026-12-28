// Port of tests/legacy/form.spec.js onto the five-screen flow. Every legacy
// assertion is kept; where a selector or wording changed on purpose the
// mapping is in tests/MIGRATION.md (old → new).
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { DEDUP_SEC } from "../../src/lib/submission/contract";
import { CONTRACT, DAY, DEADLINE, GRACE_DAYS, HOUR, PORTAL_GET, SAMPLE, events, flow, open, pdf, umamiStub } from "./helpers";

test.describe("teslim formu", () => {
  test("sunucu kontrolünden sonra açılıyor (TR ve EN)", async ({ page }) => {
    await open(page, "teslim/");
    await flow.ready(page);
    await expect(page.locator("#suf-gate")).toBeHidden();
    await flow.toReview(page);
    await expect(page.locator("#suf-submit")).toHaveText("Onaylıyorum ve gönder");
    await expect(page.locator("#suf-submit")).toBeEnabled();

    await page.goto("en/teslim/");
    await flow.ready(page);
    await flow.toReview(page);
    await expect(page.locator("#suf-submit")).toHaveText("Confirm and submit");
  });

  test("sözleşme uyuşmazsa gönderim kilitli kalır", async ({ page }) => {
    const net = await open(page, "teslim/", { contract: { ok: true, open: true, contract: { ...CONTRACT, campaignId: "baska-donem" } } });
    await expect(page.locator("#suf-gate")).toBeVisible();
    await expect(page.locator("#suf-retry")).toBeVisible();
    await flow.toReview(page);
    await expect(page.locator("#suf-submit")).toBeDisabled();
    expect(net.posts).toHaveLength(0);
  });

  test("boş gönderimde her sorun yerinde işaretlenir, odak hata özetine gider", async ({ page }) => {
    const net = await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page);
    await flow.next(page);
    await expect(page.locator(".suf-field input[aria-invalid=true]")).toHaveCount(3);
    await expect(page.locator(".suf-summary")).toContainText("3 alanı düzeltin");
    await expect(page.locator(".suf-summary")).toBeFocused();
    await expect(page.locator("#suf-name")).toHaveAttribute("aria-invalid", "true");
    // The summary links to the field (GOV.UK pattern).
    await page.locator(".suf-summary a").first().click();
    await expect(page.locator("#suf-name")).toBeFocused();
    await expect(page.locator("#suf-hint")).toBeHidden();

    await flow.identity(page); await flow.next(page);
    await flow.next(page);                                         // Belgeler, nothing chosen
    await expect(page.locator('[data-slot][data-state="error"]')).toHaveCount(3);
    await expect(page.locator(".suf-summary li")).toHaveCount(3);
    expect(net.posts).toHaveLength(0);
  });

  test("yanlış e-posta alan adı ve öğrenci no biçimi reddedilir", async ({ page }) => {
    const net = await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page);
    await flow.identity(page, { email: SAMPLE.emailOther, sid: "1099402001" });
    await flow.next(page);
    await expect(page.locator("#suf-email")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#suf-sid")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator(".suf-field").filter({ has: page.locator("#suf-email") })).toContainText("@std.bogazici.edu.tr");
    await expect(page.locator(".suf-field").filter({ has: page.locator("#suf-sid") })).toContainText("20 ile başlayan 10 hane");
    await expect(page.locator(".suf-summary")).toBeFocused();
    expect(net.posts).toHaveLength(0);
  });

  // A mouse press on Devam while the focus is still in the last field: leaving that field shows its message (or the pay
  // notice) above the button. If that happened between press and release, the button would move from under the pointer
  // and the click would be lost. The press is placed so that such a shift always loses it: reduced motion (no step
  // animation, no smooth scroll), the button at the bottom edge of the window, where the browser does not offset the shift
  // by scrolling, and the press near the button's top edge.
  const pressNext = async (page: import("@playwright/test").Page) => {
    const next = page.locator("#suf-next");
    await next.evaluate((el) => el.scrollIntoView({ block: "end" }));
    const box = (await next.boundingBox())!;
    await next.click({ position: { x: box.width / 2, y: 4 } });
  };
  test("Devam'a fareyle basış, alandan çıkınca görünen hata metnine rağmen sayılır (Kimlik)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const net = await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page);
    await flow.identity(page, { email: SAMPLE.emailOther });                 // the e-mail field keeps the focus
    await pressNext(page);
    await expect(page.locator(".suf-summary")).toBeFocused();
    await expect(page.locator(".suf-summary li")).toHaveCount(1);
    await expect(page.locator("#suf-email")).toHaveAttribute("aria-invalid", "true");
    expect(net.posts).toHaveLength(0);
  });
  test("Devam'a fareyle basış, ücret notu görünse de Belgeler'e geçer (Devlet Katkısı)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page); await flow.identity(page);
    await flow.situation(page, "reimbursement");
    await flow.next(page);
    await flow.refund(page, { pay: "250" });                                // valid, but unusual: the pay field keeps the focus
    await pressNext(page);
    await expect(page.locator('.suf[data-step="belgeler"]')).toBeVisible();
    await expect(page.locator(".suf-summary")).toHaveCount(0);
  });

  test("dosya kuralları: PDF olmayan, 1 MB üstü EK-1, 10 MB üstü rapor, imzasız PDF", async ({ page }) => {
    await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page); await flow.identity(page);
    await flow.situation(page, "reimbursement");
    await flow.next(page);
    await flow.refund(page); await flow.next(page);              // the Devlet Katkısı step comes first
    const rapor = page.locator('[data-slot="rapor"]');
    await flow.attach(page, "rapor", { name: "rapor.docx", mimeType: "application/msword", buffer: Buffer.from("x") });
    await expect(rapor).toHaveAttribute("data-state", "error");
    await expect(rapor).toContainText("geçerli bir PDF dosyası değil");

    await flow.attach(page, "rapor", pdf("buyuk.pdf", 10.5 * 1024));
    await expect(rapor).toContainText("10 MB");

    // New: a renamed non-PDF is caught before upload (same check as Code.gs).
    await flow.attach(page, "rapor", { name: "rapor.pdf", mimeType: "application/pdf", buffer: Buffer.from("PK\u0003\u0004 not a pdf") });
    await expect(rapor).toContainText("geçerli bir PDF dosyası değil");

    await expect(page.locator('[data-slot="ek1"]')).toBeVisible();
    await flow.attach(page, "ek1", pdf("ek1.pdf", 1.2 * 1024));
    await expect(page.locator('[data-slot="ek1"]')).toHaveAttribute("data-state", "error");
    await expect(page.locator('[data-slot="ek1"]')).toContainText("1 MB");

    await flow.attach(page, "ek1", pdf("ek1.pdf", 900));
    await expect(page.locator('[data-slot="ek1"]')).toHaveAttribute("data-state", "added");
  });

  test("seçilen duruma ait belge zorunlu olur", async ({ page }) => {
    const net = await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page); await flow.identity(page);
    await flow.situation(page, "saturday");
    await flow.next(page);
    for (const k of ["rapor", "sicil", "anketi"]) await flow.attach(page, k, pdf(`${k}.pdf`, 20));
    await flow.next(page);
    await expect(page.locator('[data-slot="cumartesi"]')).toHaveAttribute("data-state", "error");
    expect(net.posts).toHaveLength(0);
  });

  test("sürükle-bırak dosyayı aynı kurallarla seçer", async ({ page }) => {
    await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page); await flow.identity(page); await flow.next(page);
    const file = pdf("surukle.pdf", 30);
    const dt = await page.evaluateHandle(({ b64, name }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const d = new DataTransfer();
      d.items.add(new File([bytes], name, { type: "application/pdf" }));
      return d;
    }, { b64: file.buffer.toString("base64"), name: file.name });
    // A real OS drag exposes a FileSystemEntry per item; a scripted DataTransfer
    // does not, and React Aria skips entry-less items. Give it the entry a drag would.
    await page.evaluate(() => { (DataTransferItem.prototype as any).webkitGetAsEntry = () => ({ isFile: true, isDirectory: false }); });
    const zone = '[data-slot="anketi"]';
    for (const type of ["dragenter", "dragover", "drop"]) await page.dispatchEvent(zone, type, { dataTransfer: dt });
    await expect(page.locator(zone)).toHaveAttribute("data-state", "added");
    await expect(page.locator(zone)).toContainText("surukle.pdf");
  });

  test("dosya seçilince ilk sayfa önizlemesi ve sayfa sayısı görünür", async ({ page }) => {
    await open(page, "teslim/");
    await flow.ready(page);
    await flow.start(page); await flow.identity(page); await flow.next(page);
    const real = { name: "gercek.pdf", mimeType: "application/pdf", buffer: readFileSync("public/belgeler/Trainee-Evaluation-Form.pdf") };
    await flow.attach(page, "sicil", real);
    await expect(page.locator('[data-slot="sicil"] img')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-slot="sicil"]')).toContainText(/\d+ sayfa/);
  });
});

test.describe("son teslim saati", () => {
  test("geri sayım: gün+saat, sonra saat+dakika, sonra dakika", async ({ page }) => {
    await open(page, "teslim/", { at: DEADLINE - 3 * DAY });
    await expect(page.locator("#suf-countdown")).toHaveText("3 gün 0 sa kaldı");
    await page.clock.setSystemTime(new Date(DEADLINE - 2 * HOUR));
    await page.clock.runFor(31_000);
    await expect(page.locator("#suf-countdown")).toHaveText(/^1 sa 59 dk kaldı$|^2 sa 0 dk kaldı$/);
    await page.clock.setSystemTime(new Date(DEADLINE - 45 * 60e3));
    await page.clock.runFor(31_000);
    await expect(page.locator("#suf-countdown")).toContainText("dakika kaldı");
  });

  test("sayfa açıkken son teslim geçerse geç teslim onayı zorunlu olur", async ({ page }) => {
    const net = await open(page, "teslim/", { at: DEADLINE - 60e3 });
    await flow.ready(page);
    await flow.toReview(page);
    await expect(page.locator("#suf-late")).toBeHidden();
    await page.clock.runFor(3 * 60e3);
    await expect(page.locator("#suf-late")).toBeVisible();
    await expect(page.locator("#suf-late-head")).toHaveText("1 gün geç teslim");

    await flow.submit(page);
    await expect(page.locator(".suf-summary")).toContainText("geç teslim beyanını");
    expect(net.posts).toHaveLength(0);

    await page.locator("#suf-ack").check({ force: true });
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    expect(net.posts).toHaveLength(1);
  });

  test("son teslim, 30 sn'lik yenilemeden önce geçse bile Gönder anında yakalanır", async ({ page }) => {
    const net = await open(page, "teslim/", { at: DEADLINE - 10e3 });
    await flow.ready(page);
    await flow.toReview(page);
    // Past the deadline WITHOUT firing timers: only the submit handler's own re-check can notice.
    await page.clock.setSystemTime(new Date(DEADLINE + 5e3));
    await flow.submit(page);
    await expect(page.locator("#suf-late")).toBeVisible();
    await expect(page.locator(".suf-summary")).toContainText("geç teslim beyanını");
    expect(net.posts).toHaveLength(0);
  });

  test("geç teslim süresi bitince form kapanır", async ({ page }) => {
    await open(page, "teslim/", { at: DEADLINE + GRACE_DAYS * DAY + HOUR });
    await expect(page.locator("#suf-closed")).toBeVisible();
    await expect(page.locator("#suf-start")).toHaveCount(0);
  });
});

test.describe("gönderim ve makbuz", () => {
  test("başarılı gönderim: veri, makbuz, odak ve indirilen dosyalar", async ({ page }) => {
    const at = DEADLINE - 2 * HOUR;
    const net = await open(page, "teslim/", { at,
      reply: () => ({ ok: true, submissionId: "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f", submittedAt: new Date(at).toISOString(), lateDays: 0 }) });
    await flow.ready(page);
    const files = await flow.toReview(page, { flags: ["saturday"], files: { cumartesi: pdf("cumartesi.pdf", 15) } });
    await expect(page.locator(".suf-summaryline")).toContainText("4 dosya");
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();

    const sent = net.posts[0];
    expect(sent.name).toBe(SAMPLE.name);
    expect(sent.studentId).toBe(SAMPLE.sid);
    expect(sent.campaignId).toBe(CONTRACT.campaignId);
    expect(sent.contractVersion).toBe(CONTRACT.contractVersion);
    expect(sent.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.flags).toEqual({ saturday: true, reimbursement: false });
    expect(Object.keys(sent.files).sort()).toEqual(["anketi", "cumartesi", "rapor", "sicil"]);

    await expect(page.locator(".suf-done__title")).toBeFocused();
    // On time: the receipt shows when it was received and no status label (only a late submission is marked).
    await expect(page.locator(".suf-done__when")).not.toContainText("Zamanında");
    await expect(page.locator(".suf-done__when .chip")).toHaveCount(0);
    await expect(page.locator("#suf-ref")).toHaveText("3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f");
    await expect(page.locator("#suf-submit")).toHaveCount(0);

    const links = page.locator("#suf-done a.suf-done__dl");
    await expect(links).toHaveCount(4);
    const order = ["rapor", "sicil", "anketi", "cumartesi"];
    for (let i = 0; i < order.length; i++) {
      const [dl] = await Promise.all([page.waitForEvent("download"), links.nth(i).click()]);
      expect(dl.suggestedFilename()).toBe(files[order[i]].name);
      expect(readFileSync(await dl.path()).equals(files[order[i]].buffer)).toBe(true);
    }
  });

  // REVIEW-03 Note 2 (D-134): a confirmation head, no stamp; the printed receipt is a one-page proof of submission.
  for (const late of [0, 1]) test(`makbuz başı ve yazdırma (${late ? "1 gün gecikmeli" : "zamanında"})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, `teslim/?preview=done${late ? "&late=1" : ""}`, { at: DEADLINE - 2 * DAY - 18 * HOUR });
    const head = page.locator(".suf-receipt__head");
    await expect(head.getByRole("heading", { level: 2 })).toHaveText("Belgeleriniz Alındı");
    await expect(page.locator("#suf-done-line")).toHaveText(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} TSİ · [0-9a-f-]{36}$/);
    await expect(page.locator(".suf-stamp")).toHaveCount(0);
    await expect(page.locator("#suf-done")).not.toContainText(/ALINDI|RECEIVED/);
    const rot = await head.evaluate((el) => [el, ...el.querySelectorAll("*")].map((e) => getComputedStyle(e).transform).filter((t) => t !== "none"));
    expect(rot).toEqual([]);
    // Success colour only on the check icon: the head has no coloured background.
    expect(await head.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    // Print button beside the title on desktop.
    const [t, b] = await Promise.all([page.locator(".suf-receipt__title").boundingBox(), page.locator(".suf-receipt__save").boundingBox()]);
    expect(b!.x).toBeGreaterThan(t!.x + t!.width - 1);
    // Printed: the facts a proof of submission needs, on one page.
    await page.emulateMedia({ media: "print" });
    const receipt = page.locator("#suf-done");
    for (const want of [SAMPLE.name, SAMPLE.sid, CONTRACT.term, "Alındı", "Referans numarası", "Staj Raporu", "İmzalı ve Kaşeli Staj Sicil Formu", "Öğrenci Staj Anketi", ...(late ? ["1 gün geç"] : [])])
      await expect(receipt).toContainText(want);
    // Only a late submission is marked; an on-time receipt has no status label.
    if (!late) { await expect(receipt).not.toContainText("Zamanında"); await expect(receipt.locator(".suf-done__when .chip")).toHaveCount(0); }
    await expect(page.locator(".suf-receipt__save")).toBeHidden();
    // REVIEW-04 Note 2 (D-140): nothing that makes no sense on paper; where to write instead.
    await expect(page.locator("#suf-done a.suf-done__dl").first()).toBeHidden();
    await expect(page.locator("#suf-done").getByText("Gönderdiğiniz dosyaları indirerek")).toBeHidden();
    for (const sel of [".hdr", ".ftr", ".strip", ".duyuru"]) await expect(page.locator(sel).first()).toBeHidden();
    expect(await page.locator("#suf-done .suf-next a").first().evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("none");
    await expect(page.locator(".teslim__printfoot")).toBeVisible();
    await expect(page.locator(".teslim__printfoot")).toContainText("ie.boun.internships@gmail.com");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(255, 255, 255)");
    const pdfBytes = (await page.pdf({ format: "A4", printBackground: true })).toString("latin1");
    expect(pdfBytes.match(/\/Type\s*\/Page(?!s)/g)?.length).toBe(1);
  });
  test("yazdırma satırı ekranda görünmez", async ({ page }) => {
    await open(page, "teslim/?preview=done");
    await expect(page.locator("#suf-done")).toBeVisible();
    await expect(page.locator(".teslim__printfoot")).toBeHidden();
  });
  test("makbuz başı telefonda: yazdır düğmesi başlığın altında", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await open(page, "teslim/?preview=done");
    const [t, b] = await Promise.all([page.locator(".suf-receipt__title").boundingBox(), page.locator(".suf-receipt__save").boundingBox()]);
    expect(b!.y).toBeGreaterThanOrEqual(t!.y + t!.height - 1);
  });

  test("makbuz kapanış verir: başlık ve yardım çekilir, şerit 'Teslim edildi' der", async ({ page }) => {
    await open(page, "teslim/");
    await flow.ready(page); await flow.toReview(page);
    await expect(page.locator(".hdr__cta")).toHaveCount(0);          // no second "Belgeleri gönder" inside the flow
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    await expect(page.locator(".teslim__head")).toBeHidden();
    await expect(page.locator(".teslim__help")).toBeHidden();
    await expect(page.locator("[data-deadline-strip] [data-status]")).toHaveText(`Teslim edildi · ${CONTRACT.term}`);
    await expect(page.locator(".strip__chip")).toBeHidden();
    await expect(page.locator("[data-deadline-strip]")).toHaveAttribute("data-phase", "submitted");
  });

  test("gönderirken çift tıklama ikinci istek göndermez; çıkış uyarısı yalnız gönderirken", async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const net = await open(page, "teslim/", {});
    await page.route("https://script.google.com/**", async (route) => {
      if (route.request().method() === "POST") await gate;
      return route.fallback();
    });
    await flow.ready(page); await flow.toReview(page);
    await flow.submit(page);
    await expect(page.locator("#suf-submit")).toBeDisabled();
    await expect(page.locator(".suf-progress")).toContainText(/Gönderiliyor · \d:\d{2}/);
    await expect(page.getByRole("button", { name: /Değiştir — Ad Soyad/ })).toBeDisabled();
    release();
    await expect(page.locator("#suf-done")).toBeVisible();
    expect(net.posts).toHaveLength(1);
  });

  test("geç gönderimde makbuz gecikmeyi sunucudan gösterir (EN)", async ({ page }) => {
    const at = DEADLINE + 2 * HOUR;
    await open(page, "en/teslim/", { at, reply: () => ({ ok: true, submissionId: "x", submittedAt: new Date(at).toISOString(), lateDays: 1 }) });
    await flow.ready(page);
    await flow.toReview(page, { ack: true });
    await flow.submit(page);
    await expect(page.locator(".suf-done__when")).toContainText("1 day late");
  });

  test("eski yanıt (zaman bilgisi yok) hatasız işlenir, satır gizlenir", async ({ page }) => {
    await open(page, "teslim/", { reply: () => ({ ok: true, submissionId: "x" }) });
    await flow.ready(page); await flow.toReview(page);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    await expect(page.locator(".suf-done__when")).toHaveCount(0);
  });

  test("İngilizce sayfada sunucu hatası sitenin metniyle gösterilir, bilgiler korunur", async ({ page }) => {
    await open(page, "en/teslim/", { reply: () => ({ ok: false, error: "Geçersiz e-posta." }) });
    await flow.ready(page); await flow.toReview(page);
    await flow.submit(page);
    await expect(page.locator("#suf-msg")).toContainText("The email address is not valid. Check it in the Student Information step.");
    await expect(page.locator("#suf-msg")).not.toContainText("Geçersiz");
    await expect(page.locator(".suf-review")).toContainText(SAMPLE.name);
    await expect(page.locator("#suf-submit")).toBeEnabled();
    await expect(page.locator("#suf-submit")).toHaveText("Try again");
  });

  test("Umami: sunucu reddi submit_error'a kodla düşer, mesaj gönderilmez", async ({ page }) => {
    await umamiStub(page);
    await open(page, "teslim/", { reply: () => ({ ok: false, error: "rapor.pdf geçerli bir PDF değil." }) });
    await flow.ready(page); await flow.toReview(page);
    await flow.submit(page);
    // REVIEW-04 Note 1 (D-137): the site's text, with the site's document name and the server's file name.
    await expect(page.locator("#suf-msg")).toContainText("Staj Raporu (rapor.pdf) geçerli bir PDF dosyası değil. Dosyayı PDF olarak kaydedip Belgeler adımında yeniden seçiniz.");
    await expect(page.locator("#suf-msg")).not.toContainText("Gönderim başarısız oldu");
    const ev = await events(page);
    expect(ev.map((e) => e[0])).toEqual(["submit_start", "submit_attempt", "submit_error"]);
    expect(ev[2][1]).toEqual({ stage: "server", code: "not_pdf", doc: "rapor" });
  });
});

// REVIEW-04 Note 1 (D-137, D-138): duplicate-submission guard — the wait, the countdown, then the cached receipt.
test.describe("çift gönderim koruması (rate_limited)", () => {
  for (const lang of ["tr", "en"] as const) test(`mesaj ve ${DEDUP_SEC} saniyelik geri sayım (${lang})`, async ({ page }) => {
    let n = 0;
    await open(page, `${lang === "en" ? "en/" : ""}teslim/`, { reply: () => (n++ === 0 ? { ok: false, error: "Az önce bir gönderim aldık; birkaç saniye sonra tekrar deneyin." }
      : { ok: true, submissionId: "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f", submittedAt: new Date(DEADLINE - 3 * DAY).toISOString(), lateDays: 0 }) });
    await flow.ready(page); await flow.toReview(page);
    await page.clock.pauseAt(new Date(DEADLINE - 3 * DAY + 60_000));
    await flow.submit(page);
    const msg = page.locator("#suf-msg"), btn = page.locator("#suf-submit");
    await expect(msg).toContainText(lang === "tr" ? `en az ${DEDUP_SEC} saniye geçmeden` : `at least ${DEDUP_SEC} seconds have passed`);
    await expect(msg).toContainText(lang === "tr" ? "başka bir sekmeden veya cihazdan" : "another tab or device");
    await expect(msg.getByRole("link")).toHaveAttribute("href", lang === "tr" ? "/staj/iletisim/" : "/staj/en/iletisim/");
    const retry = lang === "tr" ? "Tekrar dene" : "Try again";
    await expect(btn).toHaveText(`${retry} (${DEDUP_SEC})`);
    await expect(btn).toBeDisabled();
    await page.clock.runFor(1000);
    await expect(btn).toHaveText(`${retry} (${DEDUP_SEC - 1})`);
    await page.clock.runFor(DEDUP_SEC * 1000);
    await expect(btn).toHaveText(retry);
    await expect(btn).toBeEnabled();
    await page.clock.resume();
    await flow.submit(page);
    await expect(page.locator("#suf-ref")).toHaveText("3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f");
  });
});

test.describe("Hazırlık: bu formun kullanılmadığı durumlar (REVIEW-01 Not 3)", () => {
  test("soru yok: durumlar ve yapılacaklar doğrudan bir not olarak görünür; Başla her zaman birincil", async ({ page }) => {
    await open(page, "teslim/");
    await flow.ready(page);
    await expect(page.locator("[data-fit], .suf-fit, .suf-route")).toHaveCount(0);
    const note = page.locator(".suf-exceptions");
    await expect(note).toContainText("Aşağıdaki durumlarda bu form kullanılmamalıdır");
    await expect(note.locator("li")).toHaveCount(2);
    await expect(note).toContainText("3 hafta");
    await expect(page.locator("#suf-start")).toHaveText("Başla");
    await expect(page.locator("#suf-start")).toHaveClass(/btn--primary/);
  });
  test("telefonda da belge listesi açık; aç/kapa düğmesi yok", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "teslim/");
    await expect(page.locator("#suf-docs-body")).toBeVisible();
    await expect(page.locator(".suf-docs__toggle")).toHaveCount(0);
  });
});

test("UPDATE-03 §4.5: Teslim hydration öncesi devre dışı görünür ve tıklanamaz; hydration sonrası çalışır", async ({ browser, page }) => {
  // No island script: the server HTML alone must not look or act usable.
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const bare = await ctx.newPage();
  await open(bare, "teslim/");
  const pre = bare.locator(".suf");
  await expect(pre).toHaveAttribute("inert", "");
  await expect(pre).not.toHaveAttribute("data-hydrated", /.*/);
  expect(Number(await pre.locator(".btn--primary").first().evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(0.6);
  await ctx.close();
  // With the island: inert is lifted and the controls are drawn normally.
  await open(page, "teslim/");
  await flow.ready(page);
  const root = page.locator(".suf");
  await expect(root).toHaveAttribute("data-hydrated", "");
  await expect(root).not.toHaveAttribute("inert", /.*/);
  expect(Number(await root.locator(".btn--primary").first().evaluate((el) => getComputedStyle(el).opacity))).toBe(1);
});

// Devlet katkısı (3308): a 4th step, only when the company claims the government contribution.
test.describe("devlet katkısı adımı", () => {
  const R = SAMPLE.refund;
  const KATKI = { dekont: pdf("dekont.pdf", 30), ek1: pdf("ek1.pdf", 30) };
  /** SAMPLE.refund as the payload carries it (normalizeRefund). */
  const NORMALIZED = { tc: R.tc, start: "2026-12-14", end: "2027-01-15", workdays: 24, company: R.company, vkn: R.vkn, sgk: R.sgk,
    iban: "TR" + R.iban, staff: 42, payKurus: 2500050 };
  const maskedIban = `TR${R.iban.slice(0, 2)} •••• •••• •••• •••• ${R.iban.slice(-6, -2)} ${R.iban.slice(-2)}`;
  const step = (page: import("@playwright/test").Page, s: string) => page.locator(`.suf[data-step="${s}"]`);

  test("yalnız geri ödeme seçiliyken görünür: Adım 2 / 4; seçilmezse 3 adım (yan panel de)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "teslim/"); await flow.ready(page);
    await flow.start(page); await flow.identity(page);
    const side = page.locator("[data-ts-steps] li:not([hidden])");
    await expect(side).toHaveText(["1Öğrenci Bilgileri", "2Belgeler", "3Kontrol"]);
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 1 / 3");
    await flow.situation(page, "reimbursement");
    await expect(side).toHaveText(["1Öğrenci Bilgileri", "2Devlet Katkısı", "3Belgeler", "4Kontrol"]);
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 1 / 4");
    await expect(page.locator('[data-flag="reimbursement"]')).toContainText("Sonraki adımda devlet katkısı bilgileri istenecektir");
    await flow.next(page);
    await expect(page.locator("#suf-h-katki")).toHaveText("Devlet Katkısı Bilgileri");
    await expect(page.locator("#suf-h-katki")).toBeFocused();
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 2 / 4");
    await expect(page.locator(".suf-steps li")).toHaveCount(4);
    await expect(page.locator('.suf-steps li[aria-current="step"]')).toHaveText("Devlet Katkısı");
    await expect(page.locator('[data-ts-steps] li[aria-current="step"]')).toHaveText("2Devlet Katkısı");
    await expect(page.locator("#suf-back")).toHaveAttribute("aria-label", "Geri: Öğrenci Bilgileri");
    await expect(page.locator(".suf-privacy")).toContainText("3308 sayılı Kanun kapsamındaki devlet katkısı başvurusunun hazırlanması amacıyla");
    await flow.refund(page); await flow.next(page);
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 3 / 4");
    await expect(page.locator("#suf-back")).toHaveAttribute("aria-label", "Geri: Devlet Katkısı");
    // Back to Kimlik, untick: three steps again, Belgeler is step 2.
    await flow.back(page); await flow.back(page);
    await expect(step(page, "kimlik")).toBeVisible();
    await flow.situation(page, "reimbursement", false);
    await flow.next(page);
    await expect(step(page, "belgeler")).toBeVisible();
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 2 / 3");
    await expect(side).toHaveText(["1Öğrenci Bilgileri", "2Belgeler", "3Kontrol"]);
    await expect(page.locator("#suf-back")).toHaveAttribute("aria-label", "Geri: Öğrenci Bilgileri");
  });

  test("Devam: boş alanlar özetlenir ve işaretlenir; yanlış değer satır içinde, düzeltilince temizlenir; tarih sırası", async ({ page }) => {
    const net = await open(page, "teslim/"); await flow.ready(page);
    await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
    await flow.next(page);                                                    // nothing filled in
    await expect(page.locator(".suf-summary")).toBeFocused();
    await expect(page.locator(".suf-summary li")).toHaveCount(10);
    await expect(page.locator(".suf-summary")).toContainText("10 alanı düzeltiniz");
    await expect(page.locator(".suf-summary")).toContainText("T.C. Kimlik numaranızı giriniz.");
    for (const id of ["#suf-tc", "#suf-start", "#suf-end", "#suf-days", "#suf-company", "#suf-vkn", "#suf-sgk", "#suf-iban", "#suf-staff", "#suf-pay"])
      await expect(page.locator(id)).toHaveAttribute("aria-invalid", "true");
    await page.locator(".suf-summary a").first().click();
    await expect(page.locator("#suf-tc")).toBeFocused();
    // A wrong check digit: the "not valid" text; the right number clears it while it is typed.
    await page.fill("#suf-tc", R.tc.slice(0, 10) + String((Number(R.tc[10]) + 1) % 10));
    await page.locator("#suf-tc").blur();
    await expect(page.locator(".suf-field").filter({ has: page.locator("#suf-tc") })).toContainText("11 haneden oluşmalı");
    await page.fill("#suf-tc", R.tc);
    await expect(page.locator("#suf-tc")).not.toHaveAttribute("aria-invalid", "true");
    // End before start: reported on the end date only.
    await flow.refund(page, { endD: "13", endM: "12", endY: "2026" });
    await flow.next(page);
    await expect(page.locator(".suf-summary li")).toHaveCount(1);
    await expect(page.locator(".suf-summary")).toContainText("Bitiş tarihi başlangıç tarihinden önce olamaz");
    await expect(page.locator(".suf-summary")).not.toContainText("180 gün");
    await page.locator(".suf-summary a").click();
    await expect(page.locator("#suf-end")).toBeFocused();
    // More than 180 days apart (dates in order): the message names that limit, not the order.
    await flow.refund(page, { endD: "13", endM: "06", endY: "2027" });
    await flow.next(page);
    await expect(page.locator(".suf-summary li")).toHaveCount(1);
    await expect(page.locator(".suf-summary li")).toHaveText("Başlangıç ve bitiş tarihleri arasında en fazla 180 gün olabilir.");
    await flow.refund(page);
    await flow.next(page);
    await expect(step(page, "belgeler")).toBeVisible();
    expect(net.posts).toHaveLength(0);
  });

  test("yapıştırılan değerler temizlenir; Kontrol tam değerleri gösterir; payload'da refund en sonda; makbuzda maskeli", async ({ page }) => {
    await umamiStub(page);
    const at = DEADLINE - 2 * HOUR;
    const net = await open(page, "teslim/", { at,
      reply: () => ({ ok: true, submissionId: "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f", submittedAt: new Date(at).toISOString(), lateDays: 0, refundSaved: true }) });
    await flow.ready(page);
    const ykn = SAMPLE.refundYkn;                                              // a sole proprietor: an 11-digit VKN
    await flow.toReview(page, { flags: ["reimbursement"], files: KATKI, refund: {
      tc: R.tc.replace(/(\d{3})(?=\d)/g, "$1 "), startD: " 14", company: "  Örnek   Lojistik A.Ş. ", vkn: ykn.replace(/(\d{3})(?=\d)/g, "$1-"),
      sgk: R.sgk.replace(/(\d{4})(?=\d)/g, "$1."), iban: ("TR" + R.iban).replace(/(.{4})(?=.)/g, "$1 "), staff: "4 2", pay: "25000.50" } });
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 4 / 4");
    await expect(page.locator("#suf-review-katki")).toHaveText("Devlet Katkısı Bilgileri");
    const list = page.locator(".suf-katki-list");
    for (const want of [R.tc, "14 Aralık 2026", "15 Ocak 2027", "Örnek Lojistik A.Ş.", ykn, R.sgk, ("TR" + R.iban).replace(/(.{4})(?=.)/g, "$1 "), "25.000,50 TL"])
      await expect(list).toContainText(want);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    const sent = net.posts[0];
    expect(Object.keys(sent).at(-1)).toBe("refund");
    expect(sent.flags).toEqual({ saturday: false, reimbursement: true });
    expect(sent.refund).toEqual({ ...NORMALIZED, vkn: ykn });
    expect(Object.keys(sent.files).sort()).toEqual(["anketi", "dekont", "ek1", "rapor", "sicil"]);
    // Receipt: T.C. Kimlik No, an 11-digit VKN and the IBAN are masked in the DOM itself.
    const done = page.locator("#suf-done");
    await expect(done.locator("#suf-done-tc")).toHaveText("•••••••" + R.tc.slice(-4));
    await expect(done.locator("#suf-done-iban")).toHaveText(maskedIban);
    await expect(done).toContainText("•••••••" + ykn.slice(-4));
    const html = (await page.content()).replace(/\s/g, "");
    for (const full of [R.tc, ykn, R.iban]) expect(html).not.toContain(full);
    expect((await events(page)).map((e) => e[0])).toEqual(["submit_start", "submit_attempt", "submit_success"]);
  });

  test("işaret kaldırılınca adım kaybolur, girilenler silinir, payload'da refund olmaz", async ({ page }) => {
    const net = await open(page, "teslim/"); await flow.ready(page);
    await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement"); await flow.next(page);
    await flow.refund(page);
    await flow.back(page);
    await flow.situation(page, "reimbursement", false);
    // The forward button does not reopen the step once the situation is unticked.
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(300);
    await expect(step(page, "kimlik")).toBeVisible();
    await flow.situation(page, "reimbursement");                              // ticked again: the step starts empty
    await flow.next(page);
    for (const sel of ["#suf-tc", "#suf-iban", "#suf-pay"]) await expect(page.locator(sel)).toHaveValue("");
    await flow.back(page);
    await flow.situation(page, "reimbursement", false);
    await flow.next(page);
    await expect(step(page, "belgeler")).toBeVisible();
    for (const k of ["rapor", "sicil", "anketi"]) await flow.attach(page, k, pdf(`${k}.pdf`, 20));
    await flow.next(page);
    await expect(page.locator(".suf-katki-list")).toHaveCount(0);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    expect(net.posts[0]).not.toHaveProperty("refund");
    expect(net.posts[0].flags).toEqual({ saturday: false, reimbursement: false });
    await expect(page.locator("#suf-done-tc")).toHaveCount(0);
  });

  test("geri/ileri adımı atlayamaz: Devlet Katkısı önce açılır; stepper, yan panel ve Geri etiketi doğru kalır", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const net = await open(page, "teslim/"); await flow.ready(page);
    await flow.toReview(page);                                               // Kimlik → Belgeler → Kontrol, no situation
    await page.evaluate(() => history.go(-2));
    await expect(step(page, "kimlik")).toBeVisible();
    await flow.situation(page, "reimbursement");
    const atKatki = async () => {
      await expect(step(page, "katki")).toBeVisible();
      await expect(page.locator(".suf-steps__count")).toHaveText("Adım 2 / 4");
      await expect(page.locator(".suf-steps li[data-done]")).toHaveText(["Öğrenci Bilgileri"]);
      await expect(page.locator('[data-ts-steps] li[aria-current="step"]')).toHaveText("2Devlet Katkısı");
      await expect(page.locator("[data-ts-steps] li[data-done]")).toHaveText(["1Öğrenci Bilgileri"]);
      await expect(page.locator("#suf-back")).toHaveAttribute("aria-label", "Geri: Öğrenci Bilgileri");
    };
    // Forward to the Belgeler entry: the step it skips opens instead (never shown as done).
    await page.evaluate(() => history.go(1));
    await atKatki();
    await flow.back(page);                                                   // one press: the screen the label names
    await expect(step(page, "kimlik")).toBeVisible();
    // Straight to the Kontrol entry: the step again; Back passes over the stale entries in between.
    await page.evaluate(() => history.go(2));
    await atKatki();
    await flow.back(page);
    await expect(step(page, "kimlik")).toBeVisible();
    // Filled in, the step is passed: Belgeler is step 3 with both before it done.
    await flow.next(page); await flow.refund(page); await flow.next(page);
    await expect(step(page, "belgeler")).toBeVisible();
    await expect(page.locator(".suf-steps__count")).toHaveText("Adım 3 / 4");
    await expect(page.locator(".suf-steps li[data-done]")).toHaveText(["Öğrenci Bilgileri", "Devlet Katkısı"]);
    await expect(page.locator("#suf-back")).toHaveAttribute("aria-label", "Geri: Devlet Katkısı");
    await flow.back(page);
    await expect(step(page, "katki")).toBeVisible();
    expect(net.posts).toHaveLength(0);
  });

  test("320 px: IBAN ve SGK numarası kutuda tam görünür (en az 16 px)", async ({ page }) => {
    for (const w of [320, 360]) {
      await page.setViewportSize({ width: w, height: 800 });
      await open(page, "teslim/?preview=katki");
      await expect(page.locator("#suf-iban")).toHaveValue(R.iban);
      for (const id of ["#suf-iban", "#suf-sgk"]) {
        const m = await page.locator(id).evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, font: parseFloat(getComputedStyle(el).fontSize) }));
        expect(m.scroll, `${id} ${w}px`).toBeLessThanOrEqual(m.client);
        expect(m.font, `${id} ${w}px`).toBeGreaterThanOrEqual(16);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px page`).toBe(true);
    }
  });

  test("portal bu bilgileri almıyorsa (eski Code.gs) geri ödemeli teslim engellenir; diğer teslimler gider", async ({ page }) => {
    const net = await open(page, "teslim/", { contract: { ...PORTAL_GET, features: undefined } }); await flow.ready(page);
    await flow.toReview(page, { flags: ["reimbursement"], files: KATKI });
    const unavailable = "Devlet katkısı bilgileri şu anda gönderilemiyor. Durumunuzu e-posta ile staj asistanlarına iletiniz.";
    // The student learns it on Kontrol before sending, from the notice (no longer from a refused attempt in #suf-msg).
    await expect(step(page, "kontrol")).toBeVisible();
    await expect(page.locator("#suf-refund-gate")).toContainText(unavailable);
    // The way forward is a link to the contact page, as in every other contact message.
    await expect(page.locator("#suf-refund-gate a")).toHaveAttribute("href", "/staj/iletisim/");
    await expect(page.locator("#suf-refund-gate a")).toHaveText("staj asistanlarına");
    // Gönder is disabled while the notice applies, and the notice describes it: nothing can be sent.
    await expect(page.locator("#suf-submit")).toBeDisabled();
    await expect(page.locator("#suf-submit")).toHaveAttribute("aria-describedby", "suf-refund-gate");
    await page.locator("#suf-submit").dispatchEvent("click");
    await page.waitForTimeout(300);
    expect(net.posts).toHaveLength(0);
    await expect(page.locator("#suf-msg")).toBeEmpty();      // the click never reached submit(): no refused attempt
    await page.getByRole("button", { name: /Değiştir — Durumunuz/ }).click();
    await flow.situation(page, "reimbursement", false);
    await flow.next(page); await flow.next(page);
    await expect(page.locator("#suf-refund-gate")).toHaveCount(0);
    await flow.submit(page);
    await expect(page.locator("#suf-done")).toBeVisible();
    expect(net.posts).toHaveLength(1);
  });

  test("EN: sunucunun devlet katkısı reddi (IBAN) sitenin İngilizce metniyle, kodla gösterilir", async ({ page }) => {
    await umamiStub(page);
    await open(page, "en/teslim/", { reply: () => ({ ok: false, error: "Devlet katkısı: IBAN geçersiz." }) }); await flow.ready(page);
    await flow.toReview(page, { flags: ["reimbursement"], files: KATKI });
    await expect(page.locator(".suf-steps__count")).toHaveText("Step 4 of 4");
    await flow.submit(page);
    await expect(page.locator("#suf-msg")).toContainText("The IBAN is not valid. Check the company's IBAN in the Government Contribution Details step.");
    await expect(page.locator("#suf-msg")).not.toContainText("geçersiz");
    await expect(page.locator("#suf-submit")).toHaveText("Try again");
    const ev = await events(page);
    expect(ev.at(-1)).toEqual(["submit_error", { stage: "server", code: "refund_iban" }]);
  });

  // The worst case (Saturday + government contribution: 6 documents and the contribution block) still prints on one
  // A4 page.
  for (const lang of ["tr", "en"] as const) test(`makbuz: 6 belge + devlet katkısı, maskeli, tek A4 sayfa (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, `${lang === "en" ? "en/" : ""}teslim/?preview=done-katki`, { at: DEADLINE - 2 * DAY - 18 * HOUR });
    const done = page.locator("#suf-done");
    await expect(done.locator(".suf-receipt__docs li")).toHaveCount(6);
    await expect(done.locator("#suf-done-tc")).toHaveText("•••••••" + R.tc.slice(-4));
    await expect(done.locator("#suf-done-iban")).toHaveText(maskedIban);
    await expect(done).toContainText(R.company);
    await expect(done).toContainText(R.vkn);                                  // a 10-digit VKN prints in full
    await expect(done).toContainText(lang === "en" ? "Government Contribution" : "Devlet Katkısı");
    const html = (await page.content()).replace(/\s/g, "");
    for (const full of [R.tc, R.iban]) expect(html).not.toContain(full);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".teslim__printfoot")).toBeVisible();
    const pdfBytes = (await page.pdf({ format: "A4", printBackground: true })).toString("latin1");
    expect(pdfBytes.match(/\/Type\s*\/Page(?!s)/g)?.length).toBe(1);
  });

  // The printed receipt stays one A4 page with long real-world values: ~70-character file names, a ~150-character
  // company name, the longest name in the sample and the late chip; with room to spare (CI fonts set a little wider).
  const LONG_FILES: Record<string, string> = {
    rapor: "Staj_Raporu_Ornek_Ogrenci_2099402001_Endustri_Muhendisligi_Kis_2027.pdf",
    sicil: "Imzali_ve_Kaseli_Staj_Sicil_Formu_Ornek_Ogrenci_2099402001_Kis_2027.pdf",
    anketi: "Ogrenci_Staj_Anketi_Ornek_Ogrenci_2099402001_Endustri_Muh_Kis_2027.pdf",
    cumartesi: "Cumartesi_Calisma_Izin_Yazisi_Ornek_Ogrenci_2099402001_Kis_2027_v2.pdf",
    dekont: "Odeme_Dekontu_ve_Bordro_Aralik_Ocak_Ornek_Ogrenci_2099402001_Kis2027.pdf",
    ek1: "EK-1_Isletme_Bilgi_Formu_Imzali_Ornek_Ogrenci_2099402001_Kis_2027_son.pdf",
  };
  const LONG_COMPANY = "Örnek Uluslararası Lojistik Taşımacılık Depolama Gümrük Müşavirliği Dış Ticaret Sanayi ve Ticaret Anonim Şirketi İstanbul Avrupa Yakası Bölge Müdürlüğü Şubesi";
  const PRINT_SPARE_PX = 24;
  const printedPages = async (page: import("@playwright/test").Page) =>
    (await page.pdf({ format: "A4", printBackground: true })).toString("latin1").match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
  /** The tallest block that can still be added to the printed receipt without a second page (CSS px, 4 px steps). */
  const printSpare = async (page: import("@playwright/test").Page) => {
    const set = (h: number) => page.evaluate((h) => {
      let s = document.getElementById("e2e-spacer");
      if (!s) { s = document.createElement("div"); s.id = "e2e-spacer"; document.getElementById("suf-done")!.append(s); }
      s.style.height = `${h}px`;
    }, h);
    let lo = 0, hi = 400;
    while (hi - lo > 4) { const mid = (lo + hi) >> 1; await set(mid); if (await printedPages(page) === 1) lo = mid; else hi = mid; }
    await page.evaluate(() => document.getElementById("e2e-spacer")?.remove());
    return lo;
  };
  // unsaved: the reply does not confirm the Geri Ödeme row; the note asking to email the assistants is on screen only,
  // and on paper a one-line status beside the Devlet Katkısı heading takes its place.
  const printCases = [
    ...(["tr", "en"] as const).flatMap((lang) => [false, true].map((late) => ({ lang, late, katki: true, unsaved: false }))),
    ...(["tr", "en"] as const).map((lang) => ({ lang, late: true, katki: false, unsaved: false })),
    ...(["tr", "en"] as const).map((lang) => ({ lang, late: true, katki: true, unsaved: true })),
  ];
  for (const { lang, late, katki, unsaved } of printCases) test(`makbuz yazdırma: uzun dosya adları${katki ? ", uzun işletme adı, 6 belge" : ", devlet katkısı yok"}${unsaved ? ", kayıt doğrulanamadı notu" : ""}, ${late ? "geç" : "zamanında"}, tek A4 sayfa (${lang})`, async ({ page }) => {
    expect(LONG_COMPANY.length).toBeGreaterThanOrEqual(150);
    await page.setViewportSize({ width: 1440, height: 900 });
    const at = late ? DEADLINE + DAY + 3 * HOUR : DEADLINE - 2 * HOUR;
    await open(page, `${lang === "en" ? "en/" : ""}teslim/`, { at,
      reply: () => ({ ok: true, submissionId: "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f", submittedAt: new Date(at).toISOString(), lateDays: late ? 2 : 0, ...(unsaved ? {} : { refundSaved: true }) }) });
    await flow.ready(page);
    const keys = katki ? Object.keys(LONG_FILES) : ["rapor", "sicil", "anketi", "cumartesi"];
    await flow.toReview(page, { flags: katki ? ["saturday", "reimbursement"] : ["saturday"], ack: late, identity: { name: SAMPLE.name3Input },
      files: Object.fromEntries(keys.map((k) => [k, pdf(LONG_FILES[k], 20)])), refund: { company: LONG_COMPANY } });
    await flow.submit(page);
    const done = page.locator("#suf-done");
    await expect(done.locator(".suf-receipt__docs li")).toHaveCount(keys.length);
    if (late) await expect(done.locator(".chip--signal")).toBeVisible();
    await expect(done.locator("#suf-done-refund-unsaved")).toHaveCount(unsaved ? 1 : 0);
    await expect(done.locator("#suf-done-refund-unsaved-print")).toHaveCount(unsaved ? 1 : 0);
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => document.fonts.ready);
    if (unsaved) {
      const m = await done.locator("#suf-done-refund-unsaved-print").evaluate((el) => ({ h: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
      expect(m.h, "the unconfirmed status on one line").toBeLessThan(m.line * 1.5);
    }
    // On paper each file name keeps to one line (cut with an ellipsis); the company to two.
    for (const li of await done.locator(".suf-receipt__docs li .mono").all()) {
      const m = await li.evaluate((el) => ({ h: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
      expect(m.h, "one line per file name").toBeLessThan(m.line * 1.5);
    }
    if (katki) {
      const c = await done.locator(".suf-receipt__company").evaluate((el) => ({ h: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
      expect(c.h, "the company on at most two lines").toBeLessThan(c.line * 2.5);
      await expect(done).toContainText(R.vkn);                                  // the VKN is never cut off with the company
    }
    expect(await printedPages(page)).toBe(1);
    expect(await printSpare(page), "room left on the page (CSS px)").toBeGreaterThanOrEqual(PRINT_SPARE_PX);
  });

  test("Kontrol › Değiştir: derindeki alan telefonda odaklı ve ekranda açılır (hareket açık)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const [label, id] of [["IBAN", "#suf-iban"], ["Staj boyunca alınan toplam net ücret", "#suf-pay"], ["Staj bitiş tarihi", "#suf-end"], ["T.C. Kimlik No", "#suf-tc"]]) {
      await open(page, "teslim/?preview=kontrol-katki");
      await page.getByRole("button", { name: `Değiştir — ${label}` }).click();
      await expect(step(page, "katki")).toBeVisible();
      // Until the page has stopped scrolling (a smooth scroll can still be running).
      await expect.poll(() => page.evaluate(async () => { const y = scrollY; await new Promise((r) => setTimeout(r, 200)); return scrollY === y; }), { timeout: 5000 }).toBe(true);
      await expect(page.locator(id), label).toBeFocused();
      const box = (await page.locator(id).boundingBox())!;
      expect(box.y, `${label}: top in view`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${label}: bottom in view`).toBeLessThanOrEqual(844);
    }
  });

  test("ayraç temizlenince imleç yerinde kalır (klavyeyle yazarken)", async ({ page }) => {
    await open(page, "teslim/?preview=katki");
    const caret = (id: string) => page.locator(id).evaluate((el: HTMLInputElement) => [el.value, el.selectionStart, el.selectionEnd]);
    const at = (id: string, n: number) => page.locator(id).evaluate((el: HTMLInputElement, n) => { el.focus(); el.setSelectionRange(n, n); }, n);
    // A space typed inside the T.C. Kimlik No is dropped; the caret stays where it was, so the next digit lands there.
    await at("#suf-tc", 3);
    await page.keyboard.type(" ");
    expect(await caret("#suf-tc")).toEqual([R.tc, 3, 3]);
    await page.keyboard.type("9");
    expect(await caret("#suf-tc")).toEqual([R.tc.slice(0, 3) + "9" + R.tc.slice(3), 4, 4]);
    // The same in the IBAN (a dash) and in a count (a space).
    await at("#suf-iban", 6);
    await page.keyboard.type("-");
    expect(await caret("#suf-iban")).toEqual([R.iban, 6, 6]);
    await at("#suf-staff", 1);
    await page.keyboard.type(" ");
    expect(await caret("#suf-staff")).toEqual([R.staff, 1, 1]);
  });

  test("uzun gruplu yapıştırma kesilmez (SGK, IBAN); sayılarda nokta ve virgül yalnız binlik ayırıcıysa atılır", async ({ page }) => {
    await open(page, "en/teslim/?preview=katki");
    const sizes = [1, 4, 2, 2, 7, 3, 2, 2, 3];
    let i = 0;
    const sgk = sizes.map((n) => R.sgk.slice(i, (i += n))).join(" - ");
    await page.fill("#suf-sgk", sgk);
    await expect(page.locator("#suf-sgk")).toHaveValue(R.sgk);
    await page.fill("#suf-iban", ("TR" + R.iban).replace(/(.{4})(?=.)/g, "$1 - "));
    await expect(page.locator("#suf-iban")).toHaveValue(R.iban);
    // "2.4" is not read as 24 workdays: it stays as typed and is refused; "1,500" employees (English grouping) is accepted.
    await page.fill("#suf-days", "2.4");
    await expect(page.locator("#suf-days")).toHaveValue("2.4");
    await page.locator("#suf-days").blur();
    await expect(page.locator(".suf-field").filter({ has: page.locator("#suf-days") })).toContainText("whole number");
    await page.fill("#suf-days", R.workdays);
    await page.fill("#suf-staff", "1,500");
    await page.locator("#suf-staff").blur();
    await expect(page.locator("#suf-staff")).not.toHaveAttribute("aria-invalid", "true");
    await page.fill("#suf-staff", "12.5");
    await page.locator("#suf-staff").blur();
    await expect(page.locator(".suf-field").filter({ has: page.locator("#suf-staff") })).toContainText("whole number");
    await page.fill("#suf-staff", "1,500");
    await flow.next(page);
    await expect(step(page, "belgeler")).toBeVisible();
  });

  // The 4-step stepper on a phone: no step name is broken inside a word, and every name stays in the accessibility tree.
  for (const lang of ["tr", "en"] as const) test(`4 adımlı stepper: hiçbir genişlikte kelime bölünmez, adım adları okunur (${lang})`, async ({ page }) => {
    const names = lang === "en" ? ["Student Information", "Government Contribution", "Documents", "Review"] : ["Öğrenci Bilgileri", "Devlet Katkısı", "Belgeler", "Kontrol"];
    const widths = [320, 340, 360, 375, 390, 400, 414, 420, 430, 440, 460, 480, 520, 600, 700, 768, 900, 961, 1000, 1047, 1100, 1280, 1440];
    /** Words of the shown step names that run onto two lines, and shown names that leave the list. */
    const broken = () => page.evaluate(() => {
      const out: string[] = [];
      const ol = document.querySelector(".suf-steps ol")!.getBoundingClientRect();
      for (const label of document.querySelectorAll<HTMLElement>(".suf-steps li > span:not(.suf-steps__bar)")) {
        const r = label.getBoundingClientRect();
        if (r.width <= 1) continue;                                              // visually hidden: read by screen readers only
        if (r.left < ol.left - 0.5 || r.right > ol.right + 0.5) out.push(`${label.textContent}: outside the list`);
        const t = label.firstChild as Text;
        for (const m of t.data.matchAll(/\S+/g)) {
          const range = document.createRange(); range.setStart(t, m.index!); range.setEnd(t, m.index! + m[0].length);
          if (new Set([...range.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top))).size > 1) out.push(m[0]);
        }
      }
      return out;
    });
    const check = async (n: number) => {
      const nav = page.getByRole("navigation", { name: lang === "en" ? `Step ${n} of 4` : `Adım ${n} / 4` });
      for (const w of widths) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        expect(await broken(), `step ${n}, ${w}px`).toEqual([]);
        await expect(page.locator('.suf-steps li[aria-current="step"] > span:not(.suf-steps__bar)')).toBeVisible();
        const tree = await nav.ariaSnapshot();
        for (const name of names) expect(tree, `step ${n}, ${w}px`).toContain(`listitem: ${name}`);
      }
    };
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, `${lang === "en" ? "en/" : ""}teslim/`); await flow.ready(page);
    await page.evaluate(() => document.fonts.ready);
    await flow.start(page); await flow.identity(page); await flow.situation(page, "reimbursement");
    await check(1);
    await flow.next(page); await check(2);
    await flow.refund(page); await flow.next(page); await check(3);
    for (const [k, f] of Object.entries({ rapor: pdf("rapor.pdf", 20), sicil: pdf("sicil.pdf", 20), anketi: pdf("anket.pdf", 20), ...KATKI })) await flow.attach(page, k, f);
    await flow.next(page); await check(4);
    // Without the government contribution the 3-step stepper keeps every name under its own bar.
    await page.setViewportSize({ width: 320, height: 900 });
    await open(page, `${lang === "en" ? "en/" : ""}teslim/?preview=kimlik`);
    await expect(page.locator(".suf-steps li > span:not(.suf-steps__bar)")).toHaveText(names.filter((_, i) => i !== 1));
    for (const label of await page.locator(".suf-steps li > span:not(.suf-steps__bar)").all())
      expect((await label.boundingBox())!.width, "a 3-step name is shown").toBeGreaterThan(1);
  });
});

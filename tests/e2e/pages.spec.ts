// Port of tests/legacy/pages.spec.js: every page opens without script errors
// and without sideways scroll on a phone; 404 is bilingual; the home page links
// the deadline (with time) to Teslim; measured contrast stays ≥ 4.5:1.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import YAML from "yaml";
import { AY_KISA_EN, dayIndex, fromDayIndex, longDate, longDateTime, longRange, parseTrDate, trYmd, yearRange } from "../../src/lib/dates";
import { DAY, DEADLINE, HOUR, ROOT, SETTINGS, STRIP, open } from "./helpers";

// Dates the page prints, derived from settings.yml (the term rolls over; the tests do not change with it).
const DEADLINE_DAY = trYmd(DEADLINE);
const TERM = SETTINGS.takvim.find((r: { staj_durum?: string; baslangic?: string; bitis?: string }) => r.staj_durum === "kapali" && parseTrDate(r.baslangic) && parseTrDate(r.bitis));

const PAGES = ["", "surec/", "kurallar/", "rapor/", "formlar/", "teslim/", "sss/", "sonuclar/", "iletisim/"];
const ALL = PAGES.concat(PAGES.map((p) => "en/" + p));

for (const rel of ALL) {
  for (const width of [320, 375]) {
    test(`sayfa açılıyor, JS hatası yok, ${width}px'de taşma yok: /${rel}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setViewportSize({ width, height: 812 });
      await open(page, rel);
      await expect(page.locator("h1").first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "yatay taşma (px)").toBeLessThanOrEqual(0);
      expect(errors, "yakalanmamış JS hataları").toEqual([]);
    });
  }
}

test("olmayan sayfa iki dilli 404 gösterir", async ({ page }) => {
  await open(page, "boyle-bir-sayfa-yok/");
  await expect(page.locator("[lang=tr] h1")).toHaveText("Sayfa Bulunamadı");
  await expect(page.locator("section[lang=en]")).toContainText("Page Not Found");
  const off = await page.evaluate(() => {
    const r = document.querySelector("[lang=tr] h1")!.getBoundingClientRect();
    return Math.abs((r.left + r.right) / 2 - document.documentElement.clientWidth / 2);
  });
  expect(off, "404 başlığının sayfa ortasından sapması (px)").toBeLessThanOrEqual(2);
});

test("ana sayfa: son teslim saatiyle ve teslim sayfasına bağlı", async ({ page }) => {
  await open(page, "");
  const strip = page.locator(".strip__date");
  await expect(strip).toContainText(/\d{2}\.\d{2}\.\d{4} · \d{2}:\d{2} TSİ/);
  await expect(strip).toHaveAttribute("href", /teslim\/$/);
  const board = page.locator(".hero__board .board__table");   // desktop instance (phones: .board-below, D-121)
  await expect(board).toContainText(/\d{2}\.\d{2} \d{2}:\d{2}/);
  await expect(page.locator(".hero__cta")).toHaveAttribute("href", /teslim\/$/);
  await expect(page.locator(".hero .btn--primary")).toHaveCount(1);
  // D-182 (maintainer): the registration form is no longer used — no link to it anywhere on Home.
  await expect(page.locator('a[href*="forms.gle"]')).toHaveCount(0);
});

test("ana sayfa: pano ve şerit canlı; açık/geç/kapalı durumları", async ({ page }) => {
  await open(page, "", { at: DEADLINE - 2 * 86400e3 - 3 * 3600e3 });
  await expect(page.locator(".strip__chip")).toHaveText("2 gün 3 sa kaldı");
  await expect(page.locator(".hero__board .board tr.is-live")).toContainText("Açık");
  await page.clock.setSystemTime(new Date(DEADLINE + 3600e3));
  await page.reload();
  await expect(page.locator("[data-deadline-strip]")).toHaveAttribute("data-phase", "late");
  await expect(page.locator(".hero__board .board tr.is-live")).toContainText("Geç teslim süresinin sonu");
});

test("EN: tarihler ay adıyla (12 Oct), sayısal gün.ay değil", async ({ page }) => {
  await open(page, "en/");
  await expect(page.locator(".strip__date")).toContainText(/\d{1,2} [A-Z][a-z]{2} \d{4} · \d{2}:\d{2} GMT\+3/);
  await expect(page.locator(".hero__board .board__table")).toContainText(new RegExp(`\\d{1,2} ${AY_KISA_EN[DEADLINE_DAY.m - 1]} \\d{2}:\\d{2}`));
});

// The internship period (donem.staj_baslangic – staj_bitis) is the board's first row, with its status by the Türkiye day;
// phones read it in words under the countdown.
test("pano: staj dönemi ilk satırda, durumu tarihe göre; telefonda yazıyla (TR/EN)", async ({ page }) => {
  const { staj_baslangic: a, staj_bitis: b } = SETTINGS.donem;
  const start = Date.parse(`${a}T00:00:00+03:00`), end = Date.parse(`${b}T00:00:00+03:00`) + DAY;
  const row = page.locator(".hero__board .board__table tbody tr").first();
  for (const [rel, before, during, after] of [["", "Başlamadı", "Sürüyor", "Bitti"], ["en/", "Not started", "In progress", "Finished"]]) {
    for (const [at, label] of [[start - 60e3, before], [start + 1000, during], [end - 60e3, during], [end + 1000, after]] as const) {
      await open(page, rel, { at });
      await expect(row.locator("[data-status]")).toHaveText(label);
      await expect(row).not.toHaveClass(/is-live/);   // one live row at a time: the submission's
    }
  }
  const [from, to] = [a, b].map((s: string) => { const [y, m, d] = s.split("-").map(Number); return { y, m, d }; });
  await expect(row).toContainText(`${from.d} ${AY_KISA_EN[from.m - 1]} – ${to.d} ${AY_KISA_EN[to.m - 1]}`);
  await expect(page.locator(".hero__board .board__term")).toBeHidden();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator(".hero__board .board__term")).toHaveText(`Internship period: ${longRange("en", from, to)}`);
  await expect(page.locator(".hero__board .board__term")).toBeInViewport({ ratio: 1 });
});

test("takvim şeridinde Bugün işareti doğru günde", async ({ page }) => {
  // The middle day of the strip (settings.ts › stripRange), at 12:00 TSİ: day n (0-based) of `total`.
  const { stripStart: start, stripEnd: end } = STRIP;
  const total = dayIndex(end) - dayIndex(start) + 1, n = Math.floor(total / 2);
  const day = fromDayIndex(dayIndex(start) + n);
  await open(page, "", { at: Date.UTC(day.y, day.m - 1, day.d, 9) });
  const x = await page.locator("[data-today]").evaluate((el) => (el as HTMLElement).style.getPropertyValue("--x"));
  // Centre of that day (2 July in a calendar-year strip: day 183 of 365 ≈ 50.0 %).
  expect(parseFloat(x)).toBeCloseTo(((n + 0.5) / total) * 100, 1);
});

// The strip's year is visible (heading and the strip's top-left), taken from settings.ts › stripRange. A strip across
// two years ("2026–2027") shows the range in the strip label only: the heading then has no year (no dash in a heading).
test("takvim: yıl başlıkta ve şeridin sol üstünde görünür (TR/EN)", async ({ page }) => {
  const { stripStart: a, stripEnd: b } = STRIP;
  const year = yearRange(a, b);
  for (const [rel, title, w] of [["", "Staj Yapılabilecek Dönemler", 1440], ["en/", "Permitted Internship Periods", 375]] as const) {
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel);
    await expect(page.locator("#takvim")).toHaveText(a.y === b.y ? `${title} · ${year}` : title);
    const label = page.locator(".cal__year");
    await expect(label).toHaveText(year);
    await expect(label).toBeVisible();
    await expect(label).toHaveAttribute("aria-hidden", "true");   // the heading and the summary already say it
    // Top-left of the strip, above the first month's label text (no overlap).
    const r = await page.evaluate(() => {
      const y = document.querySelector(".cal__year")!.getBoundingClientRect();
      const inner = document.querySelector(".cal__inner")!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(".cal__months span")!);
      const m = range.getBoundingClientRect();
      return { left: y.left - inner.left, top: y.top - inner.top, gap: m.top - y.bottom };
    });
    expect(r.left).toBeLessThan(24);
    expect(r.top).toBeLessThan(24);
    expect(r.gap).toBeGreaterThanOrEqual(0);
    await expect(page.locator(".cal__inner .visually-hidden")).toContainText(year);
  }
});

// A term row's note (settings.yml › takvim › notu) takes the verdict's place in the list, so a closed term's note must
// still say "Staj yapılamaz" (e.g. an estimated term: "Staj yapılamaz. Tarihler tahminidir; …"). The strip's
// screen-reader summary uses the same words as the list.
test("takvim listesi: notlu ders dönemi satırı da 'Staj yapılamaz' der; not şeridin özetinde de var (TR/EN)", async ({ page }) => {
  const HOME = YAML.parse(readFileSync(join(ROOT, "src/content/pages/home.yaml"), "utf8"));
  type Row = { staj_durum?: string; baslik?: string; baslik_en?: string; notu?: string; notu_en?: string };
  for (const [rel, lang] of [["", "tr"], ["en/", "en"]] as const) {
    await open(page, rel);
    const rows = page.locator(".cal__row--kapali");
    const n = await rows.count();
    expect(n, `/${rel}: ders dönemi satırları`).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      await expect(rows.nth(i).locator(".cal__verdict"), `/${rel} satır ${i + 1}: settings.yml › notu hükmü korumalı`)
        .toContainText(HOME.calendar.verdict.kapali[lang]);
    }
    for (const r of (SETTINGS.takvim as Row[]).filter((x) => x.staj_durum && (lang === "en" ? x.notu_en : x.notu))) {
      const [name, note] = lang === "en" ? [r.baslik_en!, r.notu_en!] : [r.baslik!, r.notu!];
      await expect(page.locator(".cal__row", { has: page.locator(".cal__name", { hasText: name }) }).locator(".cal__verdict")).toHaveText(note);
      await expect(page.locator(".cal__inner .visually-hidden")).toContainText(note);
    }
  }
});

// The sentence above the strip answers "can I do an internship today?" from settings.yml's dates; outside the strip it is absent.
test("takvim: bugünün cümlesi döneme göre değişir (TR/EN)", async ({ page }) => {
  const HOME = YAML.parse(readFileSync(join(ROOT, "src/content/pages/home.yaml"), "utf8")).calendar.now;
  type Row = { staj_durum?: string; baslangic?: string; bitis?: string };
  const noon = (d: { y: number; m: number; d: number }) => Date.UTC(d.y, d.m - 1, d.d, 9);
  const mid = (r: Row) => noon(fromDayIndex(Math.floor((dayIndex(parseTrDate(r.baslangic)!) + dayIndex(parseTrDate(r.bitis)!)) / 2)));
  const rows = SETTINGS.takvim as Row[], cond = rows.find((r) => r.staj_durum === "kosullu"), closed = rows.find((r) => r.staj_durum === "kapali")!;
  const cases: [number, string, boolean][] = [[Date.parse(`${SETTINGS.donem.staj_baslangic}T12:00:00+03:00`), "campaign", true], [mid(closed), "closed", false], ...(cond ? [[mid(cond), "cond", false] as [number, string, boolean]] : [])];
  for (const [rel, lang] of [["", "tr"], ["en/", "en"]] as const) {
    for (const [at, kind, ok] of cases) {
      await open(page, rel, { at });
      await expect(page.locator(".cal__now"), `/${rel} ${kind}`).toContainText((HOME[kind][lang] as string).split("{")[0].trim());
      await expect(page.locator(".cal__now-mark")).toBeVisible({ visible: ok });
    }
    await open(page, rel, { at: noon(fromDayIndex(dayIndex(STRIP.stripEnd) + 40)) });
    await expect(page.locator(".cal__now")).toBeHidden();
  }
});

// The open periods' names and dates stand whole inside their blocks, on a phone too (the strip has a minimum width).
test("takvim: açık dönemlerin adı ve tarihi şeritte kesilmez (TR/EN)", async ({ page }) => {
  for (const w of [320, 375, 768, 1024, 1440]) for (const rel of ["", "en/"]) {
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel);
    await page.evaluate(() => document.fonts.ready);
    const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cal__open")].filter((b) => {
      const R = b.getBoundingClientRect();
      return [...b.children].some((c) => { const g = document.createRange(); g.selectNodeContents(c); const r = g.getBoundingClientRect(); return r.right > R.right + 0.5 || r.bottom > R.bottom + 0.5; });
    }).map((b) => b.textContent));
    expect(cut, `/${rel} ${w}px`).toEqual([]);
  }
});

// Summer School is a term like the others: same height, and its text stays inside the block and clear of the summer period's.
test("takvim: Yaz Okulu bloğu diğer dönemlerle aynı boyda, metni bloğa sığar (TR/EN)", async ({ page }) => {
  for (const w of [320, 768, 1024, 1440]) for (const rel of ["", "en/"]) {
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel);
    await page.evaluate(() => document.fonts.ready);
    const m = await page.evaluate(() => {
      const box = (e: Element) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      const text = (e: Element) => { const g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      return { segs: [...document.querySelectorAll(".cal__seg")].map((s) => ({ ...box(s), cond: s.classList.contains("cal__seg--cond"), texts: [...s.children].map(text) })),
        open: [...document.querySelectorAll(".cal__open > *")].map(text) };
    });
    expect(new Set(m.segs.map((s) => `${Math.round(s.t)}-${Math.round(s.b)}`)).size, `/${rel} ${w}px: dönem blokları aynı boyda`).toBe(1);
    for (const s of m.segs.filter((x) => x.cond)) {
      for (const x of s.texts) expect(x.l >= s.l && x.r <= s.r && x.t >= s.t && x.b <= s.b, `/${rel} ${w}px: metin blokta`).toBe(true);
      expect(m.open.some((o) => o.r > s.l && o.l < s.r && o.b > s.t && o.t < s.b), `/${rel} ${w}px: açık dönemin yazısını örtmez`).toBe(false);
    }
  }
});

// The Google Calendar link: the deadline of settings.yml as a UTC instant; gone once the deadline has passed.
test("ana sayfa: Google Takvim bağlantısı son teslim anını taşır; süre geçince görünmez (TR/EN)", async ({ page }) => {
  for (const rel of ["", "en/"]) {
    await open(page, rel);
    const link = page.locator(".hero__gcal");
    await expect(link).toBeVisible();
    const u = new URL((await link.getAttribute("href"))!);
    expect(u.origin + u.pathname).toBe("https://calendar.google.com/calendar/render");
    const at = new Date(DEADLINE).toISOString().replace(/[-:]|\.\d+/g, "");
    expect(u.searchParams.get("dates")).toBe(`${at}/${at}`);
    expect(u.searchParams.get("action")).toBe("TEMPLATE");
    expect(u.searchParams.get("details")).toBe(`https://bogazici-ie-internships.github.io/staj/${rel}teslim/`);
    await open(page, rel, { at: DEADLINE + HOUR });
    await expect(link).toBeHidden();
  }
});

// --- Strip chips over the whole year (dates derived from settings.ts › stripRange, teslim_kilit, gec_teslim_gun) ------
const { stripStart: STRIP_START, stripEnd: STRIP_END } = STRIP;
const STRIP_DAYS = dayIndex(STRIP_END) - dayIndex(STRIP_START) + 1;
/** 12:00 TSİ on day n (0-based) of the strip. */
const stripNoon = (n: number) => { const d = fromDayIndex(dayIndex(STRIP_START) + n); return Date.UTC(d.y, d.m - 1, d.d, 9); };
const STRIP_WIDTHS = [1440, 768, 390, 320];
type Box = { l: number; r: number; t: number; b: number };
const overlaps = (a: Box, b: Box) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
/** Viewport boxes of the strip, its visible (scrolled) part, its chips and the term labels. */
function stripBoxes() {
  const R = (el: Element | null) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
  const sc = document.querySelector<HTMLElement>(".cal__scroll")!, sb = sc.getBoundingClientRect();
  return {
    inner: R(document.querySelector(".cal__inner"))!,
    view: { l: sb.left + sc.clientLeft, r: sb.left + sc.clientLeft + sc.clientWidth },
    mark: R(document.querySelector(".cal__mark-chip")),
    today: R(document.querySelector("[data-today]:not([hidden]) .chip")),
    labels: [...document.querySelectorAll(".cal__seg-label, .cal__open-label, .cal__open-dates")].map((s) => ({ text: s.textContent, ...R(s)! })),
  };
}

test("takvim şeridi: son teslim etiketi dönem adlarının ve Bugün'ün üstüne binmez (TR/EN, 1440–320 px)", async ({ page }) => {
  for (const rel of ["", "en/"]) for (const w of STRIP_WIDTHS) {
    const where = `/${rel} ${w}px`;
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel);   // the suite's clock: the form is open, 3 days before the deadline
    await page.evaluate(() => document.fonts.ready);
    const s = await page.evaluate(stripBoxes);
    expect(s.labels.length, `${where}: dönem adları`).toBeGreaterThan(0);
    expect(s.today, `${where}: Bugün işareti`).not.toBeNull();
    for (const [name, box] of [["son teslim", s.mark]] as const) {
      if (!box) continue;
      for (const l of s.labels) expect(overlaps(box, l), `${where}: ${name} etiketi "${l.text}" üstünde`).toBe(false);
      expect(overlaps(box, s.today!), `${where}: ${name} etiketi Bugün etiketinin üstünde`).toBe(false);
      expect(box.l >= s.inner.l && box.r <= s.inner.r, `${where}: ${name} etiketi şeridin içinde`).toBe(true);
    }
  }
});

for (const rel of ["", "en/"]) {
  test(`takvim şeridi: Bugün etiketi şeridin ilk ve son günlerinde de tam görünür (/${rel})`, async ({ page }) => {
    // Day 4 is 5 January in a calendar-year strip: inside the winter internship window.
    for (const n of [0, 4, STRIP_DAYS - 1]) for (const w of STRIP_WIDTHS) {
      const where = `/${rel} ${w}px, şeridin ${n + 1}. günü`;
      await page.setViewportSize({ width: w, height: 900 });
      await open(page, rel, { at: stripNoon(n) });
      await page.evaluate(() => document.fonts.ready);
      const s = await page.evaluate(stripBoxes);
      expect(s.today, `${where}: Bugün işareti`).not.toBeNull();
      const t = s.today!;
      expect(t.l, `${where}: Bugün etiketi şeridin solundan taşıyor`).toBeGreaterThanOrEqual(s.inner.l);
      expect(t.r, `${where}: Bugün etiketi şeridin sağından taşıyor`).toBeLessThanOrEqual(s.inner.r);
      // Phones open the scrollable strip at today: the chip is in its visible part, not cut off by the scroll box.
      expect(t.l, `${where}: Bugün etiketi görünür alanın solunda`).toBeGreaterThanOrEqual(s.view.l);
      expect(t.r, `${where}: Bugün etiketi görünür alanın sağında`).toBeLessThanOrEqual(s.view.r);
    }
  });
}

test("takvim şeridi: telefonda bugün zaten görünüyorsa şerit kaymaz, ileride kayar", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  for (const [n, moves] of [[39, false], [180, true]] as const) {   // 9 February, 30 June
    await open(page, "", { at: stripNoon(n) });
    const left = () => page.locator(".cal__scroll").evaluate((el) => el.scrollLeft);
    if (moves) await expect.poll(left).toBeGreaterThan(100);
    else expect(await left()).toBe(0);
  }
});

test("takvim şeridi: Bugün çizgisi son teslim etiketinin altından geçer (TR/EN)", async ({ page }) => {
  // Ten days after the deadline the dashed line crosses the deadline chip.
  const cases: [string, number][] = [[".cal__mark-chip", DEADLINE + 10 * DAY]];
  for (const rel of ["", "en/"]) for (const w of [1440, 390]) for (const [sel, at] of cases) {
    const where = `/${rel} ${w}px ${sel}`;
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel, { at });
    await page.evaluate(() => document.fonts.ready);
    const r = await page.evaluate((sel) => {
      document.querySelector(".cal__scroll")!.scrollIntoView({ block: "center" });
      const line = document.querySelector("[data-today]")!.getBoundingClientRect();
      const chip = document.querySelector(sel)!.getBoundingClientRect();
      const x = line.left + 1, y = chip.top + chip.height / 2;
      return { crosses: x > chip.left + 1 && x < chip.right - 1, onTop: !!document.elementFromPoint(x, y)?.closest(sel) };
    }, sel);
    expect(r.crosses, `${where}: çizgi etiketin içinden geçmeli (test ön koşulu)`).toBe(true);
    expect(r.onTop, `${where}: etiket çizginin üstünde, okunur`).toBe(true);
  }
});

// Before the strip's first day (December, for a calendar-year strip) and after its last, today is not on the strip:
// no Bugün mark at all. The mark appears and goes with Türkiye midnight.
const HOME_CAL = YAML.parse(readFileSync(join(ROOT, "src/content/pages/home.yaml"), "utf8")).calendar;
for (const [rel, lang] of [["", "tr"], ["en/", "en"]] as const) {
  test(`takvim şeridi: bugün şeridin dışındaysa Bugün yazısı yok; gece yarısı gelir ve gider (/${rel})`, async ({ page }) => {
    const marker = page.locator("[data-today]"), text = page.locator(".cal__track").getByText(HOME_CAL.today[lang]);
    // clock.ts ticks on visibilitychange; midnight is Türkiye time (stripNoon is 12:00 TSİ).
    const tick = async (at: number) => {
      await page.clock.setSystemTime(new Date(at));
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    await open(page, rel, { at: stripNoon(0) - 12 * HOUR - 60e3 });   // 23:59 on the day before the strip
    await expect(marker).toBeHidden();
    await expect(text.filter({ visible: true })).toHaveCount(0);
    await tick(stripNoon(0) - 12 * HOUR);   // 00:00 on the strip's first day
    await expect(marker).toBeVisible();
    await tick(stripNoon(STRIP_DAYS - 1) + 12 * HOUR - 60e3);   // 23:59 on its last day
    await expect(marker).toBeVisible();
    await tick(stripNoon(STRIP_DAYS - 1) + 12 * HOUR);   // 00:00 on the day after
    await expect(marker).toBeHidden();
    await expect(text.filter({ visible: true })).toHaveCount(0);
  });
}

// A closed term whose takvim row says tahmini: true is an estimate (settings.yml, today Fall 2027). Its block gets a
// dashed inner outline and the note as its tooltip; confirmed terms are unchanged, also with a note (Yaz
// Okulu's condition, the first week of Spring 2027). The blocks stay a picture (aria-hidden): the summary and the list carry the note.
test("takvim şeridi: tahmini ders dönemi kesik çizgiyle işaretli; onaylı dönemler ve Yaz Okulu aynı (TR/EN, 1440–320 px)", async ({ page }) => {
  type Row = { staj_durum?: string; baslik: string; baslik_en?: string; baslangic?: string; bitis?: string; notu?: string; notu_en?: string; tahmini?: boolean };
  const inStrip = (r: Row) => {
    const a = parseTrDate(r.baslangic), b = parseTrDate(r.bitis);
    return !!a && !!b && dayIndex(b) >= dayIndex(STRIP_START) && dayIndex(a) <= dayIndex(STRIP_END);
  };
  const estimated = (SETTINGS.takvim as Row[]).filter((r) => r.staj_durum === "kapali" && r.tahmini && inStrip(r));
  for (const [rel, lang] of [["", "tr"], ["en/", "en"]] as const) for (const w of STRIP_WIDTHS) {
    const where = `/${rel} ${w}px`;
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel);
    await page.evaluate(() => document.fonts.ready);
    const segs = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cal__seg")].map((s) => {
      const R = (el: Element) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
      const label = s.querySelector(".cal__seg-label");
      return { est: s.classList.contains("cal__seg--est"), cond: s.classList.contains("cal__seg--cond"), title: s.getAttribute("title"),
        hidden: s.getAttribute("aria-hidden"), outline: getComputedStyle(s).outlineStyle, offset: parseFloat(getComputedStyle(s).outlineOffset),
        name: label?.textContent ?? null, box: R(s), label: label ? R(label) : null };
    }));
    const est = segs.filter((s) => s.est);
    expect(est.length, `${where}: tahmini dönem sayısı (settings.yml › tahmini: true)`).toBe(estimated.length);
    for (const s of segs) {
      const row = estimated.find((r) => (lang === "en" ? r.baslik_en || r.baslik : r.baslik) === s.name);
      const what = `${where}: ${s.name ?? (s.cond ? "Yaz Okulu" : "blok")}`;
      expect(s.est, `${what}: tahmini işareti`).toBe(!!row);
      expect(s.hidden, `${what}: şerit bir resim, liste erişilebilir doğru`).toBe("true");
      expect(s.outline, `${what}: kesik çizgi yalnız tahmini dönemde`).toBe(row ? "dashed" : "none");
      expect(s.title, `${what}: ipucu (notu)`).toBe(row ? (lang === "en" ? row.notu_en! : row.notu!) : null);
      if (row && s.label) {
        // The dashed line runs inside the block, clear of the term's name at its bottom-right.
        const inset = -s.offset;
        expect(s.label.r, `${what}: adı kesik çizginin içinde (sağ)`).toBeLessThanOrEqual(s.box.r - inset);
        expect(s.label.b, `${what}: adı kesik çizginin içinde (alt)`).toBeLessThanOrEqual(s.box.b - inset);
        expect(s.label.l, `${what}: adı kesik çizginin içinde (sol)`).toBeGreaterThanOrEqual(s.box.l + inset);
      }
    }
  }
});

// --- Contrast (same measurement as the legacy suite) --------------------------
function contrastOf(sel: string) {
  function rgb(c: string) {
    const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  type C = { r: number; g: number; b: number; a: number };
  const mix = (t: C, b: C): C => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const lum = (c: C) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && e.textContent!.trim()) as HTMLElement | undefined;
  if (!el) return null;
  const layers: C[] = [];
  for (let e: HTMLElement | null = el; e; e = e.parentElement) {
    const c = rgb(getComputedStyle(e).backgroundColor);
    if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
  }
  let bg = rgb(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  if (bg.a < 1) bg = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = layers.length - 1; i >= 0; i--) bg = mix(layers[i], bg);
  let alpha = 1;
  for (let e: HTMLElement | null = el; e; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
  const fg = rgb(getComputedStyle(el).color)!;
  const f = mix({ ...fg, a: fg.a * alpha }, bg);
  const a = lum(f), b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const CHECKS: [string, string, string][] = [
  ["", ".hero__lede p", "açılış alt başlığı"],
  ["", ".strip__date", "şeritteki son teslim"],
  ["", ".strip__chip", "şeritteki geri sayım"],
  ["", ".cal__mark-chip", "şeritteki teslim etiketi"],
  ["", ".cal__date", "takvim tarihleri"],
  ["", ".cal__now", "bugün staj yapılabilir mi cümlesi"],
  ["", ".cal__open-label", "şeritte açık dönem adı"],
  ["", ".cal__open-dates", "şeritte açık dönem tarihleri"],
  ["", ".cal__seg--block .cal__seg-sub", "şeritte ders dönemi hükmü"],
  ["", ".cal__row--open .cal__verdict", "listede açık dönem notu"],
  ["", ".cal__year", "şeridin yıl etiketi"],
  ["", ".index", "bölüm dizini"],
  ["", ".board__unit-label", "pano birimleri"],
  ["", ".cal__row--teslim .cal__date", "listede son teslim (signal-text)"],
  ["", ".band--phases .phase__items li", "lacivert bant metni"],
  ["", ".band--phases .phase__n", "lacivert bant evre etiketi"],
  ["", ".ftr__ek1", "footer EK-1 notu (eski iletişim bandının metni, Not 7)"],
  ["", ".ftr__row", "footer alt satırı"],
  ["", ".hero__board .board__notes dd", "pano ayrıntıları (Not 3)"],
  ["kurallar/", ".figs-band .fig__cap", "büyük sayı bandı açıklaması"],
  ["kurallar/", ".rule__body a", "içerik bağlantısı"],
  ["kurallar/", ".rule__no", "kural numarası"],
  ["kurallar/", ".sec__title .num", "bölüm numarası"],
  ["rapor/", ".ds__title .num", "Rapor başlık numarası"],
  ["sss/", ".qa__q .num", "SSS soru numarası"],
  ["kurallar/", ".callout__title", "geç teslim kutusu başlığı"],
  ["teslim/", ".suf-deadline__date", "son teslim tarihi"],
  ["teslim/", "#suf-countdown", "geri sayım"],
  ["teslim/", ".suf-limit", "belge sınırı"],
  ["boyle-bir-sayfa-yok/", ".nf__code", "404 kodu (dekoratif değil, okunur)"],
];

for (const scheme of ["light", "dark"] as const) {
  test(`kontrast ≥ 4.5:1 (${scheme})`, async ({ page }) => {
    // Final colours, not mid-entrance: measure with reduced motion.
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const low: string[] = [];
    for (const [rel, sel, label] of CHECKS) {
      await open(page, rel, { at: DEADLINE - 3 * 24 * 3600e3 });
      await page.waitForTimeout(150);
      const ratio = await page.evaluate(contrastOf, sel);
      if (ratio === null) { low.push(`${label}: öğe bulunamadı (${sel})`); continue; }
      if (ratio < 4.5) low.push(`${label}: ${ratio.toFixed(2)}:1 (${rel || "/"} ${sel})`);
    }
    expect(low, "AA altında kalanlar").toEqual([]);
  });
}

test("REVIEW-02 Not 1–2: Kurallar'da büyük ilk harf ve 'Bölüm uygulaması' etiketi yok; kurallar aynen duruyor", async ({ page }) => {
  for (const rel of ["kurallar/", "en/kurallar/"]) {
    await open(page, rel);
    await expect(page.locator(".src-tag, #dept-key")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/Bölüm uygulaması|Department practice/);
    for (const id of ["k-1-2", "k-1-3", "k-2-7", "k-3-6"]) await expect(page.locator(`#${id} .rule__body`)).not.toBeEmpty();   // the rules stay
    const cap = await page.locator(".gz__lede").evaluate((el) => { const s = getComputedStyle(el, "::first-letter"); return { float: s.float, size: s.fontSize, base: getComputedStyle(el).fontSize }; });
    expect(cap.float).toBe("none");
    expect(cap.size).toBe(cap.base);
  }
  await open(page, "kurallar/");
  await expect(page.locator("#k-1-2 .rule__body")).toContainText("Çift Anadal");
});

test("REVIEW-01 Not 3: takvim ve pano ayrıntıları tıklamadan görünür; sitede açılır kutu (popover) kalmadı", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "");
  await expect(page.locator(".cal__list")).toContainText(longRange("tr", parseTrDate(TERM.baslangic)!, parseTrDate(TERM.bitis)!));   // the term the segment used to show
  await expect(page.locator(".cal__seg").first()).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".board-below .board__notes")).toContainText(longDateTime("tr", DEADLINE));   // phones: below the hero (D-121)
  await expect(page.locator(".board-below .board__notes")).toBeVisible();
  for (const rel of ["", "en/", "kurallar/", "surec/", "teslim/", "sss/"]) {
    await open(page, rel);
    await expect(page.locator("[popover]:not([data-sw-dialog-top-layer-host]), [popovertarget]")).toHaveCount(0); // the phone menu library keeps its own top-layer host
  }
});

test("B10: telefonda ekranda hep tek 'Belgeleri gönder' var (panodaki ya da alt çubuk); çubuk odağı örtmez; masaüstünde yok", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "");
  const dock = page.locator("#dock");
  // The board's button and the dock take turns: exactly one of them is on screen, whichever phone height this is.
  const cta = page.locator(".hero__cta");
  const one = async (where: string) => {
    const seen = await cta.evaluate((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    await (seen ? expect(dock, where).toBeHidden() : expect(dock, where).toBeVisible());
    expect(await dock.evaluate((el) => (el as HTMLElement).inert), `${where}: gizliyken odak almaz`).toBe(seen);
  };
  await expect(page.locator(".hdr__cta")).toBeHidden();
  await one("sayfa başı");
  await cta.scrollIntoViewIfNeeded();
  await expect(dock).toBeHidden();
  await one("panonun düğmesi ekranda");
  // Past the hero (its height depends on the board, which now shows its details directly, REVIEW-01 Note 3).
  const heroBottom = await page.locator(".hero").evaluate((el) => el.getBoundingClientRect().bottom + scrollY);
  await page.mouse.wheel(0, heroBottom + 100);
  await expect(dock).toBeVisible();
  await expect(dock.locator("a")).toHaveAttribute("href", /\/teslim\/$/);
  await expect(page.locator("#dock-left")).toHaveText(/kaldı|Geç teslim|Kapandı/);
  // A link that is right under the dock gets focus: the page scrolls it clear (WCAG 2.4.11).
  const under = await page.evaluate(async () => {
    const dock = document.getElementById("dock")!;
    const find = () => {
      const top = dock.getBoundingClientRect().top;
      return [...document.querySelectorAll<HTMLElement>("main a, main button")].find((x) => {
        const r = x.getBoundingClientRect(); return r.height > 0 && r.bottom > top + 4 && r.top < innerHeight && !x.closest("#dock");
      });
    };
    let el = find();
    for (let y = scrollY; !el && y < document.body.scrollHeight; y += 40) {
      scrollTo(0, y); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (dock.classList.contains("is-on")) el = find();
    }
    if (!el) return null;
    el.focus({ preventScroll: true });
    return { bottom: el.getBoundingClientRect().bottom, top: document.getElementById("dock")!.getBoundingClientRect().top };
  });
  expect(under, "a focusable element under the dock").not.toBeNull();
  expect(under!.bottom).toBeLessThanOrEqual(under!.top);
  // Tab through the page: no focused element may sit under the dock.
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    const hidden = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null; const d = document.getElementById("dock")!;
      if (!a || d.contains(a) || !d.classList.contains("is-on")) return false;
      return a.getBoundingClientRect().top >= d.getBoundingClientRect().top;
    });
    expect(hidden).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dock).toBeHidden();
});


test("UPDATE-04 §5: hero başlığı ≥1024 px'te iki satır (TR ve EN)", async ({ page }) => {
  for (const w of [1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const rel of ["", "en/"]) {
      await open(page, rel);
      await page.evaluate(() => document.fonts.ready);
      const lines = await page.locator(".hero__title").evaluate((h) => {
        const lh = parseFloat(getComputedStyle(h).lineHeight) || parseFloat(getComputedStyle(h).fontSize) * 0.86;
        return Math.round(h.getBoundingClientRect().height / lh);
      });
      expect(lines, `${rel || "tr"} at ${w}px`).toBe(2);
    }
  }
});

test("UPDATE-04 §1: footer'da isim yok; 'Site Hakkında' bağlantısı İletişim'deki bloğa gider (TR ve EN)", async ({ page }) => {
  for (const [rel, anchor, title, role] of [["", "site-hakkinda", "Site Hakkında", "staj asistanı"], ["en/", "about-this-site", "About This Site", "internship assistant"]] as const) {
    await open(page, rel);
    const footer = page.locator("footer.ftr");
    await expect(footer).not.toContainText("Berat Kubilay Güngez");
    await expect(footer).not.toContainText(/Hazırlayan|Prepared by/);
    const link = footer.locator(`a[href$="#${anchor}"]`);
    await expect(link).toHaveCount(1);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/${rel}iletisim/#${anchor}$`));
    const block = page.locator(`#${anchor}`);
    await expect(block.locator("h2")).toHaveText(title);
    await expect(block).toContainText("Berat Kubilay Güngez");
    await expect(block).toContainText(role);
  }
});

// D-180 (replaces D-178): the menu says "Belgeler" / "Documents", and the institution line is back under the name on desktop;
// the menu stays on one row and a long service name may wrap beside the logo (at most two lines), without a taller header.
test("üst menü: masaüstünde tek satır, marka taşmaz (TR/EN, 1181–1600 px)", async ({ page }) => {
  for (const rel of ["", "en/", "kurallar/", "en/teslim/"]) for (const w of [1181, 1219, 1220, 1240, 1259, 1260, 1281, 1300, 1321, 1366, 1401, 1440, 1600]) {
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, rel);
    const r = await page.evaluate(() => ({
      rows: new Set([...document.querySelector(".hdr__nav ul")!.children].map((l) => Math.round(l.getBoundingClientRect().top))).size,
      brand: document.querySelector(".hdr__service")!.getBoundingClientRect().height,
      row: document.querySelector(".hdr__in")!.getBoundingClientRect().height,
      over: document.querySelector(".hdr__in")!.scrollWidth > document.querySelector(".hdr__in")!.clientWidth + 1,
      inst: (() => { const e = document.querySelector(".hdr__inst")!; const s = getComputedStyle(e); return s.display !== "none" && s.visibility !== "hidden" && e.getBoundingClientRect().width > 0; })(),
    }));
    // Shown wherever it fits on one line (D-180): TR from 1220 px, EN from 1260 px.
    expect(r.inst, `${rel} ${w}px: institution line`).toBe(w >= (rel.startsWith("en/") ? 1260 : 1220));
    expect(r.rows, `${rel} ${w}px: nav rows`).toBe(1);
    expect(r.brand, `${rel} ${w}px: brand name on at most two lines`).toBeLessThan(50);
    expect(r.row, `${rel} ${w}px: header height unchanged`).toBeLessThanOrEqual(76);
    expect(r.over, `${rel} ${w}px: nothing overflows the header`).toBe(false);
    if (!rel.startsWith("en/") || w >= 1320) expect(r.brand, `${rel} ${w}px: brand name on one line`).toBeLessThan(30);
  }
});

test("REVIEW-01 Not 7: footer kompakt (masaüstü ≤ 220 px, telefonda ekranın ≤ 1/3'ü); dev yazı yok; iletişim tek yerde", async ({ page }) => {
  for (const [rel, w, h, max] of [["", 1440, 900, 220], ["en/", 1920, 1080, 220], ["", 768, 1024, 260], ["", 390, 844, 844 / 3], ["en/teslim/", 360, 780, 780 / 3]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await open(page, rel);
    const f = page.locator("footer.ftr");
    const box = (await f.boundingBox())!;
    expect(box.height, `${rel || "/"} @${w}`).toBeLessThanOrEqual(max);
    await expect(f.locator("a[href^='mailto:']")).toHaveCount(1);
    await expect(f).toContainText(/EK-1/);
  }
  await open(page, "");
  await expect(page.locator(".ftr__mark, .sec--contact")).toHaveCount(0);   // giant wordmark and Home contact band gone
});

test("Ana sayfa telefonda: ilk ekranda geri sayım, son tarih ve Belgeleri gönder; pano satırları hemen altta (D-121); masaüstü aynı", async ({ page }) => {
  for (const [rel, w, h] of [["", 390, 844], ["en/", 360, 780]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await open(page, rel);
    // The guarantee covers the page below a settings.yml › duyuru band (D-185): a TA's notice may wrap on a phone.
    // (no band: 0 — locator.boundingBox() would wait for one that is not there)
    const band = await page.evaluate(() => document.querySelector(".duyuru")?.getBoundingClientRect().height ?? 0);
    for (const sel of [".hero__board .board__digits", ".hero__board .board__when", ".hero__cta"]) {
      const b = (await page.locator(sel).boundingBox())!;
      expect(b.y + b.height - band, `${sel} on the first screen below the band (${w}x${h})`).toBeLessThanOrEqual(h);
    }
    await expect(page.locator(".hero__board .board__when")).toContainText(rel ? "Deadline" : "Son teslim");
    await expect(page.locator(".hero__board .board__rows")).toBeHidden();
    await expect(page.locator(".board-below .board__table")).toBeVisible();
    await expect(page.locator(".board-below .board__notes")).toContainText(longDate(rel ? "en" : "tr", DEADLINE_DAY));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "");
  await expect(page.locator(".hero__board .board__rows")).toBeVisible();
  await expect(page.locator(".board-below")).toBeHidden();
  await expect(page.locator(".hero__board .board__when")).toBeHidden();
});

test("REVIEW-02 Not 4: başlık yapısı ve tutarlılık", async ({ page }) => {
  const SMALL = new Set(["ve", "ile", "veya", "için", "of", "and", "or", "the", "for", "to", "in", "a", "an", "with", "by", "on", "·", "&"]);
  const tc = (s: string) => s.split(/\s+/).filter(Boolean).every((w, i) => (i > 0 && SMALL.has(w)) || /^[^\p{L}]*[\p{Lu}\d]/u.test(w));
  const panels: Record<string, number> = {};
  for (const rel of ["", "surec/", "kurallar/", "rapor/", "formlar/", "sss/", "sonuclar/", "iletisim/", "teslim/"]) for (const lang of ["", "en/"]) {
    await open(page, lang + rel);
    const r = await page.evaluate(() => {
      const hs = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")];
      return {
        first: hs[0]?.tagName, h1: document.querySelector("h1")!.textContent!.replace(/\s+/g, " ").trim(),
        dupH1: hs.filter((h) => h.tagName !== "H1" && h.textContent!.trim() === document.querySelector("h1")!.textContent!.trim()).length,
        titles: hs.filter((h) => h.tagName !== "H1" && !h.classList.contains("qa__h")).map((h) => h.textContent!.replace(/\s+/g, " ").trim().replace(/^\d+(\.\d+)*\.?\s*/, "")).filter(Boolean),
        panel: document.querySelectorAll(".ph__panel").length,
      };
    });
    expect(r.first, `${lang}${rel}: the first heading is the page h1 (the brand is not a heading)`).toBe("H1");
    expect(r.dupH1, `${lang}${rel}: no heading repeats the h1`).toBe(0);
    const bad = r.titles.filter((t) => !tc(t) || /[—–]/.test(t));
    expect(bad, `${lang}${rel}: section/box headings in Title Case, no em-dash`).toEqual([]);
    // Numbers are read apart from the text ("1. Uygun …", never "1Uygun …").
    await expect(page.getByRole("heading", { name: /^\d+(\.\d+)*[^\d\s.]/ })).toHaveCount(0);
    panels[lang + rel] = r.panel;
  }
  expect(Object.entries(panels).filter(([, n]) => n > 0).map(([k]) => k).sort()).toEqual(["en/surec/", "surec/"]);   // term summary: Süreç only (Home and Teslim have their own)
  await open(page, "");
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Zorunlu Staj Kılavuzu");
  await open(page, "surec/");
  await expect(page.locator("#sirasinda").locator("xpath=..").locator(".sc__node")).toHaveText(["1", "2", "3", "4"]);
  await open(page, "rapor/");
  // The Turkish descriptors under the English template headings were removed by the maintainer (D-163, undoes D-131).
  await expect(page.locator(".ds__desc")).toHaveCount(0);
  for (const d of ["Yönetici özeti", "Çalışma çizelgesi", "Şirket veya kurum tanıtımı", "Ekler ve destekleyici materyal", "Kaynakça"]) await expect(page.locator("main")).not.toContainText(d);
  await expect(page.getByRole("heading", { name: "2. Executive Summary" })).toBeVisible();
  await open(page, "en/rapor/");
  await expect(page.locator(".ds__desc")).toHaveCount(0);
});

// Live time on static pages, minute precision, no aria-live (DESIGN.md §3):
// the deadline strip chip and the calendar's Bugün marker. The HTML carries
// absolute dates; this only adds "how long" and "where are we now".
import { left, leftText, phaseAt } from "../lib/phase";
import { longDate, trYmd, type Lang } from "../lib/dates";
import { isoYmd, todayOnStrip } from "../lib/calendar-today";
import { ui } from "../i18n/ui";

function updateStrip(now: number) {
  const el = document.querySelector<HTMLElement>("[data-deadline-strip]");
  if (!el) return;
  const lang = (document.documentElement.lang === "en" ? "en" : "tr") as Lang;
  const dl = el.dataset.deadline ? Number(el.dataset.deadline) : null;
  const p = phaseAt(now, dl, Number(el.dataset.grace || 0));
  el.dataset.phase = p.name;
  // The campaign phase for the whole page (D-181): texts with a late-window wording follow it; unlike the strip it
  // never turns "submitted".
  document.documentElement.dataset.phase = p.name;
  const status = el.querySelector<HTMLElement>("[data-status]");
  const chip = el.querySelector<HTMLElement>("[data-chip]");
  const S = ui[lang].strip;
  if (status) status.textContent = `${{ open: S.open, late: S.late, closed: S.closed, unlocked: S.unlocked }[p.name]} · ${el.dataset.term}`;
  if (!chip) return;
  if (p.name === "open") chip.textContent = leftText(lang, left(now, p.deadlineMs!));
  else if (p.name === "late") chip.textContent = `${S.closes}: ${leftText(lang, left(now, p.closesMs!))}`;
  const live = p.name === "open" || p.name === "late";
  chip.toggleAttribute("data-empty", !live);
  chip.toggleAttribute("aria-hidden", !live);
  // Closed / no deadline: nothing to count, so the reserved space collapses once.
  chip.hidden = !live;
}

function updateToday(now: number) {
  document.querySelectorAll<HTMLElement>("[data-today-track]").forEach((track) => {
    const marker = track.querySelector<HTMLElement>("[data-today]");
    const at = todayOnStrip(now, track.dataset.start, track.dataset.end);
    if (!marker || !at) return;
    const out = track.querySelector<HTMLElement>("[data-today-out]");
    if (!at.on) { marker.hidden = true; if (out) showTodayOut(out, at.side, now, track); return; }
    if (out) out.hidden = true;
    // Day precision in Turkey time, centred on today.
    marker.style.setProperty("--x", `${at.x}%`);
    marker.hidden = false;
    placeTodayChip(marker);
    track.dataset.todayReady = "true";
  });
}

// Today before the strip's first day or after its last: the Bugün chip waits at that edge, its caret pointing out of
// the strip (CalendarStrip.astro › [data-today-out]); screen readers hear today's date and the strip's edge date.
function showTodayOut(out: HTMLElement, side: "start" | "end", now: number, track: HTMLElement) {
  const lang = (document.documentElement.lang === "en" ? "en" : "tr") as Lang;
  const edge = isoYmd(side === "start" ? track.dataset.start : track.dataset.end)!;
  const C = ui[lang].cal;
  out.setAttribute("aria-label", (side === "start" ? C.beforeStart : C.afterEnd)(longDate(lang, trYmd(now)), longDate(lang, edge)));
  out.dataset.side = side;
  out.hidden = false;
}

// The Bugün chip sits left of its line; in the strip's first days it would be cut off by the scroll box, so it moves
// to the right of the line there (CalendarStrip.astro › [data-flip]). Measured in px: call after the marker is shown.
function placeTodayChip(marker: HTMLElement) {
  const chip = marker.querySelector<HTMLElement>(".chip");
  marker.toggleAttribute("data-flip", !!chip && marker.offsetLeft < chip.offsetWidth + 8);
}
function placeTodayChips() {
  document.querySelectorAll<HTMLElement>("[data-today]:not([hidden])").forEach(placeTodayChip);
}

function scrollStripToToday() {
  // Phones open the scrollable strip at today, not January (as yearbar.js did).
  document.querySelectorAll<HTMLElement>("[data-strip-scroll]").forEach((sc) => {
    const marker = sc.querySelector<HTMLElement>("[data-today]");
    // After the strip's last day the Bugün chip waits at its right edge: open there. Before its first day, at the start.
    const out = sc.querySelector<HTMLElement>("[data-today-out]");
    if (out && !out.hidden && out.dataset.side === "end") { sc.scrollLeft = sc.scrollWidth; return; }
    if (!marker || marker.hidden || sc.scrollWidth <= sc.clientWidth + 1) return;
    const x = marker.offsetLeft;
    sc.scrollLeft = Math.max(0, x - sc.clientWidth / 3);
  });
}

// After a successful submission the strip stops counting at this student (this page only).
let submitted = false;
document.addEventListener("staj:submitted", () => {
  submitted = true;
  const el = document.querySelector<HTMLElement>("[data-deadline-strip]");
  const chip = el?.querySelector<HTMLElement>("[data-chip]");
  const lang = (document.documentElement.lang === "en" ? "en" : "tr") as Lang;
  if (el) el.dataset.phase = "submitted";
  const status = el?.querySelector<HTMLElement>("[data-status]");
  if (status && el) status.textContent = `${ui[lang].flow.submitted} · ${el.dataset.term}`;
  if (chip) chip.hidden = true;   // nothing left to count for this student
});
function tick() {
  if (submitted) { updateToday(Date.now()); return; } const now = Date.now(); updateStrip(now); updateToday(now); }
tick();
scrollStripToToday();
// The chip's width depends on the web font, and the strip's width (above its 860 px minimum) on the window.
document.fonts?.ready.then(placeTodayChips);
let resizeFrame = 0;
addEventListener("resize", () => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(placeTodayChips); });
// Minute precision: align to the next minute boundary, then every minute.
setTimeout(() => { tick(); setInterval(tick, 60_000); }, 60_000 - (Date.now() % 60_000) + 50);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });

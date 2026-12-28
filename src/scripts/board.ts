// The live half of the departure board (Board.astro): countdown, row status, and the one-time split-flap entrance.
import { left, phaseAt } from "../lib/phase";

/** A row's status while `from` ≤ now < `to` (epoch ms; open-ended when absent). */
export interface RowState { from?: number; to?: number; label: string; live?: boolean }
export interface BoardRow { date: string; dateTime?: string; event: string; info?: string; detail?: string; states?: RowState[] }

export const stateAt = (states: RowState[], now: number) =>
  states.find((s) => (s.from ?? -Infinity) <= now && now < (s.to ?? Infinity));

// --- Split-flap (UPDATE-02 B1): the text cycles through random characters and settles left to right, like a station
// board. Once per page load; never with reduced motion. The real text keeps its box (transparent while the overlay
// flips) and stays in the accessibility tree; the overlay is aria-hidden.
const POOL = "ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ0123456789";
const scramble = (text: string, settled: number) => [...text].map((c, i) =>
  i < settled || /[\s.:·—–\-/()]/.test(c) ? c : POOL[(Math.random() * POOL.length) | 0]).join("");

function flap(el: HTMLElement, delay: number, duration: number) {
  const text = el.textContent!, start = performance.now() + delay;
  const box = document.createElement("span"), real = document.createElement("span"), fx = document.createElement("span");
  box.className = "flap"; real.className = "flap__real"; fx.className = "flap__fx";
  real.textContent = text; fx.setAttribute("aria-hidden", "true");
  box.append(real, fx);
  const step = (now: number) => {
    const t = (now - start) / duration;
    if (t >= 1) { el.textContent = text; return; }
    fx.textContent = scramble(text, Math.max(0, Math.floor(t * text.length)));
    if (!box.isConnected) el.replaceChildren(box);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const SETTLED_MS = 900;   // every flap has settled by then (rows are 70 ms apart)

export function startBoards(): void {
  const boards = [...document.querySelectorAll<HTMLElement>("[data-board]")];
  if (!boards.length) return;
  const pad = (n: number) => String(n).padStart(2, "0");

  const update = () => {
    const now = Date.now();
    for (const board of boards) {
      const p = phaseAt(now, board.dataset.deadline ? Number(board.dataset.deadline) : null, Number(board.dataset.grace));
      board.dataset.phase = p.name;
      const caption = board.querySelector<HTMLElement>("[data-caption]");
      if (caption && p.name === "late") caption.textContent = caption.dataset.late!;
      if (caption && p.name === "closed") caption.textContent = caption.dataset.closed!;
      const digits = board.querySelector<HTMLElement>(".board__digits");
      if (digits) {
        digits.hidden = p.name === "closed";
        const l = left(now, p.name === "late" ? p.closesMs! : p.deadlineMs!);
        for (const el of digits.querySelectorAll<HTMLElement>("[data-digit]")) {
          const v = l[el.dataset.digit as "d" | "h" | "m"], flow = el.querySelector("number-flow");
          if (flow) flow.update(v); else el.textContent = pad(v);
        }
      }
      for (const row of board.querySelectorAll<HTMLElement>("[data-states]")) {
        const s = stateAt(JSON.parse(row.dataset.states!), now), cell = row.querySelector("[data-status]")!;
        row.classList.toggle("is-live", !!s?.live);
        if ((s?.label ?? "") === cell.textContent) continue;
        cell.replaceChildren();
        if (!s) continue;
        const chip = document.createElement("span");
        chip.className = `chip chip--${s.live ? "signal" : "quiet"}`;
        chip.dataset.flap = "";
        chip.textContent = s.label;
        cell.append(chip);
      }
    }
  };

  /** Digits roll from now on (NumberFlow respects prefers-reduced-motion); without it they simply change. */
  const roll = async () => {
    const { default: NumberFlow } = await import("number-flow");
    for (const el of document.querySelectorAll<HTMLElement>("[data-digit]")) {
      const flow = new NumberFlow();
      flow.format = { minimumIntegerDigits: 2 };
      flow.trend = -1;
      const v = Number(el.textContent);
      el.replaceChildren(flow);
      flow.update(v);
    }
  };

  update();
  const flips = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (flips) {
    // The first board only: on phones the rows below the hero stay still.
    boards[0].querySelectorAll<HTMLElement>("[data-digit]").forEach((el) => flap(el, 0, 480));
    boards[0].querySelectorAll("tbody tr").forEach((row, i) => {
      const [date, event, status] = ["td:first-child [data-flap]", "th [data-flap]", "[data-status] [data-flap]"].map((q) => row.querySelector<HTMLElement>(q));
      const at = 60 + i * 70;
      if (date) flap(date, at, 420);
      if (event) flap(event, at + 30, 440);
      if (status) flap(status, at + 80, 300);
    });
  }
  // Nothing may change under a flap: the clock starts once they have settled, then ticks on the minute.
  setTimeout(() => {
    const tick = () => { update(); setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50); };
    tick();
    void roll().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
  }, flips ? SETTLED_MS : 0);
}

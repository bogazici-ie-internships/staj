// The Devlet Katkısı step's state and checks. Kept by Submission.tsx for the whole visit, not by the step's view
// (RefundFields.tsx), so what was typed and its errors outlive a move to another step.
import { useEffect, useRef, useState } from "react";
import { fail } from "../../lib/submission/analytics";
import {
  EMPTY_REFUND, datesOrder, digitsOnly, ibanDigits, isTckn, parseTl, payLooksOff, refundProblems,
  type Flags, type RefundField, type RefundInput, type ValidationCode,
} from "../../lib/submission/contract";
import type { Contract, FlowText, Problem, Step } from "./model";

// The calendar beside the date boxes, in its own chunk (DatePick.tsx): fetched when the Devlet Katkısı step opens.
const loadCalendar = () => import("./DatePick");
type CalendarView = Awaited<ReturnType<typeof loadCalendar>>["default"];

// Devlet Katkısı step: input ids (the error summary links to them) and what each input drops from a pasted value as it is
// typed. The identity numbers and the IBAN lose spaces, dots, dashes and invisible marks; the two counts lose only spaces
// and marks (their "." or "," is read as thousands grouping, contract.ts › countText). Not the amount, not the date boxes.
export const REFUND_ID: Record<RefundField, string> = { tc: "suf-tc", start: "suf-start", end: "suf-end", workdays: "suf-days", company: "suf-company",
  vkn: "suf-vkn", sgk: "suf-sgk", iban: "suf-iban", staff: "suf-staff", pay: "suf-pay" };
const spacesOnly = (s: string) => s.replace(/[\s\p{Cf}]/gu, "");
const CLEAN: Partial<Record<keyof RefundInput, (s: string) => string>> = { tc: digitsOnly, vkn: digitsOnly, sgk: digitsOnly, iban: ibanDigits,
  workdays: spacesOnly, staff: spacesOnly };
export const DATE_KEYS = { start: ["startD", "startM", "startY"], end: ["endD", "endM", "endY"] } as const;
const refundEmpty = (r: RefundInput, f: RefundField) =>
  f === "start" || f === "end" ? DATE_KEYS[f].every((k) => !r[k].trim()) : !r[f].trim();

export type Refund = ReturnType<typeof useRefund>;

export function useRefund({ F, step, flags, contract, markChanged }: { F: FlowText; step: Step; flags: Flags; contract: Contract; markChanged: () => void }) {
  // Devlet Katkısı step: what the student typed, its inline errors (own map, so the Kimlik checks never wipe them),
  // and whether the portal takes these details at all (the GET reply's features.refund capability; an older Code.gs
  // lacks it).
  const [refund, setRefund] = useState<RefundInput>(EMPTY_REFUND);
  const [refundErr, setRefundErr] = useState<Partial<Record<RefundField, string>>>({});
  const [refundOk, setRefundOk] = useState(false);
  // Which date's calendar is open (DatePick.tsx); at most one. Its button is the popover's anchor and gets focus back.
  // The calendar opens only once its chunk is here (never a lazy component that could throw while rendering): a chunk
  // that cannot load (offline, or replaced by a deploy while the page was open) hides the buttons, and the boxes work on
  // their own. calPress: a press on a button has begun, so a box losing focus to it (Safari reports no relatedTarget)
  // is not leaving the date.
  const [calOpen, setCalOpen] = useState<"start" | "end" | null>(null);
  const [CalView, setCalView] = useState<CalendarView | null>(null);
  const [calFailed, setCalFailed] = useState(false);
  const calStartRef = useRef<HTMLButtonElement>(null), calEndRef = useRef<HTMLButtonElement>(null);
  const calPress = useRef<"start" | "end" | null>(null);
  // When it closes, focus goes back to its button, also where the button never had it (Safari does not focus a clicked
  // button; a preview opens the calendar without a click). In an effect: it runs after the popover's own clean-up has
  // taken the page out of `inert`, which a focus() straight from the close handler would still meet.
  const calWas = useRef<"start" | "end" | null>(null);
  useEffect(() => {
    if (calOpen) { calWas.current = calOpen; return; }
    const w = calWas.current;
    calWas.current = null;
    if (w) (w === "start" ? calStartRef : calEndRef).current?.focus();
  }, [calOpen]);
  // The total net pay notice (contract.ts › payLooksOff): raised when the field is left and on "Devam", never while typing
  // (typing only clears it). It never blocks and never changes the payload.
  const [payNote, setPayNote] = useState(false);
  // The situation is ticked but the portal does not take these details (no features.refund: an older Code.gs): the notice
  // shows on Kimlik under the checkbox, on the step and on Kontrol, and Gönder stays disabled. Counted once per page load.
  const refundBlocked = flags.reimbursement && contract === "ready" && !refundOk;
  const refundGateTracked = useRef(false);
  useEffect(() => {
    if (refundBlocked && !refundGateTracked.current) { refundGateTracked.current = true; fail("gate", "refund_unavailable"); }
  }, [refundBlocked]);
  // The calendar's chunk is fetched as the Devlet Katkısı step opens, so "Takvimden seç" opens at once.
  // An open calendar does not outlive its step (Back, the browser's back gesture, a phase change): it would come back by
  // itself, modal, on the next visit.
  useEffect(() => {
    if (step === "katki") loadCalendar().then((m) => setCalView(() => m.default), () => { /* tried again on the first press */ });
    else setCalOpen(null);
  }, [step]);

  // The same checks as the portal (contract.ts › refundProblems). As on Kimlik: typing only clears (or updates) a shown
  // error, leaving a filled-in field marks it, "Devam" lists every problem in the summary.
  // dates_order is one code (one analytics reason) for two relations; the message names the one that fails.
  // tc_invalid likewise: the message follows the nationality chosen, and a 99 number with T.C. chosen points to the choice.
  const refundMsg = (r: RefundInput, f: RefundField, code: ValidationCode) =>
    refundEmpty(r, f) ? (f === "tc" && r.idType === "ykn" ? F.refundEmptyYkn : F.refundEmpty[f])
      : code === "dates_order" && datesOrder(r) === "too_long" ? F.refundInvalid.dates_span
      : code === "tc_invalid" ? (r.idType === "ykn" ? (isTckn(digitsOnly(r.tc)) ? F.refundInvalid.ykn_tc : F.refundInvalid.ykn_invalid)
        : digitsOnly(r.tc).startsWith("99") ? F.refundInvalid.tc_ykn : F.refundInvalid.tc_invalid)
      : F.refundInvalid[code as keyof typeof F.refundInvalid] ?? F.refundEmpty[f];
  function setRefundField(k: keyof RefundInput, raw: string) {
    const clean = CLEAN[k];
    const v = clean ? clean(raw) : raw;
    // A dropped separator must not move the caret to the end (the next digit would land there): the characters kept
    // after the caret stay after it. Set on the input itself, before React writes the cleaned value back.
    const el = document.activeElement;
    if (clean && v !== raw && el instanceof HTMLInputElement && el.value === raw && el.selectionStart != null) {
      const after = (k === "iban" ? digitsOnly : clean)(raw.slice(el.selectionStart)).length;
      const pos = Math.max(0, v.length - after);
      el.value = v;
      el.setSelectionRange(pos, pos);
    }
    commitRefund({ ...refund, [k]: v });
    if (k === "pay" && !payLooksOff(parseTl(v))) setPayNote(false);
  }
  // One state update for a whole change (the calendar fills three boxes at once; three setRefundField calls would each
  // start from the same old value and keep only the last box). A shown error follows the new value.
  function commitRefund(next: RefundInput) {
    markChanged();
    setRefund(next);
    setRefundErr((e) => {
      const shown = Object.keys(e) as RefundField[];
      if (!shown.length) return e;
      const probs = refundProblems(next);
      const out: Partial<Record<RefundField, string>> = {};
      for (const f of shown) { const p = probs.find((x) => x.field === f); if (p) out[f] = refundMsg(next, f, p.code); }
      return out;
    });
  }
  function blurRefund(f: RefundField, r: RefundInput = refund) {
    if (f === "pay") setPayNote(payLooksOff(parseTl(r.pay)));
    if (refundEmpty(r, f)) return;
    const p = refundProblems(r).find((x) => x.field === f);
    if (p) setRefundErr((e) => ({ ...e, [f]: refundMsg(r, f, p.code) }));
  }
  // A day picked in the calendar: all three boxes at once, then checked as if the group had been left.
  function pickRefundDate(w: "start" | "end", y: number, m: number, d: number) {
    const [dK, mK, yK] = DATE_KEYS[w];
    const next = { ...refund, [dK]: String(d), [mK]: String(m), [yK]: String(y) };
    commitRefund(next);
    closeCalendar();
    blurRefund(w, next);
  }
  // Opened by its button (or a preview): at once when the chunk is here (fetched as the step opened, the usual case).
  // Still on its way (a slow network): it opens when it arrives only if the student has not moved on to another field
  // meanwhile; focus still in this date (a box, the button; a tap in Safari leaves it in the box) is not moving on.
  function openCalendar(w: "start" | "end") {
    if (CalView) { setCalOpen(w); calPress.current = null; return; }
    const btn = (w === "start" ? calStartRef : calEndRef).current;
    loadCalendar().then((m) => {
      setCalView(() => m.default);
      const a = document.activeElement;
      if (a == null || a === document.body || btn?.closest("fieldset")?.contains(a)) setCalOpen(w);
      calPress.current = null;          // from here a box losing focus has a relatedTarget (the calendar) or is leaving
    }, () => {
      calPress.current = null;
      setCalFailed(true);
      document.getElementById(REFUND_ID[w])?.focus();
    });
  }
  // Closed by a pick, Escape or a click outside: focus goes back to its button (the effect beside calOpen).
  function closeCalendar() { setCalOpen(null); }
  /** Every problem of the step, also shown on its fields. */
  function problems(): Problem[] {
    const e: Partial<Record<RefundField, string>> = {};
    const out = refundProblems(refund).map(({ field, code }) => {
      const msg = refundMsg(refund, field, code);
      e[field] = msg;
      return { id: REFUND_ID[field], msg, code };
    });
    setRefundErr(e);
    return out;
  }
  const checkPay = () => setPayNote(payLooksOff(parseTl(refund.pay)));
  /** Starts the step over: with a draft's details, or empty. */
  function reset(to: RefundInput = EMPTY_REFUND) { setRefund(to); setRefundErr({}); setPayNote(false); }

  return { refund, refundErr, refundOk, setRefundOk, refundBlocked, payNote, refundMsg, setRefundField, commitRefund, blurRefund, problems, checkPay, reset,
    setRefund, setRefundErr, calOpen, CalView, calFailed, calStartRef, calEndRef, calPress, openCalendar, closeCalendar, pickRefundDate };
}

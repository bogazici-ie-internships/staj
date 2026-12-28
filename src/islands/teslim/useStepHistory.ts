// Moving between the flow's screens, with the browser's back and forward buttons.
import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { refundProblems, type Flags, type RefundInput } from "../../lib/submission/contract";
import { FLOW_STEPS, type Receipt, type Step } from "./model";

export function useStepHistory({ step, setStepState, setSummary, flags, refund, receipt, uploading, headingRef }: {
  step: Step; setStepState: Dispatch<SetStateAction<Step>>; setSummary: Dispatch<SetStateAction<{ id: string; msg: string }[]>>;
  flags: Flags; refund: RefundInput; receipt: Receipt | null; uploading: RefObject<boolean>; headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const flagsRef = useRef(flags), stepRef = useRef(step), refundRef = useRef(refund);
  flagsRef.current = flags; stepRef.current = step; refundRef.current = refund;
  // This page's position in the tab's history: every entry carries its own `n` (0 = the entry the page opened on), so
  // a popstate knows whether it went forward or back.
  const histPos = useRef(0);

  /** Opens a screen. With `focusId` (Kontrol › Değiştir on a field deep in a long step) that field gets the focus and is
   *  brought to the middle of the screen, instead of the heading and the top of the form. */
  const goto = useCallback((s: Step, push = true, focusId?: string) => {
    setStepState(s);
    setSummary([]);
    if (push && typeof history !== "undefined") { histPos.current += 1; history.pushState({ sufStep: s, n: histPos.current }, ""); }
    requestAnimationFrame(() => {
      const field = focusId ? document.getElementById(focusId) : null;
      if (field) {
        field.focus({ preventScroll: true });
        field.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        return;
      }
      headingRef.current?.focus({ preventScroll: true });
      document.getElementById("sufForm")?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  }, []);

  // Back/forward buttons move between screens without changing the URL (no extra Umami pageviews).
  useEffect(() => {
    if (typeof history.state?.n === "number") histPos.current = history.state.n;   // a reload keeps the entry's place
    history.replaceState({ sufStep: "hazirlik", n: histPos.current }, "");
    const onPop = (e: PopStateEvent) => {
      const s = (e.state?.sufStep as Step | undefined) ?? "hazirlik";
      const n = typeof e.state?.n === "number" ? (e.state.n as number) : null;
      const back = n !== null && n < histPos.current;
      if (n !== null) histPos.current = n;
      if (uploading.current || receipt) return;
      // Refs: this listener is not renewed. The Devlet Katkısı step exists only while the situation is ticked, and
      // Belgeler / Kontrol come after it: an entry for them while it has not been passed (the situation was ticked after
      // those screens were seen) would show it as done and make the Back label name a screen Back does not open.
      const staleKatki = s === "katki" && !flagsRef.current.reimbursement;
      const skipsKatki = flagsRef.current.reimbursement && (s === "belgeler" || s === "kontrol") && refundProblems(refundRef.current).length > 0;
      // Going back, such an entry (or a second entry for the screen on show, left by the replacements below) is passed
      // over, so a Back press never stops on a skipped screen or on the screen already shown.
      if (back && n! > 0 && (staleKatki || skipsKatki || (s === stepRef.current && (FLOW_STEPS as Step[]).includes(s)))) { history.back(); return; }
      // Going forward: a stale Devlet Katkısı entry keeps the screen as it is and becomes that screen's entry; one that
      // skips the step opens the step instead and becomes its entry.
      if (staleKatki) { history.replaceState({ sufStep: stepRef.current, n: histPos.current }, ""); return; }
      if (skipsKatki) { history.replaceState({ sufStep: "katki", n: histPos.current }, ""); goto("katki", false); return; }
      if (s === "hazirlik" || (FLOW_STEPS as Step[]).includes(s)) goto(s, false);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [goto, receipt]);

  return { goto, histPos };
}

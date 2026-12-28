// The flow's clock: the submission phase (open, late, closed) as it is now.
import { useEffect, useState } from "react";
import { phaseAt, type Phase } from "../../lib/phase";

export function useClock(deadlineMs: number | null, graceDays: number) {
  const [now, setNow] = useState<number | null>(null);
  const phase: Phase | null = now == null ? null : phaseAt(now, deadlineMs, graceDays);
  // Clock: now on mount, every 30 s (as submit.js), and when the tab comes back.
  useEffect(() => {
    setNow(Date.now());
    const iv = setInterval(() => setNow(Date.now()), 30_000);
    const vis = () => { if (!document.hidden) setNow(Date.now()); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return { now, setNow, phase };
}

// Runs `run` only after the browser has reported its first contentful paint, then when idle: the server-rendered HTML
// is complete and readable, so nothing visible waits on this JS and it never races the first paint. Fallback: 2 s.
// eager (Teslim, UPDATE-03 §4.5): right after the first paint, without waiting for idle.
export function afterPaint(run: () => void, eager = false): void {
  let started = false;
  const go = () => {
    if (started) return; started = true;
    if (eager) run();
    else if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 800 });
    else setTimeout(run, 30);
  };
  try {
    const po = new PerformanceObserver((list) => {
      if (list.getEntries().some((e) => e.name === "first-contentful-paint")) { po.disconnect(); go(); }
    });
    po.observe({ type: "paint", buffered: true });
  } catch { /* no PerformanceObserver: fall through to the timer */ }
  setTimeout(go, 2000);
}

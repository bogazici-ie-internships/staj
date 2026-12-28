// Teslim kurtarma (UPDATE-06 Phase 2b, D-91): an unfinished flow saved on this device (lib/submission/draft.ts).
import { useEffect, useRef, useState } from "react";
import { phaseAt } from "../../lib/phase";
import type { DocKey, Flags, RefundInput } from "../../lib/submission/contract";
import { loadDraft, saveDraft, type Draft } from "../../lib/submission/draft";
import { FLOW_STEPS, type Picked, type Receipt, type Step } from "./model";
import { previewParam } from "./previewParam";

export function useDraft({ campaignId, deadlineMs, graceDays, step, receipt, name, sid, email, flags, picked, refund }: {
  campaignId: string; deadlineMs: number | null; graceDays: number; step: Step; receipt: Receipt | null;
  name: string; sid: string; email: string; flags: Flags; picked: Partial<Record<DocKey, Picked>>; refund: RefundInput;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const previewMode = useRef(false);
  // Teslim kurtarma: offer an unfinished flow saved on this device (not in the local preview mode).
  useEffect(() => {
    previewMode.current = previewParam() !== null;
    if (previewMode.current || phaseAt(Date.now(), deadlineMs, graceDays).name === "closed") return;
    loadDraft(campaignId).then((d) => { if (d) setDraft(d); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ...and keep the current one while the student works (after "Başla", until the receipt).
  useEffect(() => {
    if (previewMode.current || receipt || !(FLOW_STEPS as Step[]).includes(step)) return;
    const id = setTimeout(() => {
      const files = Object.fromEntries(Object.entries(picked).map(([k, v]) => [k, v!.file]));
      saveDraft({ campaignId, savedAt: Date.now(), name, sid, email, flags, files, ...(flags.reimbursement ? { refund } : {}) });
    }, 400);
    return () => clearTimeout(id);
  }, [name, sid, email, flags, picked, refund, step, receipt, campaignId]);

  return { draft, setDraft };
}

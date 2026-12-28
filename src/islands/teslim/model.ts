// What the parts of the submission flow share: its texts, steps and state types (Submission.tsx).
import type { IconName } from "../../icons/set";
import type { ui } from "../../i18n/ui";
import type { Lang } from "../../lib/dates";
import type { Preview } from "../../lib/pdf-preview";
import type { DocKey, Flags, RefundField, RefundPayload, ServerTextKey, SitFlag, ValidationCode } from "../../lib/submission/contract";

// Document-type icons (D-44): always beside the document name, never instead of it.
export const DOC_ICON: Record<DocKey, IconName> = { rapor: "book-open-text", sicil: "stamp", anketi: "clipboard-list", cumartesi: "calendar-days", dekont: "receipt", ek1: "shield-check" };

type L2 = string;
export interface TeslimText {
  docs: Record<DocKey, L2>;
  situations: Record<SitFlag, { label: L2; hint: L2; when: L2 }>;
  prep: { eyebrow: L2; title: L2; lead: L2; deadline: L2; lateRule: L2; required: L2; situational: L2; multiple: L2; limits: L2;
    exceptionsTitle: L2; exceptions: L2[]; ek1Note: L2; start: L2; forms: L2; refundInfo: L2; refundShort: L2; dekontShort: L2; ek1Short: L2;
  };
  steps: Record<FlowStep, L2>; stepOf: L2; back: L2; next: L2;
  refund: { title: L2; lead: L2; privacy: { title: L2; text: L2 }; groups: Record<"personal" | "internship" | "company" | "pay", L2>;
    idType: { legend: L2; tc: L2; ykn: L2 }; ykn: { label: L2; hint: L2 };
    fields: Record<RefundField, { label: L2; hint: L2 }>; date: { day: L2; month: L2; year: L2; pick: L2; entered: L2 }; currency: L2;
    receipt: { title: L2; company: L2; vkn: L2; maskNote: L2; unsaved: L2; unsavedPrint: L2 };
  };
  identity: Record<string, L2>;
  documents: Record<string, L2>;
  review: { title: L2; you: L2; situations: L2; none: L2; files: L2; change: L2; declaration: L2; declarationRefund: L2; submit: L2; captcha: L2 };
  receipt: { title: L2; reference: L2; referenceHint: L2; received: L2; term: L2; status: L2; docs: L2;
    download: L2; downloadHint: L2; nextTitle: L2; next: L2[]; ek1: L2; print: L2; zone: L2; printFoot: L2 };
  recovery: { found: L2; restore: L2; discard: L2; notice: L2; discarded: L2 };
  serverErrors: Record<ServerTextKey, L2>;
}
/** The flow's messages in the page's language (i18n/ui.ts), and inline markdown in that language. */
export type FlowText = (typeof ui)[Lang]["flow"];
export type Md = (s: string, v?: Record<string, string | number>) => string;
export interface Problem { id: string; msg: string; code: ValidationCode }

/** The steps that count ("Adım n / N"): katki only with the reimbursement situation. */
export type FlowStep = "kimlik" | "katki" | "belgeler" | "kontrol";
export type Step = "hazirlik" | FlowStep | "makbuz" | "closed";
export type Contract = "checking" | "ready" | "failed";
export interface Picked { file: File; preview?: Preview | null }
export interface Receipt { submissionId: string; at: number | null; lateDays: number | null; keys: DocKey[]; files: Record<string, File | { name: string; size: number }>;
  /** The Devlet Katkısı details as sent (masked when shown). */ refund?: RefundPayload;
  /** Sent, but the success reply did not confirm the Geri Ödeme row (no refundSaved: true). */ refundUnsaved?: boolean;
  /** The identity number sent is a Yabancı Kimlik No (the nationality chosen; never in the payload). */ refundYkn?: boolean }
export const FLOW_STEPS: FlowStep[] = ["kimlik", "katki", "belgeler", "kontrol"];
export const visibleSteps = (f: Flags): FlowStep[] => FLOW_STEPS.filter((s) => s !== "katki" || f.reimbursement);

export type Upload = { stage: "idle" } | { stage: "preparing"; n: number; total: number } | { stage: "sending"; total: number } | { stage: "error"; message: string; network: boolean; html?: string; waitUntil?: number };

export const SIT_FLAGS: SitFlag[] = ["saturday", "reimbursement"];

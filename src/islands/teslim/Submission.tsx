// Teslim — ONE submission in five client-side screens (DESIGN.md §6):
//   hazirlik → kimlik → belgeler → kontrol → makbuz   (+ closed)
// plus a sixth, Devlet Katkısı (katki), between kimlik and belgeler only when the company claims the government
// contribution (flags.reimbursement). Everything that counts steps reads visibleSteps(flags).
// The network/analytics contract is frozen (src/lib/submission/contract.ts,
// golden-tested in tests/e2e/contract.spec.ts). Behaviour carried over from
// docs/assets/submit.js: phase re-checked every 30 s and at submit, requestId
// reused for a retry of the same submission and renewed after any change,
// contract cache in sessionStorage (10 min), 15 s / 180 s timeouts, receipt
// time and lateness from the server only, beforeunload only while sending.
//
// This file holds the flow itself: identity, documents, the contract gate and sending. Beside it: useRefund.ts and
// RefundFields.tsx (Devlet Katkısı), useClock.ts, useStepHistory.ts, useDraft.ts, ReceiptScreen.tsx, parts.tsx,
// model.ts (shared types) and preview.ts (?preview= screens, never downloaded by students).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, FieldError, Input, Label, Meter, ProgressBar, Text, TextField } from "react-aria-components";
import { ui, formatSize } from "../../i18n/ui";
import { Icon } from "../../icons/Icon";
import { longDateTime, type Lang } from "../../lib/dates";
import { md } from "../../lib/inline-md";
import { pagePath } from "../../lib/paths";
import { left, leftText, phaseAt } from "../../lib/phase";
import { fail, track } from "../../lib/submission/analytics";
import {
  CONTRACT_CACHE_TTL_MS, CONTRACT_TIMEOUT_MS, DEDUP_SEC, MAX_MB, MAX_TOTAL_MB, MB, UPLOAD_TIMEOUT_MS,
  EMPTY_REFUND, buildPayload, checkEmail, checkFile, checkName, checkSid, contractCacheKey, createRequestId, isNetworkError, normalizeRefund,
  refundProblems, requiredDocs, sameContract, serverCode, serverError, serverVars, titleCaseName,
  type Campaign, type DocKey, type Flags, type ServerError, type SitFlag, type ValidationCode,
} from "../../lib/submission/contract";
import { clearDraft, restoreRefund } from "../../lib/submission/draft";
import { portalFor, type Portal } from "../../lib/submission/portal";
import { DOC_ICON, SIT_FLAGS, visibleSteps, type Contract, type FlowStep, type Picked, type Problem, type Receipt, type Step, type TeslimText, type Upload } from "./model";
import { Html, ReviewRow, Slot, keepFocusOnPress } from "./parts";
import { previewParam } from "./previewParam";
import { ReceiptScreen } from "./ReceiptScreen";
import { RefundFields, RefundReview } from "./RefundFields";
import { useClock } from "./useClock";
import { useDraft } from "./useDraft";
import { REFUND_ID, useRefund } from "./useRefund";
import { useStepHistory } from "./useStepHistory";

export type { FlowStep, TeslimText } from "./model";

interface Props {
  lang: Lang; text: TeslimText; campaign: Campaign; portalUrl: string; recaptchaSiteKey: string;
  termDisplay: string; deadlineMs: number | null; graceDays: number;
}

function readB64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

export default function Submission(props: Props) {
  const { lang, text, campaign, portalUrl, recaptchaSiteKey, termDisplay, deadlineMs, graceDays } = props;
  const F = ui[lang].flow;
  const M = (s: string, v: Record<string, string | number> = {}) => md(s, lang, v);
  // REVIEW-04 Note 1 (D-137): a known server refusal in the site's own words (teslim.yaml › serverErrors); the
  // duplicate-submission guard also locks "Tekrar dene" for DEDUP_SEC seconds (D-138).
  const serverFailure = (se: ServerError): Upload => {
    const vars = serverVars(se, se.doc ? text.docs[se.doc as DocKey] : undefined);
    const src = text.serverErrors[se.key];
    return { stage: "error", network: false, message: src, html: src.split(/\n\n+/).map((x) => `<p>${M(x, vars)}</p>`).join(""),
      waitUntil: se.key === "rate_limited" ? Date.now() + DEDUP_SEC * 1000 : undefined };
  };

  // --- clock / phase ----------------------------------------------------------
  const { now, setNow, phase } = useClock(deadlineMs, graceDays);
  const isLate = phase?.name === "late";
  const deadlineText = deadlineMs != null ? longDateTime(lang, deadlineMs) : "";
  const closesText = deadlineMs != null ? longDateTime(lang, deadlineMs + graceDays * 86_400_000) : "";
  // D-181 (RELEASE-CHECK R-08): the connection-error advice names the late window's end once the deadline has passed.
  const networkMsg = () => (phaseAt(Date.now(), deadlineMs, graceDays).name === "late" ? F.errNetworkLate(closesText) : F.errNetwork);

  // --- state ------------------------------------------------------------------
  const [step, setStepState] = useState<Step>("hazirlik");
  const [name, setName] = useState(""); const [sid, setSid] = useState(""); const [email, setEmail] = useState("");
  const [hp, setHp] = useState("");
  const [flags, setFlags] = useState<Flags>({ saturday: false, reimbursement: false });
  const [ack, setAck] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [summary, setSummary] = useState<{ id: string; msg: string }[]>([]);
  const [picked, setPicked] = useState<Partial<Record<DocKey, Picked>>>({});
  const [slotErr, setSlotErr] = useState<Partial<Record<DocKey, { msg: string; fix?: string }>>>({});
  const [contract, setContract] = useState<Contract>("checking");
  const [gate, setGate] = useState<{ msg: string; retry: boolean } | null>(null);
  const [upload, setUpload] = useState<Upload>({ stage: "idle" });
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [announce, setAnnounce] = useState("");
  // UPDATE-03 §4.5: the server HTML must not look usable before React is attached. Until the first
  // effect runs, the flow is inert (no focus, no clicks) and its controls are drawn disabled (teslim.css).
  // A preview stays so until its own state is in place (the contract effect below).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => { if (previewParam() === null) setHydrated(true); }, []);
  const formKey = useRef("");
  const portal = useRef<Portal | null>(null);
  const requestId = useRef(""); const dirty = useRef(false);
  const started = useRef(false); const closedTracked = useRef(false);
  const uploading = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const markChanged = () => { dirty.current = true; };
  // The Devlet Katkısı step's details, and whether the portal takes them (useRefund.ts).
  const rf = useRefund({ F, step, flags, contract, markChanged });
  const { refundBlocked, setRefundOk } = rf;
  const { goto, histPos } = useStepHistory({ step, setStepState, setSummary, flags, refund: rf.refund, receipt, uploading, headingRef });

  useEffect(() => {
    if (phase?.name === "closed" && !uploading.current && step !== "makbuz" && step !== "closed") {
      setStepState("closed");
      if (!closedTracked.current) { closedTracked.current = true; fail("closed", "closed"); }
    }
  }, [phase?.name, step]);

  // Mirror the contract state on the wrapper (tests and CSS read it).
  useEffect(() => { const w = document.getElementById("sufForm"); if (w) w.dataset.contract = contract; }, [contract]);
  // ...and the government-contribution situation: the side panel's step list shows its Devlet Katkısı item
  // (TeslimPage.astro reads #sufForm[data-reimbursement]).
  useEffect(() => { document.getElementById("sufForm")?.toggleAttribute("data-reimbursement", flags.reimbursement); }, [flags.reimbursement]);
  // The page header and the troubleshooting list step aside on the receipt (CSS reads data-step),
  // and the deadline strip stops counting at a student who has just submitted.
  useEffect(() => {
    const w = document.getElementById("sufForm"); if (w) w.dataset.step = step;
    if (step === "makbuz") document.dispatchEvent(new CustomEvent("staj:submitted"));
  }, [step]);
  // Elapsed seconds while the single upload request is on its way (honest, not a fake percentage).
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (upload.stage !== "sending") { setElapsed(0); return; }
    const t0 = Date.now();
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [upload.stage]);
  const sending = upload.stage === "preparing" || upload.stage === "sending";
  // Retry countdown after the duplicate-submission guard: "Tekrar dene (3)" → "Tekrar dene" (D-138).
  const waitUntil = upload.stage === "error" ? upload.waitUntil : undefined;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!waitUntil) return;
    const iv = setInterval(() => { setTick((t) => t + 1); if (Date.now() >= waitUntil) clearInterval(iv); }, 250);
    return () => clearInterval(iv);
  }, [waitUntil]);
  const waitLeft = waitUntil ? Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000)) : 0;

  // --- contract gate ------------------------------------------------------------
  const contractFailure = useCallback((msg: string, retry: boolean) => {
    fail("gate", msg === F.gateMismatch ? "mismatch" : msg === F.gateUnreachable ? "unreachable" : "unavailable");
    setContract("failed"); setGate({ msg, retry });
    try { sessionStorage.removeItem(contractCacheKey(campaign)); } catch { /* */ }
  }, [F, campaign]);

  const checking = useRef(false);
  const checkContract = useCallback(async () => {
    if (checking.current || !portal.current) return;
    checking.current = true;
    setGate(null);
    setContract((c) => (c === "ready" ? c : "checking"));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CONTRACT_TIMEOUT_MS);
    try {
      const res = await portal.current.getContract(ctrl.signal);
      if (!res.ok) throw new Error(F.errServer(res.status));
      const remote = await res.json();
      clearTimeout(timer);
      if (!sameContract(remote, campaign)) { contractFailure(F.gateMismatch, true); return; }
      setRefundOk((remote as { features?: { refund?: unknown } } | null)?.features?.refund === 1);
      setContract("ready");
      try { sessionStorage.setItem(contractCacheKey(campaign), JSON.stringify({ checkedAt: Date.now(), response: remote })); } catch { /* */ }
    } catch {
      clearTimeout(timer);
      contractFailure(F.gateUnreachable, true);
    } finally { checking.current = false; }
  }, [F, campaign, contractFailure]);

  useEffect(() => {
    formKey.current = document.getElementById("sufForm")?.dataset.formKey || "";
    const closedNow = phaseAt(Date.now(), deadlineMs, graceDays).name === "closed";
    // Previews of later screens for review (tests/states/states.ts): localhost, or a LAN address on review builds.
    // Closed: only a receipt can still be on screen (as when the period ends after submitting); every other
    // step falls through to the closed screen, exactly as the live flow does.
    const preview = previewParam();
    if (preview) {
      if (closedNow && preview !== "done") { setHydrated(true); return; }
      import("./preview").then(({ runPreview }) => {
        runPreview(preview, { lib: { EMPTY_REFUND, normalizeRefund, refundProblems, serverError, REFUND_ID }, F, campaign, deadlineMs, graceDays, rf, networkMsg, serverFailure, setContract, setName, setSid, setEmail, setAck, setDraft,
          setStepState, setErrors, setSummary, setGate, setFlags, setPicked, setSlotErr, setUpload, setReceipt });
        setHydrated(true);
      });
      return;
    }
    if (closedNow) return;
    if (!portalUrl || !formKey.current) { contractFailure(F.unavailable, false); return; }
    let cancelled = false;
    (async () => {
      portal.current = await portalFor(portalUrl, campaign);
      if (cancelled) return;
      try {
        const raw = sessionStorage.getItem(contractCacheKey(campaign));
        const cached = raw ? JSON.parse(raw) : null;
        if (cached && Date.now() - Number(cached.checkedAt) <= CONTRACT_CACHE_TTL_MS && sameContract(cached.response, campaign)) {
          setRefundOk(cached.response?.features?.refund === 1); setContract("ready");
        }
        else if (raw) sessionStorage.removeItem(contractCacheKey(campaign));
      } catch { /* */ }
      if (recaptchaSiteKey && !document.getElementById("suf-recaptcha-script")) {
        const s = document.createElement("script");
        s.id = "suf-recaptcha-script"; s.async = true; s.defer = true;
        s.src = "https://www.google.com/recaptcha/api.js?render=" + encodeURIComponent(recaptchaSiteKey);
        s.onerror = () => setUpload({ stage: "error", message: F.errCaptchaLoad, network: false });
        document.head.appendChild(s);
      }
      checkContract();
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An unfinished flow is offered on Hazırlık and kept while the student works.
  const { draft, setDraft } = useDraft({ campaignId: campaign.campaignId, deadlineMs, graceDays, step, receipt, name, sid, email, flags, picked, refund: rf.refund });

  // Warn before leaving ONLY while files are on their way (duplicate-submission guard).
  useEffect(() => {
    const h = (ev: BeforeUnloadEvent) => { if (!uploading.current) return; ev.preventDefault(); ev.returnValue = ""; return ""; };
    addEventListener("beforeunload", h);
    return () => removeEventListener("beforeunload", h);
  }, []);

  // A file dropped next to a slot must not navigate the tab to the PDF.
  useEffect(() => {
    const h = (ev: DragEvent) => { if (!(ev.target as Element)?.closest?.("[data-slot]")) ev.preventDefault(); };
    document.addEventListener("dragover", h); document.addEventListener("drop", h);
    return () => { document.removeEventListener("dragover", h); document.removeEventListener("drop", h); };
  }, []);

  // --- derived ----------------------------------------------------------------
  const slots = useMemo(() => requiredDocs(flags), [flags]);
  const sentKeys = slots.map((s) => s.key).filter((k) => picked[k]);
  const totalBytes = sentKeys.reduce((a, k) => a + picked[k]!.file.size, 0);
  const totalMb = totalBytes / MB;

  // --- validation per screen ----------------------------------------------------
  function showProblems(list: Problem[]) {
    fail("validation", list[0].code);
    setSummary(list.map(({ id, msg }) => ({ id, msg })));
    requestAnimationFrame(() => summaryRef.current?.focus());
  }

  function identityProblems(lateNow: boolean) {
    const out: Problem[] = [];
    const e: Record<string, string> = {};
    if (checkName(name)) { e.name = F.errName; out.push({ id: "suf-name", msg: F.errName, code: "required_fields" }); }
    const s = checkSid(sid);
    if (s) { const m = s === "required_fields" ? F.errSidRequired : F.errSid; e.sid = m; out.push({ id: "suf-sid", msg: m, code: s }); }
    const em = checkEmail(email);
    if (em) { const m = em === "required_fields" ? F.errEmailRequired : em === "email_invalid" ? F.errEmailInvalid : F.errEmailDomain; e.email = m; out.push({ id: "suf-email", msg: m, code: em }); }
    if (lateNow && !ack) { e.ack = F.errAck; out.push({ id: "suf-ack", msg: F.errAck, code: "late_ack" }); }
    setErrors(e);
    return out;
  }

  function nextFromIdentity() {
    const p = phaseAt(Date.now(), deadlineMs, graceDays); setNow(Date.now());
    const problems = identityProblems(p.name === "late");
    if (problems.length) return showProblems(problems);
    goto(flags.reimbursement ? "katki" : "belgeler");
  }

  // --- Devlet Katkısı step -------------------------------------------------------
  function nextFromKatki() {
    rf.checkPay();
    const problems = rf.problems();
    if (problems.length) return showProblems(problems);
    goto("belgeler");
  }

  function documentProblems() {
    const out: Problem[] = [];
    const se: Partial<Record<DocKey, { msg: string; fix?: string }>> = { ...slotErr };
    for (const s of slots) {
      if (!picked[s.key]) {
        se[s.key] = { msg: F.errFileMissing };
        out.push({ id: `suf-slot-${s.key}`, msg: `${text.docs[s.key]}: ${F.errFileMissing}`, code: s.situational ? "missing_situational" : "missing_required" });
      }
    }
    setSlotErr(se);
    return out;
  }
  function nextFromDocuments() {
    const problems = documentProblems();
    if (problems.length) return showProblems(problems);
    if (totalBytes > MAX_TOTAL_MB * MB) return showProblems([{ id: "suf-total", msg: F.errTotal(MAX_TOTAL_MB), code: "total_size" }]);
    goto("kontrol");
  }

  // --- recovery ---------------------------------------------------------------
  async function restoreDraft() {
    const d = draft; if (!d) return;
    setDraft(null);
    setName(d.name); setSid(d.sid); setEmail(d.email); setFlags(d.flags);
    rf.reset(d.flags.reimbursement ? restoreRefund(d.refund) : undefined);
    goto("kimlik");
    // Files go through the normal checks again (PDF signature, size, preview).
    for (const [k, f] of Object.entries(d.files)) if (f) await choose(k as DocKey, f);
  }
  function discardDraft() {
    clearDraft();
    setDraft(null);
    setName(""); setSid(""); setEmail(""); setFlags({ saturday: false, reimbursement: false }); setPicked({}); setSlotErr({}); setErrors({});
    rf.reset();
    setAnnounce(text.recovery.discarded);
    if (step !== "hazirlik") goto("hazirlik");
  }

  // --- files ------------------------------------------------------------------
  async function choose(key: DocKey, file: File | undefined) {
    if (!file || uploading.current) return;
    const res = await checkFile(key, file);
    if (res !== "ok") {
      fail("file", res, key);
      setPicked((p) => { if (p[key]) markChanged(); const n = { ...p }; delete n[key]; return n; });
      setSlotErr((e) => ({ ...e, [key]: res === "not_pdf"
        ? { msg: F.errNotPdf(file.name), fix: F.fixNotPdf }
        : { msg: F.errTooLarge(file.name, MAX_MB[key]), fix: F.fixTooLarge } }));
      return;
    }
    if (!started.current) { started.current = true; track("submit_start", { term: campaign.term, late: phaseAt(Date.now(), deadlineMs, graceDays).name === "late" }); }
    markChanged();
    setPicked((p) => ({ ...p, [key]: { file } }));
    setSlotErr((e) => { const n = { ...e }; delete n[key]; return n; });
    setSummary((s) => s.filter((x) => x.id !== `suf-slot-${key}`));
    setAnnounce(F.added(text.docs[key]));
    import("../../lib/pdf-preview").then(({ previewPdf }) => previewPdf(file)).then((preview) =>
      setPicked((p) => (p[key]?.file === file ? { ...p, [key]: { file, preview } } : p)));
  }
  function removeFile(key: DocKey) {
    setPicked((p) => { if (p[key]) markChanged(); const n = { ...p }; delete n[key]; return n; });
    setAnnounce(F.removed(text.docs[key]));
  }
  function toggleFlag(f: SitFlag, on: boolean) {
    markChanged();
    setFlags((x) => ({ ...x, [f]: on }));
    // Un-ticking a situation drops its files from the submission (as submit.js clearKey)...
    if (!on) setPicked((p) => { const n = { ...p }; for (const k of requiredDocs({ saturday: f === "saturday", reimbursement: f === "reimbursement" })) if (k.situational) delete n[k.key]; return n; });
    // ...and the government contribution's details too: the step disappears and nothing of it is sent or kept.
    if (!on && f === "reimbursement") rf.reset();
  }

  // --- submit -----------------------------------------------------------------
  function getRecaptchaToken(): Promise<string> {
    if (!recaptchaSiteKey) return Promise.resolve("");
    const g = (window as unknown as { grecaptcha?: { ready: (f: () => void) => void; execute: (k: string, o: object) => Promise<string> } }).grecaptcha;
    if (!g || typeof g.execute !== "function") return Promise.reject(new Error(F.errCaptchaLoad));
    return new Promise((resolve, reject) => g.ready(() => g.execute(recaptchaSiteKey, { action: "submit" }).then(resolve, () => reject(new Error(F.errCaptcha)))));
  }

  async function submit() {
    if (uploading.current) return;   // no double submit
    const t0 = Date.now();
    const p = phaseAt(t0, deadlineMs, graceDays); setNow(t0);
    const block = (code: ValidationCode, message: string, html?: string) => {
      fail("validation", code); setUpload({ stage: "error", message, network: false, ...(html ? { html } : {}) });
    };
    if (p.name === "closed") { block("closed", F.errClosed); return; }
    if (p.name === "late" && !ack) { setErrors((e) => ({ ...e, ack: F.errAck })); showProblems([{ id: "suf-ack", msg: F.errAck, code: "late_ack" }]); return; }
    // Devlet Katkısı checked again: the browser's back/forward buttons can reach Kontrol without passing the step.
    if (flags.reimbursement) {
      const problems = rf.problems();
      if (problems.length) { goto("katki"); showProblems(problems); return; }
    }
    if (!portalUrl || !formKey.current) { block("unavailable", F.unavailable); return; }
    if (contract !== "ready") { block("not_verified", F.errNotVerified); return; }
    // A portal that does not announce features.refund would drop these details. Gönder is disabled then (refundBlocked);
    // this still holds the submission back, with no second analytics event (gate › refund_unavailable is already counted).
    if (flags.reimbursement && !rf.refundOk) {
      setUpload({ stage: "error", message: F.errRefundUnavailable, network: false, html: `<p>${M(F.errRefundUnavailable)}</p>` });
      return;
    }
    if (hp) { fail("validation", "honeypot"); return; }
    if (totalBytes > MAX_TOTAL_MB * MB) { block("total_size", F.errTotal(MAX_TOTAL_MB)); return; }
    if (!requestId.current || dirty.current) { requestId.current = createRequestId(); dirty.current = false; }
    if (!requestId.current) { block("request_id", F.errRequestId); return; }

    const keys = sentKeys.slice();
    const refundSent = flags.reimbursement ? normalizeRefund(rf.refund) : undefined;
    uploading.current = true;
    setUpload({ stage: "preparing", n: 0, total: keys.length });
    track("submit_attempt", { files: keys.length, total_mb: Math.round(totalBytes / MB) });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), UPLOAD_TIMEOUT_MS);
    try {
      const tokenP = getRecaptchaToken();
      const b64: string[] = [];
      for (let i = 0; i < keys.length; i++) {
        setUpload({ stage: "preparing", n: i + 1, total: keys.length });
        b64.push(await readB64(picked[keys[i]]!.file));
      }
      const recaptchaToken = await tokenP;
      const files: Partial<Record<DocKey, { filename: string; dataB64: string }>> = {};
      keys.forEach((k, i) => { files[k] = { filename: picked[k]!.file.name, dataB64: b64[i] }; });
      const payload = buildPayload({ formKey: formKey.current, campaign, requestId: requestId.current, recaptchaToken,
        name, studentId: sid, email, flags, hp, files, refund: refundSent });
      setUpload({ stage: "sending", total: keys.length });
      const res = await portal.current!.submit(JSON.stringify(payload), ctrl.signal);
      clearTimeout(timer);
      if (!res.ok) throw Object.assign(new Error(F.errServer(res.status)), { trackReason: `http_${res.status}` });
      let out: { ok?: boolean; error?: string; submissionId?: string; submittedAt?: string; lateDays?: number; refundSaved?: unknown };
      try { out = (await res.json()) as typeof out; } catch { throw Object.assign(new Error(F.errUnexpected), { trackReason: "bad_json" }); }
      if (!out || out.ok !== true) {
        const sc = serverCode(out?.error);
        throw Object.assign(new Error(out?.error || F.errUnverified), { trackStage: "server", trackReason: sc.code, trackDoc: sc.doc, serverErr: serverError(out?.error) });
      }
      uploading.current = false;
      clearDraft(); // submitted: nothing is kept on this device any more
      track("submit_success", { seconds: Math.round((Date.now() - t0) / 1000), late_days: typeof out.lateDays === "number" ? out.lateDays : p.daysLate });
      // Code.gs adds refundSaved: true once the Geri Ödeme row is written. Without it the documents were still received;
      // the receipt asks the student to email the assistants.
      const refundUnsaved = !!refundSent && out.refundSaved !== true;
      if (refundUnsaved) fail("server", "refund_unsaved");
      const at = out.submittedAt ? Date.parse(out.submittedAt) : NaN;
      setReceipt({ submissionId: out.submissionId || "", at: isNaN(at) ? null : at, lateDays: typeof out.lateDays === "number" ? out.lateDays : null,
        keys, files: Object.fromEntries(keys.map((k) => [k, picked[k]!.file])), refund: refundSent, refundUnsaved,
        refundYkn: refundSent ? rf.refund.idType === "ykn" : undefined });
      setUpload({ stage: "idle" });
      goto("makbuz", false);
      history.replaceState({ sufStep: "makbuz", n: histPos.current }, "");
    } catch (err) {
      clearTimeout(timer);
      uploading.current = false;
      const e = err as Error & { trackReason?: string; trackStage?: string; trackDoc?: string };
      const m = String(e?.message || e);
      const reason = e?.trackReason || (e?.name === "AbortError" ? "timeout" : m === F.errCaptcha || m === F.errCaptchaLoad ? "captcha" : isNetworkError(e) ? "network" : "other");
      fail((e?.trackStage as "server") || "upload", reason, e?.trackDoc);
      const network = isNetworkError(e);
      const se = (e as { serverErr?: ServerError | null })?.serverErr;
      setUpload(se ? serverFailure(se) : { stage: "error", message: network ? networkMsg() : F.errFailed(m), network });
      requestAnimationFrame(() => document.getElementById("suf-msg")?.focus());
    }
  }

  // --- render -----------------------------------------------------------------
  const visible = visibleSteps(flags);
  const stepIndex = visible.indexOf(step as FlowStep) + 1;
  const stepOf = text.stepOf.replace("{n}", String(stepIndex)).replace("{total}", String(visible.length));
  const R = text.refund;

  const lateBanner = isLate && phase && (
    <div className="suf-late" id="suf-late" role="status">
      <p className="suf-late__head" id="suf-late-head"><Icon name="triangle-alert" size={18} />{F.lateHead(phase.daysLate)}</p>
      <p id="suf-late-text">{F.lateText(deadlineText, phase.daysLate, closesText)}</p>
      <Checkbox className="suf-check" isSelected={ack} onChange={(v) => { setAck(v); if (v) setErrors((e) => ({ ...e, ack: undefined })); }} isInvalid={!!errors.ack} inputRef={(el) => { if (el) el.id = "suf-ack"; }}>
        <span className="suf-check__box" aria-hidden="true" />
        <span>{F.lateAck}{errors.ack && <span className="suf-inline-err"> {errors.ack}</span>}</span>
      </Checkbox>
    </div>
  );

  const errorSummary = summary.length > 0 && (
    <div className="suf-summary" ref={summaryRef} tabIndex={-1} role="alert" aria-labelledby="suf-summary-title">
      <h3 id="suf-summary-title"><Icon name="circle-alert" size={20} />{F.summaryTitle}</h3>
      <p>{F.summaryCount(summary.length)}</p>
      <ul>{summary.map((s) => (
        <li key={s.id}><a href={`#${s.id}`} onClick={(e) => { e.preventDefault(); const el = document.getElementById(s.id); el?.focus(); el?.scrollIntoView({ block: "center" }); }}>{s.msg}</a></li>
      ))}</ul>
    </div>
  );

  const gateBanner = gate && (
    <div className="suf-gate" id="suf-gate" role="alert">
      <Icon name="triangle-alert" size={20} /><span id="suf-gate-text">{gate.msg}</span>
      {gate.retry && <Button className="btn btn--secondary" id="suf-retry" onPress={checkContract}>{F.retryCheck}</Button>}
    </div>
  );

  const stepper = stepIndex > 0 && (
    <nav className="suf-steps" aria-label={stepOf}>
      <ol>{visible.map((id, i) => (
        <li key={id} aria-current={i + 1 === stepIndex ? "step" : undefined} data-done={i + 1 < stepIndex || undefined}>
          <span className="suf-steps__bar" aria-hidden="true" /><span>{text.steps[id]}</span>
        </li>
      ))}</ol>
      <span className="suf-steps__count mono">{stepOf}</span>
    </nav>
  );

  /** The Back button goes one entry back in history; its label names the step before this one. */
  const back = (from: FlowStep) => {
    const to = visible[visible.indexOf(from) - 1];
    return (
      <Button className="btn btn--tertiary suf-back" id="suf-back" onPress={() => history.back()} isDisabled={uploading.current}
        aria-label={`${text.back}: ${to ? text.steps[to] : text.prep.title}`}>
        <Icon name="arrow-right" size={18} className="icon--flip" />{text.back}
      </Button>
    );
  };

  // Shown on Kimlik (under the situation), on the step and on Kontrol when the portal does not take the details (an older
  // Code.gs).
  const refundGate = refundBlocked && (
    <div className="suf-gate suf-gate--refund" id="suf-refund-gate" role="alert"><Icon name="triangle-alert" size={20} /><Html html={M(F.errRefundUnavailable)} /></div>
  );
  const idRows = (<>
    <ReviewRow disabled={sending} k={text.identity.name} v={titleCaseName(name)} change={text.review.change} onChange={() => { goto("kimlik"); setTimeout(() => document.getElementById("suf-name")?.focus(), 60); }} />
    <ReviewRow disabled={sending} k={text.identity.sid} v={sid.trim()} mono change={text.review.change} onChange={() => { goto("kimlik"); setTimeout(() => document.getElementById("suf-sid")?.focus(), 60); }} />
    <ReviewRow disabled={sending} k={text.identity.email} v={email.trim()} change={text.review.change} onChange={() => { goto("kimlik"); setTimeout(() => document.getElementById("suf-email")?.focus(), 60); }} />
    <ReviewRow disabled={sending} k={text.review.situations} v={SIT_FLAGS.filter((f) => flags[f]).map((f) => text.situations[f].label).join(" · ") || text.review.none} change={text.review.change} onChange={() => goto("kimlik")} />
  </>);
  const docRows = sentKeys.map((k) => (
    <ReviewRow disabled={sending} key={k} k={text.docs[k]} v={<><span className="mono">{picked[k]!.file.name}</span> <span className="mono suf-size">{formatSize(lang, picked[k]!.file.size)}</span></>}
      change={text.review.change} onChange={() => goto("belgeler")} />
  ));

  const countdown = phase && phase.name === "open" && deadlineMs != null ? leftText(lang, left(now!, deadlineMs)) : isLate && phase ? F.late(phase.daysLate) : "";

  return (
    <div className={`suf suf--${step}`} data-step={step} data-hydrated={hydrated ? "" : undefined} inert={!hydrated} aria-busy={!hydrated || undefined}>
      <p className="visually-hidden" role="status" aria-live="polite">{announce}</p>
      {/* On Hazırlık the server-check banner sits by the Start button, so a late failure never pushes the page. */}
      {step !== "closed" && step !== "makbuz" && step !== "hazirlik" && gateBanner}

      {step === "closed" && (
        <div className="suf-closed" id="suf-closed" role="alert">
          <h2 className="suf-h" ref={headingRef} tabIndex={-1}>{F.closedTitle}</h2>
          <Html as="p" html={M(F.closedBody)} />
        </div>
      )}

      {step === "hazirlik" && (
        <section className="suf-prep" aria-label={text.prep.title}>{/* no h2 repeating the page h1 (REVIEW-02 Note 4) */}
          {draft && (
            <div className="suf-recovery" role="status" data-recovery>
              <p>{text.recovery.found.replace("{date}", longDateTime(lang, draft.savedAt))}</p>
              <div className="suf-actions">
                <Button className="btn btn--primary" onPress={restoreDraft} data-recovery-restore>{text.recovery.restore}</Button>
                <Button className="btn btn--tertiary" onPress={discardDraft} data-recovery-discard>{text.recovery.discard}</Button>
              </div>
            </div>
          )}
          {/* REVIEW-01 Note 3 (D-113): a plain note instead of the yes/no check — the cases this form is not for,
              and what to do instead, shown directly. */}
          <aside className="suf-exceptions" aria-labelledby="suf-exc">
            <p className="suf-exceptions__title" id="suf-exc"><Icon name="mail" size={18} />{text.prep.exceptionsTitle}</p>
            <ul>{text.prep.exceptions.map((x, i) => <Html as="li" key={i} html={M(x)} />)}</ul>
          </aside>
          <div className="suf-deadline">
            <div className={`suf-deadline__top${isLate ? " is-late" : ""}`}>
              <span className="suf-deadline__label mono">{text.prep.deadline}</span>
              <span className="suf-deadline__date mono">{deadlineText}</span>
              <span className="suf-deadline__left mono" id="suf-countdown">{countdown}</span>
            </div>
            {graceDays > 0 && <Html as="p" className="suf-deadline__rule" html={M(text.prep.lateRule, { closes: closesText })} />}
          </div>
          {/* REVIEW-05 Addition (H-01): one submission per internship; framed like the EK-1 note (REVIEW-06 Note 3).
              Both notes sit above the document lists, so they are read before the documents are prepared (D-186). */}
          <p className="suf-callout suf-multiple" id="suf-multiple">{text.prep.multiple}</p>
          <Html as="p" className="suf-callout suf-callout__ek1" html={M(text.prep.ek1Note)} />
          <div className="suf-docs">{/* shown on phones too (REVIEW-01 Note 3; was a collapsed toggle) */}
            <div className="suf-prep__cols" id="suf-docs-body">
            <section aria-labelledby="suf-req">
              <h2 id="suf-req" className="suf-sub">{text.prep.required}</h2>
              <ul className="suf-doclist">{(["rapor", "sicil", "anketi"] as DocKey[]).map((k) => (
                <li key={k}><span className="suf-doc"><Icon name={DOC_ICON[k]} size={18} />{text.docs[k]}</span><span className="mono suf-limit">{text.documents.limit.replace("{mb}", String(MAX_MB[k]))}</span></li>
              ))}</ul>
            </section>
            <section aria-labelledby="suf-sit">
              <h2 id="suf-sit" className="suf-sub">{text.prep.situational}</h2>
              <ul className="suf-doclist">
                {SIT_FLAGS.map((f) => (
                  <li key={f} className="suf-doclist__group"><span className="suf-doclist__when">{text.situations[f].when}</span>
                    {requiredDocs({ saturday: f === "saturday", reimbursement: f === "reimbursement" }).filter((d) => d.situational).map((d) => (
                      <span key={d.key} className="suf-doclist__row"><span className="suf-doc"><Icon name={DOC_ICON[d.key]} size={18} />{text.docs[d.key]}</span><span className="mono suf-limit">{text.documents.limit.replace("{mb}", String(MAX_MB[d.key]))}</span></span>
                    ))}
                    {f === "reimbursement" && <span className="suf-doclist__note" id="suf-dekont-note">{text.documents.dekontHint}</span>}
                    {f === "reimbursement" && <span className="suf-doclist__note" id="suf-ek1-note">{text.documents.ek1Hint}</span>}
                    {f === "reimbursement" && <span className="suf-doclist__note" id="suf-refund-info">{text.prep.refundInfo}</span>}
                  </li>
                ))}
              </ul>
              <p className="suf-note">{text.prep.limits.replace("{total}", String(MAX_TOTAL_MB))}</p>
            </section>
            </div>
          </div>
          {gateBanner}
          <div className="suf-actions">
            <Button className="btn btn--primary" id="suf-start" onPress={() => goto("kimlik")}>{text.prep.start}</Button>
            <a className="btn btn--tertiary" href={pagePath(lang, "formlar")}>{text.prep.forms}</a>
          </div>
        </section>
      )}

      {step === "kimlik" && (
        <section className="suf-step" aria-labelledby="suf-h-kimlik">
          {stepper}
          <h2 className="suf-h" id="suf-h-kimlik" ref={headingRef} tabIndex={-1}>{text.identity.title}</h2>
          {errorSummary}
          <p className="suf-note suf-recovery__note">{text.recovery.notice}{" "}
            <Button className="btn btn--tertiary suf-recovery__discard" onPress={discardDraft} data-recovery-discard>{text.recovery.discard}</Button></p>
          {lateBanner}
          <form noValidate onSubmit={(e) => { e.preventDefault(); nextFromIdentity(); }} className="suf-fields">
            <TextField className="suf-field" value={name} onChange={(v) => { setName(v); markChanged(); if (!checkName(v)) setErrors((e) => ({ ...e, name: undefined })); }} isInvalid={!!errors.name} autoComplete="name" maxLength={80} isRequired>
              <Label>{text.identity.name}</Label>
              <Text slot="description">{text.identity.nameHint}</Text>
              <FieldError>{errors.name}</FieldError>
              <Input id="suf-name" />
            </TextField>
            <TextField className="suf-field suf-field--short" value={sid} onChange={(v) => { setSid(v); markChanged(); if (!checkSid(v)) setErrors((e) => ({ ...e, sid: undefined })); }}
              onBlur={() => { const r = checkSid(sid); if (sid.trim() && r) setErrors((e) => ({ ...e, sid: F.errSid })); }}
              isInvalid={!!errors.sid} inputMode="numeric" maxLength={10} autoComplete="off" isRequired>
              <Label>{text.identity.sid}</Label>
              <Text slot="description">{text.identity.sidHint}</Text>
              <FieldError>{errors.sid}</FieldError>
              <Input id="suf-sid" className="react-aria-Input mono" />
            </TextField>
            <TextField className="suf-field" type="email" value={email} onChange={(v) => { setEmail(v); markChanged(); if (!checkEmail(v)) setErrors((e) => ({ ...e, email: undefined })); }}
              onBlur={() => { const r = checkEmail(email); if (email.trim() && r) setErrors((e) => ({ ...e, email: r === "email_invalid" ? F.errEmailInvalid : F.errEmailDomain })); }}
              isInvalid={!!errors.email} autoComplete="email" isRequired>
              <Label>{text.identity.email}</Label>
              <Text slot="description">{text.identity.emailHint}</Text>
              <FieldError>{errors.email}</FieldError>
              <Input id="suf-email" spellCheck={false} />
            </TextField>
            <input className="suf-hp" id="suf-hp" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={hp} onChange={(e) => setHp(e.target.value)} placeholder={text.identity.honeypot} />
            <fieldset className="suf-sits">
              <legend>{text.identity.situationsTitle}</legend>
              <p className="suf-hint">{text.identity.situationsHint}</p>
              {SIT_FLAGS.map((f) => (
                <div key={f} data-flag={f}>
                  <Checkbox className="suf-sit" isSelected={flags[f]} onChange={(v) => toggleFlag(f, v)}
                    aria-describedby={f === "reimbursement" && refundBlocked ? "suf-refund-gate" : undefined}>
                    <span className="suf-check__box" aria-hidden="true" />
                    <span className="suf-sit__text"><b>{text.situations[f].label}</b><span>{text.situations[f].hint}</span></span>
                  </Checkbox>
                  {f === "reimbursement" && refundGate}
                </div>
              ))}
            </fieldset>
            <div className="suf-actions">
              <Button type="submit" className="btn btn--primary" id="suf-next" ref={keepFocusOnPress}>{text.next}</Button>
              {back("kimlik")}
            </div>
          </form>
        </section>
      )}

      {step === "katki" && (
        <section className="suf-step" aria-labelledby="suf-h-katki">
          {stepper}
          <h2 className="suf-h" id="suf-h-katki" ref={headingRef} tabIndex={-1}>{R.title}</h2>
          <p className="suf-lead">{R.lead}</p>
          {errorSummary}
          {refundGate}
          <aside className="suf-callout suf-privacy" aria-labelledby="suf-privacy-title">
            <p className="suf-privacy__title" id="suf-privacy-title"><Icon name="shield-check" size={18} />{R.privacy.title}</p>
            <p>{R.privacy.text}</p>
          </aside>
          <form noValidate onSubmit={(e) => { e.preventDefault(); nextFromKatki(); }} className="suf-fields suf-katki">
            <RefundFields rf={rf} text={text} lang={lang} F={F} M={M} campaign={campaign} />
            <div className="suf-actions">
              <Button type="submit" className="btn btn--primary" id="suf-next" ref={keepFocusOnPress}>{text.next}</Button>
              {back("katki")}
            </div>
          </form>
        </section>
      )}

      {step === "belgeler" && (
        <section className="suf-step" aria-labelledby="suf-h-belgeler">
          {stepper}
          <h2 className="suf-h" id="suf-h-belgeler" ref={headingRef} tabIndex={-1}>{text.documents.title}</h2>
          <p className="suf-lead">{text.documents.lead}</p>
          {errorSummary}
          <div className="suf-slots">
            {slots.map((s, i) => (
              <Slot key={s.key} k={s.key} name={text.docs[s.key]} situational={s.situational && (i === 0 || !slots[i - 1].situational)} text={text} lang={lang}
                hint={s.key === "ek1" ? text.documents.ek1Hint : s.key === "dekont" ? text.documents.dekontHint : undefined}
                picked={picked[s.key]} error={slotErr[s.key]} onChoose={(f) => choose(s.key, f)} onRemove={() => removeFile(s.key)} disabled={uploading.current} />
            ))}
          </div>
          <div id="suf-total" tabIndex={-1} className="suf-meter-wrap"><Meter className={`suf-meter${totalMb > MAX_TOTAL_MB ? " is-over" : ""}`} value={Math.min(totalMb, MAX_TOTAL_MB)} maxValue={MAX_TOTAL_MB}
            valueLabel={`${formatSize(lang, totalBytes)} / ${MAX_TOTAL_MB} MB`}>
            {({ percentage, valueText }) => (<>
              <div className="suf-meter__row"><Label>{text.documents.total}</Label><span className="mono">{valueText}</span></div>
              <div className="suf-meter__track"><div className="suf-meter__fill" style={{ ["--p" as string]: String((percentage ?? 0) / 100) }} /></div>
            </>)}
          </Meter></div>
          <div className="suf-actions">
            <Button className="btn btn--primary" id="suf-next" onPress={nextFromDocuments}>{text.next}</Button>
            {back("belgeler")}
          </div>
        </section>
      )}

      {step === "kontrol" && (
        <section className="suf-step" aria-labelledby="suf-h-kontrol">
          {stepper}
          <h2 className="suf-h" id="suf-h-kontrol" ref={headingRef} tabIndex={-1}>{text.review.title}</h2>
          {errorSummary}
          {lateBanner}
          {/* Without the government contribution: one list, exactly as before. With it: the student's rows, then the
              contribution details under their own heading, then the documents under theirs. */}
          {flags.reimbursement ? (<>
            <dl className="suf-review">{idRows}</dl>
            <h3 className="suf-sub" id="suf-review-katki">{R.title}</h3>
            {refundGate}
            <RefundReview refund={rf.refund} text={text} lang={lang} F={F} M={M} disabled={sending} onChange={(f) => goto("katki", true, REFUND_ID[f])} />
            <h3 className="suf-sub" id="suf-review-docs">{text.review.files}</h3>
            <dl className="suf-review-docs" aria-labelledby="suf-review-docs">{docRows}</dl>
          </>) : <dl className="suf-review">{idRows}{docRows}</dl>}
          <p className="suf-summaryline mono">{F.summaryLine(sentKeys.length, formatSize(lang, totalBytes))}</p>
          <p className="suf-declaration">{flags.reimbursement ? text.review.declarationRefund : text.review.declaration}</p>
          {recaptchaSiteKey && <Html as="p" className="suf-note" html={M(text.review.captcha)} />}
          {(upload.stage === "preparing" || upload.stage === "sending") && (
            <ProgressBar className="suf-progress" value={upload.stage === "preparing" ? upload.n : upload.total + 1} maxValue={(upload.stage === "preparing" ? upload.total : upload.total) + 2}
              valueLabel={upload.stage === "preparing" ? F.preparing(upload.n, upload.total) : `${F.sending} · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`}>
              {({ percentage, valueText }) => (<>
                <div className="suf-meter__row"><Label>{valueText}</Label><span className="mono">{Math.round(percentage ?? 0)}%</span></div>
                <div className="suf-meter__track"><div className="suf-meter__fill" style={{ ["--p" as string]: String((percentage ?? 0) / 100) }} /></div>
                <p className="suf-note">{F.doNotClose}</p>
              </>)}
            </ProgressBar>
          )}
          <div className="suf-msg" id="suf-msg" tabIndex={-1} role="alert">
            {upload.stage === "error" && <><p className="suf-msg__title"><Icon name="circle-alert" size={18} />{F.notSent}</p>
              {upload.html ? <Html as="div" className="suf-msg__body" html={upload.html} /> : <p>{upload.message}</p>}</>}
          </div>
          <div className="suf-actions">
            <Button className="btn btn--primary" id="suf-submit" onPress={submit}
              isDisabled={upload.stage === "preparing" || upload.stage === "sending" || contract !== "ready" || waitLeft > 0 || refundBlocked}
              aria-describedby={refundBlocked ? "suf-refund-gate" : undefined}>
              {upload.stage === "preparing" ? F.preparing(upload.n, upload.total) + "…" : upload.stage === "sending" ? F.sending + "…" : contract === "checking" ? F.checking
                : upload.stage === "error" ? (waitLeft > 0 ? `${F.retry} (${waitLeft})` : F.retry) : text.review.submit}
            </Button>
            {back("kontrol")}
          </div>
        </section>
      )}

      {step === "makbuz" && receipt && (
        <ReceiptScreen receipt={receipt} name={name} sid={sid} text={text} lang={lang} F={F} M={M} termDisplay={termDisplay} headingRef={headingRef} />
      )}
    </div>
  );
}


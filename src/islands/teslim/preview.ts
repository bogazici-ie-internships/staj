// ?preview= screens for review (D-136; the modes are listed in tests/states/states.ts), filled with the invented sample
// identity. Its own chunk, fetched only where previewParam() allows a preview: a student's browser never downloads it.
import type { Dispatch, SetStateAction } from "react";
import { phaseAt } from "../../lib/phase";
import type * as ContractLib from "../../lib/submission/contract";
import type { Campaign, DocKey, Flags, RefundInput, ServerError } from "../../lib/submission/contract";
import type { Draft } from "../../lib/submission/draft";
import SAMPLE from "../../lib/submission/sample.json";
import type { Contract, FlowText, Picked, Receipt, Step, Upload } from "./model";
import type { REFUND_ID as RefundIds, Refund } from "./useRefund";

type Set<T> = Dispatch<SetStateAction<T>>;
interface PreviewTarget {
  /** Handed over, not imported: a value imported here would move contract.ts out of the page's own script into a shared
   *  one, an extra request for every student. */
  lib: Pick<typeof ContractLib, "EMPTY_REFUND" | "normalizeRefund" | "refundProblems" | "serverError"> & { REFUND_ID: typeof RefundIds };
  F: FlowText; campaign: Campaign; deadlineMs: number | null; graceDays: number; rf: Refund;
  networkMsg: () => string; serverFailure: (se: ServerError) => Upload;
  setContract: Set<Contract>; setName: Set<string>; setSid: Set<string>; setEmail: Set<string>; setAck: Set<boolean>; setDraft: Set<Draft | null>;
  setStepState: Set<Step>; setErrors: Set<Partial<Record<string, string>>>; setSummary: Set<{ id: string; msg: string }[]>;
  setGate: Set<{ msg: string; retry: boolean } | null>; setFlags: Set<Flags>; setPicked: Set<Partial<Record<DocKey, Picked>>>;
  setSlotErr: Set<Partial<Record<DocKey, { msg: string; fix?: string }>>>; setUpload: Set<Upload>; setReceipt: Set<Receipt | null>;
}

export function runPreview(mode: string, target: PreviewTarget) {
  const { F, campaign, deadlineMs, graceDays, networkMsg, serverFailure, setContract, setName, setSid, setEmail, setAck, setDraft, setStepState,
    setErrors, setSummary, setGate, setFlags, setPicked, setSlotErr, setUpload, setReceipt } = target;
  const { EMPTY_REFUND, normalizeRefund, refundProblems, serverError, REFUND_ID } = target.lib;
  const { setRefund, setRefundErr, setRefundOk, refundMsg, openCalendar, calEndRef } = target.rf;
  setContract("ready");
  setName(SAMPLE.name); setSid(SAMPLE.sid); setEmail(SAMPLE.email);
  const fake = (n: string, kb: number) => new File([new Uint8Array(kb * 1024)], n, { type: "application/pdf" });
  const sample = { rapor: fake(SAMPLE.reportFile, 2400), sicil: fake("Staj_Sicil_Formu.pdf", 640), anketi: fake("Ogrenci_Staj_Anketi.pdf", 210), cumartesi: fake("Cumartesi_Yazisi.pdf", 120) };
  const lateNow = phaseAt(Date.now(), deadlineMs, graceDays).name === "late";
  if (lateNow) setAck(true);
  if (mode === "hazirlik") return;
  if (mode === "kurtarma") {
    setDraft({ campaignId: campaign.campaignId, savedAt: Date.now() - 2 * 3_600_000, name: SAMPLE.name, sid: SAMPLE.sid, email: SAMPLE.email, flags: { saturday: true, reimbursement: false }, files: sample });
    return;
  }
  if (mode === "kimlik") { setStepState("kimlik"); return; }
  if (mode === "kimlik-hata") {
    setName(""); setSid("2099"); setEmail(SAMPLE.emailOther);
    const list = [{ id: "suf-name", msg: F.errName }, { id: "suf-sid", msg: F.errSid }, { id: "suf-email", msg: F.errEmailDomain }];
    if (lateNow) { setAck(false); list.push({ id: "suf-ack", msg: F.errAck }); }
    setErrors(Object.fromEntries(list.map((x) => [x.id.replace("suf-", ""), x.msg])));
    setStepState("kimlik"); setSummary(list);
    return;
  }
  if (mode === "sozlesme") { setStepState("kimlik"); setContract("failed"); setGate({ msg: F.gateMismatch, retry: true }); return; }
  // Devlet Katkısı previews: the longest flow (Saturday + government contribution, 6 documents), invented sample values.
  const katki = ["katki", "katki-takvim", "katki-hata", "kontrol-katki", "done-katki"].includes(mode);
  setFlags({ saturday: true, reimbursement: katki });
  if (katki) { setRefund({ ...EMPTY_REFUND, ...SAMPLE.refund }); setRefundOk(true); }
  if (mode === "katki") { setStepState("katki"); return; }
  // The end date's calendar open (the start is filled, so it opens at the end typed and offers start … start + 180).
  // Scrolled to its button first: an open calendar keeps the page from scrolling.
  if (mode === "katki-takvim") {
    setStepState("katki");
    const show = () => {
      if (!calEndRef.current) { setTimeout(show, 10); return; }   // the step is not on screen yet
      calEndRef.current.scrollIntoView({ block: "center" });
      openCalendar("end");
    };
    setTimeout(show, 0);
    return;
  }
  if (mode === "katki-hata") {
    // A wrong check digit, the end before the start, a short SGK number, a wrong IBAN check and no pay
    // (none of them valid).
    const tc = SAMPLE.refund.tc.slice(0, 10) + String((Number(SAMPLE.refund.tc[10]) + 1) % 10);
    const iban = SAMPLE.refund.iban.slice(0, 23) + String((Number(SAMPLE.refund.iban[23]) + 1) % 10);
    const bad: RefundInput = { ...EMPTY_REFUND, ...SAMPLE.refund, tc, endD: "10", endM: "12", endY: "2026", sgk: SAMPLE.refund.sgk.slice(0, 25), iban, pay: "" };
    const list = refundProblems(bad).map(({ field, code }) => ({ field, id: REFUND_ID[field], msg: refundMsg(bad, field, code) }));
    setRefund(bad);
    setRefundErr(Object.fromEntries(list.map((x) => [x.field, x.msg])));
    setStepState("katki"); setSummary(list.map(({ id, msg }) => ({ id, msg })));
    return;
  }
  if (mode === "belgeler-bos") { setStepState("belgeler"); return; }
  if (mode === "belgeler") { setPicked({ rapor: { file: sample.rapor }, sicil: { file: sample.sicil } }); setSlotErr({ anketi: { msg: F.errNotPdf("anket.docx"), fix: F.fixNotPdf } }); setStepState("belgeler"); return; }
  if (mode === "belgeler-dosyalar") {
    import("../../lib/submission/sample-pdf").then(({ samplePdf }) => {
      const real = { rapor: samplePdf(SAMPLE.reportFile, "Staj Raporu", 2400, 18), sicil: samplePdf("Staj_Sicil_Formu.pdf", "Staj Sicil Formu", 640, 2),
        anketi: samplePdf("Ogrenci_Staj_Anketi.pdf", "Ogrenci Staj Anketi", 210, 1), cumartesi: samplePdf("Cumartesi_Yazisi.pdf", "Cumartesi Yazisi", 120, 1) };
      setPicked(Object.fromEntries(Object.entries(real).map(([k, f]) => [k, { file: f }])));
      for (const [k, f] of Object.entries(real)) import("../../lib/pdf-preview").then(({ previewPdf }) => previewPdf(f)).then((preview) =>
        setPicked((p) => (p[k as DocKey]?.file === f ? { ...p, [k]: { file: f, preview } } : p)));
      setStepState("belgeler");
    });
    return;
  }
  const docs: Partial<Record<DocKey, File>> = katki ? { ...sample, dekont: fake("Odeme_Dekontu.pdf", 180), ek1: fake("EK-1_Formu.pdf", 300) } : sample;
  setPicked(Object.fromEntries(Object.entries(docs).map(([k, f]) => [k, { file: f }])));
  if (mode === "kontrol" || mode === "kontrol-katki") { setStepState("kontrol"); return; }
  if (mode === "fail") { setStepState("kontrol"); setUpload({ stage: "error", message: networkMsg(), network: true }); return; }
  if (mode === "red") { setStepState("kontrol"); setUpload(serverFailure(serverError("Az önce bir gönderim aldık; birkaç saniye sonra tekrar deneyin.")!)); return; }
  if (mode === "sending") { setStepState("kontrol"); setUpload({ stage: "preparing", n: 2, total: 4 }); return; }
  if (mode === "done" || mode === "done-katki") {
    const late = Number(new URLSearchParams(location.search).get("late")) || (lateNow ? phaseAt(Date.now(), deadlineMs, graceDays).daysLate : 0);
    setReceipt({ submissionId: "3f9c2a1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f", at: Date.now(), lateDays: late, keys: Object.keys(docs) as DocKey[], files: docs as Record<string, File>,
      refund: katki ? normalizeRefund(SAMPLE.refund) : undefined });
    setStepState("makbuz");
  }
}

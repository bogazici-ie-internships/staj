// The receipt (Makbuz), on screen and on paper (teslim.css).
import type { RefObject } from "react";
import { Button } from "react-aria-components";
import { Icon } from "../../icons/Icon";
import { longDateTime, trClock, trNumDate, type Lang } from "../../lib/dates";
import { titleCaseName } from "../../lib/submission/contract";
import type { FlowText, Md, Receipt, TeslimText } from "./model";
import { Html } from "./parts";

/** The receipt shows the identity numbers and the IBAN only in part, in the DOM itself, so the full values are never in
 * the page (not merely hidden by print CSS). */
const maskId = (s: string) => "•".repeat(Math.max(0, s.length - 4)) + s.slice(-4);
const maskIban = (s: string) => `${s.slice(0, 4)} •••• •••• •••• •••• ${s.slice(-6, -2)} ${s.slice(-2)}`;

export function ReceiptScreen({ receipt, name, sid, text, lang, F, M, termDisplay, headingRef }: {
  receipt: Receipt; name: string; sid: string; text: TeslimText; lang: Lang; F: FlowText; M: Md; termDisplay: string; headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const R = text.refund;
  return (
    <section className={`suf-receipt${receipt.refund ? " suf-receipt--katki" : ""}`} id="suf-done" aria-labelledby="suf-done-title">
      {/* REVIEW-03 Note 2 (D-134): a calm confirmation head instead of the "ALINDI" stamp. */}
      <div className="suf-receipt__head">
        <div className="suf-receipt__title">
          <h2 id="suf-done-title" className="suf-done__title" ref={headingRef} tabIndex={-1}><Icon name="check" size={28} className="suf-receipt__check" />{text.receipt.title}</h2>
          {(receipt.at != null || receipt.submissionId) && (
            <p className="mono suf-receipt__line" id="suf-done-line">
              {[receipt.at != null ? `${trNumDate(receipt.at)} ${trClock(receipt.at)} ${text.receipt.zone}` : "", receipt.submissionId ?? ""].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <div className="suf-actions suf-noprint suf-receipt__save">
          <Button className="btn btn--primary" onPress={() => print()}><Icon name="printer" size={20} />{text.receipt.print}</Button>
        </div>
      </div>
      <dl className="suf-receipt__facts">
        {receipt.submissionId && <div className="suf-receipt__ref"><dt>{text.receipt.reference}</dt><dd className="mono" id="suf-ref">{receipt.submissionId}</dd><dd className="suf-note">{text.receipt.referenceHint}</dd></div>}
        <div><dt>{text.identity.name}</dt><dd>{titleCaseName(name)} · <span className="mono">{sid.trim()}</span></dd></div>
        <div><dt>{text.receipt.term}</dt><dd>{termDisplay}</dd></div>
        {receipt.at != null && (
          <div className="suf-done__when"><dt>{text.receipt.received}</dt><dd><span className="mono">{longDateTime(lang, receipt.at)}</span>
            {/* Only a late submission is marked (maintainer, 2026-11-28); an on-time one shows the time. */}
            {receipt.lateDays != null && receipt.lateDays > 0 && <> · <span className="chip chip--signal">{F.late(receipt.lateDays)}</span></>}
          </dd></div>
        )}
      </dl>
      {receipt.refund && (
        <section className="suf-receipt__katki" aria-labelledby="suf-done-katki">
          <h3 className="suf-sub" id="suf-done-katki">{R.receipt.title}</h3>
          {receipt.refundUnsaved && (<>
            {/* On paper only, beside the heading (teslim.css): the details below were not confirmed as saved. */}
            <p className="suf-receipt__unsaved-print" id="suf-done-refund-unsaved-print">{R.receipt.unsavedPrint}</p>
            <div className="suf-receipt__unsaved suf-noprint" id="suf-done-refund-unsaved" role="alert"><Icon name="triangle-alert" size={20} /><Html as="p" html={M(R.receipt.unsaved)} /></div>
          </>)}
          <dl className="suf-receipt__facts">
            {/* On paper a long company name (over 60 characters) keeps to two lines, the VKN beside it (teslim.css). */}
            <div><dt>{R.receipt.company}</dt><dd><span className="suf-receipt__company" data-long={receipt.refund.company.length > 60 || undefined}>{receipt.refund.company}</span> · <span className="mono">{R.receipt.vkn} {receipt.refund.vkn.length === 11 ? maskId(receipt.refund.vkn) : receipt.refund.vkn}</span></dd></div>
            <div><dt>{receipt.refundYkn ? R.ykn.label : R.fields.tc.label}</dt><dd className="mono" id="suf-done-tc">{maskId(receipt.refund.tc)}</dd></div>
            <div><dt>{R.fields.iban.label}</dt><dd className="mono" id="suf-done-iban">{maskIban(receipt.refund.iban)}</dd></div>
          </dl>
          <p className="suf-note suf-noprint">{R.receipt.maskNote}</p>
        </section>
      )}
      <h3 className="suf-sub">{text.receipt.docs.replace("{n}", String(receipt.keys.length))}</h3>
      <ul className="suf-receipt__docs">{receipt.keys.map((k) => {
        const f = receipt.files[k] as File;
        const href = f instanceof Blob ? URL.createObjectURL(f) : undefined;
        return (
          <li key={k}><b>{text.docs[k]}</b><span className="mono">{f.name}</span>
            {href && <a className="suf-done__dl" data-download={k} href={href} download={f.name} aria-label={F.downloadLabel(text.docs[k])}>{text.receipt.download}</a>}</li>
        );
      })}</ul>
      <p className="suf-note suf-noprint">{text.receipt.downloadHint}</p>
      <h3 className="suf-sub">{text.receipt.nextTitle}</h3>
      <ol className="suf-next">{text.receipt.next.map((x, i) => <Html as="li" key={i} html={M(x)} />)}</ol>
      <Html as="p" className="suf-note" html={M(text.receipt.ek1)} />
    </section>
  );
}

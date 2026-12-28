// The Devlet Katkısı step's fields, and its details as Kontrol shows them. The state is useRefund.ts.
import type { ReactNode } from "react";
import { Button, FieldError, Input, Label, Radio, RadioGroup, Text, TextField } from "react-aria-components";
import { Icon } from "../../icons/Icon";
import { longDate, type Lang } from "../../lib/dates";
import { REFUND_LIMITS, datePickRange, normalizeRefund, payLooksOff, type Campaign, type RefundField, type RefundInput } from "../../lib/submission/contract";
import type { FlowText, Md, TeslimText } from "./model";
import { Html, ReviewRow } from "./parts";
import { DATE_KEYS, REFUND_ID, type Refund } from "./useRefund";

interface Shared { text: TeslimText; lang: Lang; F: FlowText; M: Md }
// The identity number's label and hint follow the nationality chosen (R.ykn for a foreign national).
const fieldText = (R: TeslimText["refund"], refund: RefundInput, f: RefundField) => (f === "tc" && refund.idType === "ykn" ? R.ykn : R.fields[f]);
const groupIban = (s: string) => s.replace(/(.{4})(?=.)/g, "$1 ");

export function RefundFields({ rf, text, lang, F, M, campaign }: Shared & { rf: Refund; campaign: Campaign }) {
  const { refund, refundErr, payNote, setRefundField, commitRefund, blurRefund, calOpen, CalView, calFailed, calStartRef, calEndRef, calPress,
    openCalendar, closeCalendar, pickRefundDate } = rf;
  const R = text.refund;
  // Devlet Katkısı inputs. Plain functions (not components), so a re-render never remounts an input under the cursor.
  const refundInput = (f: Exclude<RefundField, "start" | "end">, o: { size?: "short" | "mid"; prefix?: string; suffix?: string; text?: boolean } = {}) => (
    <TextField className={`suf-field${o.size ? ` suf-field--${o.size}` : ""}`} value={refund[f]} onChange={(v) => setRefundField(f, v)} onBlur={() => blurRefund(f)}
      aria-describedby={f === "pay" && payNote ? "suf-pay-check" : undefined}
      isInvalid={!!refundErr[f]} inputMode={o.text ? "text" : f === "pay" ? "decimal" : "numeric"} autoComplete="off" isRequired
      maxLength={f === "company" ? REFUND_LIMITS.companyMax + REFUND_LIMITS.inputMaxLength
        : f === "sgk" || f === "iban" ? REFUND_LIMITS.inputMaxLengthLong : REFUND_LIMITS.inputMaxLength}>
      <Label>{fieldText(R, refund, f).label}</Label>
      <Text slot="description">{fieldText(R, refund, f).hint}</Text>
      <FieldError>{refundErr[f]}</FieldError>
      {o.prefix || o.suffix
        ? <div className="suf-affix">{o.prefix && <span className="suf-affix__fix mono" aria-hidden="true">{o.prefix}</span>}
            <Input id={REFUND_ID[f]} className="react-aria-Input mono" spellCheck={false} />
            {o.suffix && <span className="suf-affix__fix suf-affix__fix--end mono" aria-hidden="true">{o.suffix}</span>}</div>
        : <Input id={REFUND_ID[f]} className={o.text ? undefined : "react-aria-Input mono"} spellCheck={false} />}
      {/* The pay notice: a live region present from the start, so the text is announced when it appears. */}
      {f === "pay" && <span className="suf-field__check" id="suf-pay-check" role="status">
        {payNote && <><Icon name="info" size={16} /><Html html={M(F.payCheck)} /></>}</span>}
    </TextField>
  );
  // A date as three boxes (day, month, year; GOV.UK pattern): one legend, one hint, one error for the group; the error is
  // set when focus leaves the group, not between its boxes. The calendar button is part of the group, and so is its
  // popover (rendered outside the fieldset): moving into or out of it does not count as leaving.
  const refundDate = (w: "start" | "end") => {
    const [dK, mK, yK] = DATE_KEYS[w];
    const calRef = w === "start" ? calStartRef : calEndRef;
    const range = datePickRange(refund, w, { start: campaign.internshipStart, end: campaign.internshipEnd });
    const [ry, rm, rd] = range.value.split("-").map(Number);
    const err = refundErr[w];
    const box = (k: keyof RefundInput, label: string, id: string, size: "d" | "m" | "y") => (
      <TextField className={`suf-field suf-date__box suf-date__box--${size}`} value={refund[k]} onChange={(v) => setRefundField(k, v)}
        isInvalid={!!err} inputMode="numeric" autoComplete="off" isRequired maxLength={REFUND_LIMITS.inputMaxLength}
        aria-describedby={[`suf-${w}-hint`, err ? `suf-${w}-err` : ""].filter(Boolean).join(" ")}>
        <Label>{label}</Label>
        <Input id={id} className="react-aria-Input mono" />
      </TextField>
    );
    return (
      <fieldset className="suf-date" onBlur={(e) => {
        const to = e.relatedTarget as Element | null;
        if (calPress.current === w || (to && (e.currentTarget.contains(to) || to.closest?.(".suf-cal-pop")))) return;
        blurRefund(w);
      }}>
        <legend>{R.fields[w].label}</legend>
        <span className="suf-date__hint" id={`suf-${w}-hint`}>{R.fields[w].hint}</span>
        {err && <span className="suf-date__err" id={`suf-${w}-err`}>{err}</span>}
        <div className="suf-date__boxes">
          {box(dK, R.date.day, REFUND_ID[w], "d")}
          {box(mK, R.date.month, `${REFUND_ID[w]}-m`, "m")}
          {box(yK, R.date.year, `${REFUND_ID[w]}-y`, "y")}
          {/* After a pick focus comes back here; its description says the date now in the boxes (screen readers). */}
          {!calFailed && range.value && <span className="visually-hidden" id={`${REFUND_ID[w]}-cal-desc`}>
            {R.date.entered.replace("{date}", longDate(lang, { y: ry, m: rm, d: rd }))}</span>}
          {!calFailed && <Button ref={calRef} id={`${REFUND_ID[w]}-cal`} className="btn btn--secondary suf-date__pick"
            aria-haspopup="dialog" aria-expanded={calOpen === w && CalView != null} aria-label={`${R.date.pick}, ${R.fields[w].label}`}
            aria-describedby={range.value ? `${REFUND_ID[w]}-cal-desc` : undefined}
            onPressStart={() => { calPress.current = w; }}
            onPressEnd={() => { setTimeout(() => { if (calPress.current === w) calPress.current = null; }, 400); }}
            onPress={() => openCalendar(w)}>
            <Icon name="calendar-days" size={18} />{R.date.pick}
          </Button>}
          {calOpen === w && CalView && <CalView lang={lang} label={R.fields[w].label} triggerRef={calRef} onClose={closeCalendar}
            {...range} onPick={(y, m, d) => pickRefundDate(w, y, m, d)} />}
        </div>
      </fieldset>
    );
  };
  return (<>
    <fieldset className="suf-group"><legend>{R.groups.personal}</legend>
      {/* The nationality first: it decides which identity number the field below asks for. Switching keeps the
          number typed; a shown error follows the new choice (commitRefund). */}
      <RadioGroup className="suf-idtype" orientation="horizontal" value={refund.idType === "ykn" ? "ykn" : "tc"}
        onChange={(v) => commitRefund({ ...refund, idType: v === "ykn" ? "ykn" : "tc" })}>
        <Label className="suf-idtype__label">{R.idType.legend}</Label>
        <div className="suf-idtype__opts">
          {(["tc", "ykn"] as const).map((v) => (
            <Radio key={v} value={v} className="suf-radio"><span className="suf-radio__dot" aria-hidden="true" />{R.idType[v]}</Radio>
          ))}
        </div>
      </RadioGroup>
      {refundInput("tc", { size: "short" })}
    </fieldset>
    <fieldset className="suf-group"><legend>{R.groups.internship}</legend>
      {refundDate("start")}
      {refundDate("end")}
      {refundInput("workdays", { size: "short" })}
    </fieldset>
    <fieldset className="suf-group"><legend>{R.groups.company}</legend>
      {refundInput("company", { text: true })}
      {refundInput("vkn", { size: "short" })}
      {refundInput("sgk", { size: "mid" })}
      {refundInput("iban", { size: "mid", prefix: "TR" })}
      {refundInput("staff", { size: "short" })}
    </fieldset>
    <fieldset className="suf-group"><legend>{R.groups.pay}</legend>
      {refundInput("pay", { size: "short", suffix: R.currency })}
    </fieldset>
  </>);
}

/** Kontrol: the full values, so the student can check them (IBAN in fours, dates in words, pay in TL). */
export function RefundReview({ refund, text, lang, F, M, disabled, onChange }: Shared & { refund: RefundInput; disabled: boolean; onChange: (f: RefundField) => void }) {
  const R = text.refund;
  const shown = normalizeRefund(refund);
  const tl = (kurus: number) => `${new Intl.NumberFormat(lang === "en" ? "en-GB" : "tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kurus / 100)} ${R.currency}`;
  const isoWords = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return iso ? longDate(lang, { y, m, d }) : ""; };
  const refundRow = (f: RefundField, v: ReactNode, mono = false) => (
    <ReviewRow disabled={disabled} key={f} k={fieldText(R, refund, f).label} v={v || "—"} mono={mono && !!v} change={text.review.change}
      onChange={() => onChange(f)} />
  );
  return (
    <dl className="suf-katki-list" aria-labelledby="suf-review-katki">
      {refundRow("tc", shown.tc, true)}
      {refundRow("start", isoWords(shown.start))}
      {refundRow("end", isoWords(shown.end))}
      {refundRow("workdays", shown.workdays ? String(shown.workdays) : "", true)}
      {refundRow("company", shown.company)}
      {refundRow("vkn", shown.vkn, true)}
      {refundRow("sgk", shown.sgk, true)}
      {refundRow("iban", shown.iban.length > 2 ? groupIban(shown.iban) : "", true)}
      {refundRow("staff", shown.staff ? String(shown.staff) : "", true)}
      {payLooksOff(shown.payKurus)
        ? refundRow("pay", <><span className="mono">{tl(shown.payKurus)}</span>
            <span className="suf-review__check" id="suf-pay-review-check"><Icon name="info" size={16} /><Html html={M(F.payCheck)} /></span></>)
        : refundRow("pay", shown.payKurus ? tl(shown.payKurus) : "", true)}
    </dl>
  );
}

// Small pieces the screens of the submission flow share.
import type { ReactNode } from "react";
import { Button, DropZone, FileTrigger } from "react-aria-components";
import { formatSize } from "../../i18n/ui";
import { Icon } from "../../icons/Icon";
import type { Lang } from "../../lib/dates";
import { MAX_MB, type DocKey } from "../../lib/submission/contract";
import { DOC_ICON, type Picked, type TeslimText } from "./model";

// Devam (Kimlik, Devlet Katkısı): a mouse press leaves the focus in the field. Leaving the field mid-press would show its
// message (or the pay notice) above Devam, the button would move from under the pointer and the click would be lost.
// Devam checks every field anyway and then moves the focus itself (the summary or the next step); the field's own blur
// runs then. Cancelling the press's default, not React Aria's preventFocusOnPress: where a pressed button takes no focus
// (Safari), that one hides the field's blur from React and leaves the field marked as focused.
const cancelPress = (e: MouseEvent) => e.preventDefault();
export const keepFocusOnPress = (el: HTMLButtonElement | null) => { el?.addEventListener("mousedown", cancelPress); };
export const Html = ({ html, as: As = "span", ...rest }: { html: string; as?: "span" | "p" | "li" | "div"; [k: string]: unknown }) =>
  <As {...rest} dangerouslySetInnerHTML={{ __html: html }} />;

export function ReviewRow({ k, v, mono, change, onChange, disabled }: { k: string; v: ReactNode; mono?: boolean; change: string; onChange: () => void; disabled?: boolean }) {
  return (
    <div className="suf-review__row">
      <dt>{k}</dt>
      <dd className={mono ? "mono" : undefined}>{v}</dd>
      <dd className="suf-review__change"><Button className="btn btn--tertiary" onPress={onChange} isDisabled={disabled}>{change}<span className="visually-hidden"> — {k}</span></Button></dd>
    </div>
  );
}

export function Slot({ k, name, situational, text, lang, hint, picked, error, onChoose, onRemove, disabled }: {
  k: DocKey; name: string; situational: boolean; text: TeslimText; lang: Lang; picked?: Picked; error?: { msg: string; fix?: string };
  /** What this document must be (the EK-1: the coordinator-signed copy; the receipt: whose details it shows); read with
   *  the slot's Choose button. */ hint?: string;
  onChoose: (f: File | undefined) => void; onRemove: () => void; disabled: boolean;
}) {
  const state = error ? "error" : picked ? "added" : "waiting";
  const limit = text.documents.limit.replace("{mb}", String(MAX_MB[k]));
  return (
    <>
      {situational && <h3 className="suf-sub">{text.documents.situational}</h3>}
      <DropZone className={({ isDropTarget }) => `suf-slot is-${state}${isDropTarget ? " is-drop" : ""}`} data-slot={k} data-state={state}
        aria-label={`${name}, ${limit}`}
        getDropOperation={(types) => (types.has("application/pdf") || types.has("Files") ? "copy" : "cancel")}
        onDrop={async (e) => {
          const item = e.items.find((i) => i.kind === "file");
          if (item && item.kind === "file") onChoose(await item.getFile());
        }}>
        <div className="suf-slot__meta" id={`suf-slot-${k}`} tabIndex={-1}>
          <span className="suf-slot__name"><Icon name={DOC_ICON[k]} size={22} className="suf-slot__icon" />{name}</span>
          <span className="mono suf-limit">{limit}</span>
          {hint && <span className="suf-slot__hint" id={`suf-slot-${k}-hint`}>{hint}</span>}
          <span className={`suf-slot__state suf-slot__state--${state}`}>
            {state === "added" && <Icon name="check" size={16} />}
            {state === "error" && <Icon name="circle-alert" size={16} />}
            {state === "waiting" ? text.documents.waiting : state === "added" ? text.documents.added : error!.msg}
          </span>
          {error?.fix && <span className="suf-slot__fix">{error.fix}</span>}
        </div>
        {picked && (
          <div className="suf-slot__file">
            {picked.preview ? <img src={picked.preview.url} alt={text.documents.preview.replace("{name}", picked.file.name)} width={64} /> : <span className="suf-slot__thumb" aria-hidden="true" />}
            <span className="suf-slot__fname"><span className="mono">{picked.file.name}</span>
              <span className="mono suf-size">{formatSize(lang, picked.file.size)}{picked.preview ? ` · ${text.documents.pages.replace("{n}", String(picked.preview.pages))}` : ""}</span>
              {picked.preview && <span className="suf-note">{text.documents.previewHint}</span>}
            </span>
          </div>
        )}
        <div className="suf-slot__actions">
          <FileTrigger acceptedFileTypes={[".pdf", "application/pdf"]} onSelect={(list) => onChoose(list ? Array.from(list)[0] : undefined)}>
            <Button className="btn btn--secondary suf-slot__pick" isDisabled={disabled} aria-label={`${picked ? text.documents.change : text.documents.choose}: ${name}`}
              aria-describedby={hint ? `suf-slot-${k}-hint` : undefined}>
              {picked ? text.documents.change : text.documents.choose}
            </Button>
          </FileTrigger>
          {picked && <Button className="btn btn--tertiary" onPress={onRemove} isDisabled={disabled} aria-label={`${text.documents.remove}: ${name}`}>{text.documents.remove}</Button>}
          <span className="suf-slot__drop" aria-hidden="true">{text.documents.drop}</span>
        </div>
      </DropZone>
    </>
  );
}

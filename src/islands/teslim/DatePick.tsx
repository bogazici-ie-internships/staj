// The calendar beside a date's three boxes on the Devlet Katkısı step (maintainer, 2026-11-28). The boxes stay: typing
// still works and they are what the checks read. The "Takvimden seç" button (Submission.tsx) opens this month view in
// the page's language (Monday first), at the day contract.ts › datePickRange() gives, offering only the days the checks
// accept; picking a day fills all three boxes (the caller) and closes it, focus back on the button. Escape or a click
// outside closes it unchanged. Its own chunk, fetched when the step opens and rendered only once loaded (Submission.tsx):
// most students never see the step, and the date library is most of this chunk.
import { parseDate } from "@internationalized/date";
import type { RefObject } from "react";
import {
  Button, Calendar, CalendarCell, CalendarGrid, CalendarGridBody, CalendarGridHeader, CalendarHeaderCell, Dialog, Heading,
  I18nProvider, Popover,
} from "react-aria-components";
import { Icon } from "../../icons/Icon";
import type { Lang } from "../../lib/dates";

export interface DateCalendarProps {
  lang: Lang;
  /** The field's label: the dialog's name. */ label: string;
  /** ISO dates from datePickRange(): the date the boxes hold (""), where it opens, the first and last day offered. */
  value: string; focus: string; min: string; max: string;
  /** The "Takvimden seç" button: the popover sits under it and focus returns to it. */ triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPick: (y: number, m: number, d: number) => void;
}

export default function DateCalendar(p: DateCalendarProps) {
  return (
    // The locale wraps the popover too: its hidden dismiss buttons are named in the page's language, not the browser's.
    <I18nProvider locale={p.lang === "tr" ? "tr-TR" : "en-GB"}>
      <Popover className="suf-cal-pop" triggerRef={p.triggerRef} isOpen onOpenChange={(o) => { if (!o) p.onClose(); }}
        placement="bottom start" offset={8} containerPadding={12}>
        <Dialog className="suf-cal-dialog" aria-label={p.label}>
          <Calendar className="suf-cal" autoFocus value={p.value ? parseDate(p.value) : null}
            defaultFocusedValue={parseDate(p.focus)} minValue={parseDate(p.min)} maxValue={parseDate(p.max)}
            onChange={(d) => p.onPick(d.year, d.month, d.day)}>
            <header className="suf-cal__head">
              <Button slot="previous" className="suf-cal__nav"><Icon name="chevron-left" size={20} /></Button>
              <Heading className="suf-cal__title" />
              <Button slot="next" className="suf-cal__nav"><Icon name="chevron-right" size={20} /></Button>
            </header>
            <CalendarGrid className="suf-cal__grid" weekdayStyle="short">
              <CalendarGridHeader>{(day) => <CalendarHeaderCell className="suf-cal__wd">{day}</CalendarHeaderCell>}</CalendarGridHeader>
              <CalendarGridBody>{(date) => <CalendarCell date={date} className="suf-cal__day" />}</CalendarGridBody>
            </CalendarGrid>
          </Calendar>
        </Dialog>
      </Popover>
    </I18nProvider>
  );
}

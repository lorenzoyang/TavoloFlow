import { Fragment, useState, type FormEvent } from "react";
import { Copy, Plus, X } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { saveOnlineHours } from "./api";
import { onlineMessages } from "./messages";
import {
  CLOSING_MINUTES,
  copyDay,
  formatMinute,
  hourRuns,
  OPENING_MINUTES,
  sameHours,
  WEEKDAYS,
  weekDraft,
  weekHours,
  type OnlineHour,
  type WeekDraft,
} from "./state";
import type { SettingsCardProps } from "./settings-card";
import { useCardEditor } from "./useCardEditor";

// OWNER: the week of hours. Folded, the card shows a summary; the form opens from its edit button
// and folds again after a save or Cancel.
export function HoursSettingsCard({ settings, busy, send, feedback, edited }: SettingsCardProps) {
  const language = useStaffLanguage();
  const m = onlineMessages[language];
  const { editing, headingRef, editRef, open, close } = useCardEditor(edited);
  const [draft, setDraft] = useState<WeekDraft | null>(null);
  const [error, setError] = useState("");
  const week = draft ?? weekDraft(settings.hours);
  const parsed = weekHours(week);
  const unchanged = draft === null || (parsed.ok && sameHours(parsed.hours, settings.hours));
  // The day whose slots the copy dialog offers to other days; kept while the dialog closes, and
  // counted so each opening starts with every other day ticked again.
  const [copying, setCopying] = useState<{ from: number; open: boolean; n: number } | null>(null);
  const change = (next: WeekDraft) => {
    edited();
    setError("");
    setDraft(next);
  };
  const edit = (weekday: number, slots: WeekDraft[number]) => change({ ...week, [weekday]: slots });
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!parsed.ok) {
      setError(m.weekProblem(m.weekdays[parsed.weekday - 1], parsed.problem));
      return;
    }
    setError("");
    send(
      (signal) => saveOnlineHours(parsed.hours, signal),
      () => {
        setDraft(null);
        close();
      },
    );
  }
  function cancel() {
    setDraft(null);
    setError("");
    close();
  }
  const heading = (
    <h2 ref={headingRef} tabIndex={-1} className="font-semibold outline-none">
      {m.hoursTitle}
    </h2>
  );
  if (!editing)
    return (
      <Card>
        <CardContent className="space-y-4">
          {heading}
          <HoursSummary hours={settings.hours} />
          {feedback}
          <Button ref={editRef} variant="outline" onClick={open}>
            {settings.hours.length ? m.editHours : m.setUpHours}
          </Button>
        </CardContent>
      </Card>
    );
  return (
    <Card>
      <CardContent>
        <form className="space-y-4" onSubmit={save} noValidate>
          <div className="space-y-1">
            {heading}
            <p className="text-sm leading-6 text-muted-foreground">{m.hoursHint}</p>
          </div>
          <div className="divide-y">
            {WEEKDAYS.map((weekday) => {
              const day = m.weekdays[weekday - 1];
              const slots = week[weekday];
              return (
                // min-w-0: a fieldset otherwise grows to its content's minimum width, pushing the
                // time inputs and the remove button out of narrow cards.
                <fieldset key={weekday} disabled={busy} className="min-w-0 space-y-2 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <legend className="font-medium">{day}</legend>
                    {slots.length === 0 && (
                      <span className="text-sm text-muted-foreground">{m.closedDay}</span>
                    )}
                  </div>
                  {/* One line per slot; only the first shows its labels, the others keep them
                      for screen readers. */}
                  {slots.map((slot, index) => (
                    <div key={index} className="flex items-end gap-2">
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <Label
                          htmlFor={`opens-${weekday}-${index}`}
                          className={cn("text-xs", index > 0 && "sr-only")}
                        >
                          {m.opens}
                        </Label>
                        <TimeSelect
                          id={`opens-${weekday}-${index}`}
                          minutes={OPENING_MINUTES}
                          value={slot.opens}
                          onChange={(opens) =>
                            edit(
                              weekday,
                              slots.map((s, i) => (i === index ? { ...s, opens } : s)),
                            )
                          }
                        />
                      </div>
                      <span
                        aria-hidden="true"
                        className="flex h-11 items-center text-muted-foreground"
                      >
                        –
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <Label
                          htmlFor={`closes-${weekday}-${index}`}
                          className={cn("text-xs", index > 0 && "sr-only")}
                        >
                          {m.closes}
                        </Label>
                        <TimeSelect
                          id={`closes-${weekday}-${index}`}
                          minutes={CLOSING_MINUTES}
                          value={slot.closes}
                          onChange={(closes) =>
                            edit(
                              weekday,
                              slots.map((s, i) => (i === index ? { ...s, closes } : s)),
                            )
                          }
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={m.removeSlot(day, index + 1)}
                        onClick={() =>
                          edit(
                            weekday,
                            slots.filter((_, i) => i !== index),
                          )
                        }
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    {slots.length < 2 && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() =>
                          edit(weekday, [
                            ...slots,
                            // 12:00–14:30, then 19:00–22:00.
                            slots.length === 0
                              ? { opens: 720, closes: 870 }
                              : { opens: 1140, closes: 1320 },
                          ])
                        }
                      >
                        <Plus />
                        {m.addSlot}
                      </Button>
                    )}
                    {/* Most restaurants keep the same hours on most days. */}
                    {slots.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() =>
                          setCopying((last) => ({
                            from: weekday,
                            open: true,
                            n: (last?.n ?? 0) + 1,
                          }))
                        }
                      >
                        <Copy />
                        {m.copyDay}
                      </Button>
                    )}
                  </div>
                </fieldset>
              );
            })}
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {feedback}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || unchanged}>
              {m.saveHours}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {staffMessages[language].cancel}
            </Button>
          </div>
        </form>
        {copying && (
          <CopyDayDialog
            key={copying.n}
            from={copying.from}
            open={copying.open}
            busy={busy}
            close={() => setCopying({ ...copying, open: false })}
            copy={(to) => {
              change(copyDay(week, copying.from, to));
              setCopying({ ...copying, open: false });
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}

// A time of day as a menu of 24-hour quarter hours: a time input would show AM/PM on some devices.
function TimeSelect({
  id,
  minutes,
  value,
  onChange,
}: {
  id: string;
  minutes: readonly number[];
  value: number;
  onChange: (minute: number) => void;
}) {
  return (
    <NativeSelect
      id={id}
      className="w-full"
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {minutes.map((minute) => (
        <NativeSelectOption key={minute} value={minute}>
          {formatMinute(minute)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

// "周一至周五 12:00–14:30、19:00–22:00": days with the same slots share a line.
function HoursSummary({ hours }: { hours: OnlineHour[] }) {
  const m = onlineMessages[useStaffLanguage()];
  if (hours.length === 0) return <p className="text-sm text-muted-foreground">{m.hoursEmpty}</p>;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {hourRuns(hours).map((run) => (
        <Fragment key={run.from}>
          <dt className="font-medium">
            {run.from === run.to
              ? m.weekdays[run.from - 1]
              : m.dayRange(m.weekdays[run.from - 1], m.weekdays[run.to - 1])}
          </dt>
          <dd className={cn("tabular-nums", run.slots.length === 0 && "text-muted-foreground")}>
            {run.slots.length === 0
              ? m.closedDay
              : run.slots
                  .map((slot) => `${formatMinute(slot.opens)}–${formatMinute(slot.closes)}`)
                  .join(m.slotSeparator)}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

// Picks the days that take one day's slots: every other day starts ticked, the usual case.
function CopyDayDialog({
  from,
  open,
  busy,
  close,
  copy,
}: {
  from: number;
  open: boolean;
  busy: boolean;
  close: () => void;
  copy: (to: number[]) => void;
}) {
  const language = useStaffLanguage();
  const m = onlineMessages[language];
  const [to, setTo] = useState<number[]>(() => WEEKDAYS.filter((day) => day !== from));
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            {m.copyTitle(m.weekdays[from - 1])}
          </DialogTitle>
          <DialogDescription>{m.copyHint}</DialogDescription>
        </DialogHeader>
        <ul>
          {WEEKDAYS.filter((day) => day !== from).map((day) => (
            <li key={day}>
              <label className="flex min-h-11 items-center gap-3">
                <Checkbox
                  checked={to.includes(day)}
                  onCheckedChange={(checked) =>
                    setTo((days) =>
                      checked ? [...days, day] : days.filter((value) => value !== day),
                    )
                  }
                />
                {m.weekdays[day - 1]}
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {staffMessages[language].cancel}
          </Button>
          <Button disabled={busy || to.length === 0} onClick={() => copy(to)}>
            {m.copyConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

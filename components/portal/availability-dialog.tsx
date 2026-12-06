"use client";

import { useCallback, useId, useRef, useState } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { Button } from "@/components/ui/button";
import { OperationForm } from "./form";

type Shift = { id: string; startsAt: Date; endsAt: Date };
const field = "min-h-12 w-full min-w-0 rounded-lg border border-edge bg-white px-3 text-base text-ink";

function localParts(value: Date, zone: string) {
  const dateTime = Temporal.Instant.fromEpochMilliseconds(value.getTime()).toZonedDateTimeISO(zone).toPlainDateTime();
  return {
    date: dateTime.toPlainDate().toString(),
    time: dateTime.toPlainTime().toString({ smallestUnit: "minute" }),
  };
}

export function AvailabilityDialog({ zone, today, shift }: { zone: string; today: string; shift?: Shift }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();
  const [instance, setInstance] = useState(0);
  const [notice, setNotice] = useState("");
  const start = shift ? localParts(shift.startsAt, zone) : { date: today, time: "" };
  const end = shift ? localParts(shift.endsAt, zone) : { date: today, time: "" };
  const [dates, setDates] = useState({ start: start.date, end: end.date });
  const [times, setTimes] = useState({ start: start.time, end: end.time });
  const title = shift ? "Edit availability" : "Add availability";

  function open() {
    setInstance((value) => value + 1);
    setNotice("");
    setDates({ start: start.date, end: end.date });
    setTimes({ start: start.time, end: end.time });
    dialog.current?.showModal();
  }

  const finish = useCallback(() => {
    setNotice("Availability saved.");
    dialog.current?.close();
  }, []);

  return <>
    {shift ? <button type="button" aria-haspopup="dialog" className="min-h-11 text-left font-semibold underline" onClick={open}>{title}</button>
      : <Button type="button" aria-haspopup="dialog" className="min-h-11" onClick={open}>{title}</Button>}
    <span role="status" className="sr-only">{notice}</span>
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={noteId}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-edge bg-white p-0 text-ink shadow-xl backdrop:bg-black/50">
      <div className="p-4 sm:p-6">
        <h2 id={titleId} className="font-serif text-2xl font-semibold">{title}</h2>
        <p id={noteId} className="mt-1 text-sm text-muted">Times use {zone.replaceAll("_", " ")}.</p>
        <OperationForm key={instance} operation={shift ? "update-shift" : "add-availability"}
          label={shift ? "Save availability" : "Add shift"} className="mt-4" onSuccess={finish}>
          {shift && <input type="hidden" name="id" value={shift.id} />}
          <input type="hidden" name="startsAt" value={dates.start + "T" + times.start} />
          <input type="hidden" name="endsAt" value={dates.end + "T" + times.end} />
          {(["start", "end"] as const).map((part) => <fieldset key={part} className="min-w-0 rounded-xl border border-edge p-3">
            <legend className="px-1 text-sm font-semibold">{part === "start" ? "Starts" : "Ends"}</legend>
            <div className="grid min-w-0 gap-2 min-[400px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <label className="grid min-w-0 gap-1 text-sm font-medium">
                {part === "start" ? "Start date" : "End date"}
                <input aria-label={part === "start" ? "Start date" : "End date"} type="date" className={field}
                  value={dates[part]} min={part === "start" ? today : dates.start} required
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setDates((previous) => part === "start"
                      ? { start: value, end: previous.end === previous.start || previous.end < value ? value : previous.end }
                      : { ...previous, end: value });
                  }} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-medium">
                {part === "start" ? "Start time" : "End time"}
                <input aria-label={part === "start" ? "Start time" : "End time"} type="time" className={field}
                  step={60} value={times[part]} required onChange={(event) => {
                    const value = event.currentTarget.value;
                    setTimes((previous) => ({ ...previous, [part]: value }));
                  }} />
              </label>
            </div>
          </fieldset>)}
        </OperationForm>
        <div className="mt-4 flex flex-wrap items-start gap-3 border-t border-edge pt-3">
          <button type="button" className="min-h-11 px-2 text-sm font-medium underline underline-offset-4"
            onClick={() => dialog.current?.close()}>Cancel</button>
          {shift && <OperationForm key={"remove-" + instance} operation="withdraw-shift" label="Remove availability" onSuccess={finish}>
            <input type="hidden" name="id" value={shift.id} />
          </OperationForm>}
        </div>
      </div>
    </dialog>
  </>;
}

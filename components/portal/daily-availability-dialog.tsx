"use client";

import { useRef, useState, useId, useCallback } from "react";
import { hours, hourLabel } from "@/lib/booking/daily-schedule";
import { OperationForm } from "./form";

export function DailyAvailabilityDialog({ day, dayNumber, zone, selectedHours, maxBookings, booked, isToday, editable, outsideMonth, employeeId }: {
  day: string; dayNumber: number; zone: string; selectedHours: number[]; maxBookings: number | null;
  booked: number; isToday: boolean; editable: boolean; outsideMonth: boolean; employeeId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [instance, setInstance] = useState(0);
  const finish = useCallback(() => ref.current?.close(), []);
  const remaining = maxBookings === null ? null : Math.max(0, maxBookings - booked);
  const title = "Availability for " + day;
  return <>
    <button type="button" disabled={!editable} aria-label={title} aria-haspopup="dialog" aria-current={isToday ? "date" : undefined}
      className={"flex min-h-20 w-full flex-col items-center gap-1 rounded-lg border border-edge p-1 text-center text-xs disabled:opacity-50 " +
        (isToday ? "border-forest bg-cream " : outsideMonth ? "bg-cream/60 " : "bg-white ") + (editable ? "hover:border-forest" : "")}
      onClick={() => { setInstance((value) => value + 1); ref.current?.showModal(); }}>
      <span className="font-semibold text-sm">{dayNumber}</span>
      <span className={remaining === 0 ? "font-semibold text-red-800" : selectedHours.length ? "font-semibold text-forest" : "text-muted"}>
        {remaining === 0 ? "Full" : selectedHours.length ? selectedHours.length + " hr" : "Off"}</span>
      {booked > 0 && <span>{booked} booked</span>}
      {remaining !== null && remaining > 0 && <span>{remaining} left</span>}
    </button>
    <dialog ref={ref} aria-labelledby={id} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-2xl border border-edge bg-white p-4 text-ink shadow-xl backdrop:bg-black/50 sm:p-6">
      <h2 id={id} className="text-xl font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted">Times use {zone.replaceAll("_", " ")}. This date replaces your usual hours and any existing exception for that day.</p>
      <p className="mt-2 text-sm">{booked} booking{booked === 1 ? "" : "s"} already assigned. Existing bookings must stay covered.</p>
      <OperationForm key={instance} operation="daily-availability" label="Save availability" className="mt-4" onSuccess={finish}>
        {employeeId && <input type="hidden" name="employeeId" value={employeeId} />}
        <input type="hidden" name="day" value={day} />
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-semibold">Maximum bookings that day</legend>
          {[1, 2].map((amount) => <label key={amount} className="flex items-center gap-2 rounded-lg border border-edge p-3">
            <input type="radio" name="maxBookings" value={amount} defaultChecked={amount === (maxBookings ?? (booked > 1 ? 2 : 1))} required />
            {amount} booking{amount === 1 ? "" : "s"}
          </label>)}
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-2 font-semibold">Available hours</legend>
          {hours.map((hour) => <label key={hour} className="flex min-h-11 items-center gap-2 rounded-lg border border-edge px-2 py-2 text-sm">
            <input type="checkbox" name="hours" value={hour} defaultChecked={selectedHours.includes(hour)} /> {hourLabel(hour)}
          </label>)}
        </fieldset>
        <p className="text-xs text-muted">Uncheck every hour to take the day off. Once the daily limit is reached, the remaining time slots are automatically unavailable to customers.</p>
      </OperationForm>
      <button type="button" className="mt-3 min-h-11 text-sm font-medium underline" onClick={finish}>Cancel</button>
    </dialog>
  </>;
}

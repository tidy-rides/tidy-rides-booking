"use client";

import { useState } from "react";
import { OperationForm } from "./form";

type Rule = { weekday: number; startMinute: number; endMinute: number };
type Exception = { id: string; kind: "unavailable" | "modified"; startsOn: string; endsOn: string; startMinute: number | null; endMinute: number | null };
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const field = "min-h-11 min-w-0 w-full rounded-lg border border-edge bg-white px-2 py-2 text-base";
const button = "min-h-11 rounded-lg border border-edge bg-white px-3 py-2 text-sm font-semibold";
const time = (minute: number) => [Math.floor(minute % 1440 / 60), minute % 60].map((n) => String(n).padStart(2, "0")).join(":");
const minutes = (value: string) => /^\d{2}:\d{2}$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
function endAfter(start: number, end: number) { return end <= start ? end + 1440 : end; }

export function WeeklyScheduleEditor({ rules, employeeId }: { rules: Rule[]; employeeId?: string }) {
  const [rows, setRows] = useState(() => days.map((_, index) => {
    const rule = rules.find((r) => r.weekday === index + 1);
    return { enabled: Boolean(rule), start: time(rule?.startMinute ?? 1020), end: time(rule?.endMinute ?? 600) };
  }));
  const update = (index: number, patch: Partial<typeof rows[number]>) => setRows((old) => old.map((row, i) => i === index ? { ...row, ...patch } : row));
  const first = rows.find((row) => row.enabled);
  const payload = rows.flatMap((row, i) => row.enabled ? [{ weekday: i + 1, startMinute: minutes(row.start), endMinute: endAfter(minutes(row.start), minutes(row.end)) }] : []);
  return <OperationForm operation="weekly-availability" label="Save weekly schedule">
    {employeeId && <input type="hidden" name="employeeId" value={employeeId} />}
    <input type="hidden" name="rules" value={JSON.stringify(payload)} />
    <div className="grid gap-2">
      {rows.map((row, index) => <fieldset key={days[index]} className="min-w-0 rounded-lg border border-edge p-3">
        <label className="flex min-h-9 items-center gap-3 font-semibold">
          <input type="checkbox" aria-label={days[index] + " available"} checked={row.enabled} onChange={(e) => update(index, { enabled: e.target.checked })} />
          {days[index]} {!row.enabled && <span className="ml-auto text-xs font-normal text-muted">Unavailable</span>}
        </label>
        {row.enabled && <div className="grid grid-cols-2 gap-2">
          <label className="grid min-w-0 gap-1 text-xs font-medium">Starts
            <input type="time" aria-label={days[index] + " start time"} className={field} required value={row.start} onChange={(e) => update(index, { start: e.target.value })} />
          </label>
          <label className="grid min-w-0 gap-1 text-xs font-medium">Ends
            <input type="time" aria-label={days[index] + " end time"} className={field} required value={row.end} onChange={(e) => update(index, { end: e.target.value })} />
          </label>
          {minutes(row.end) <= minutes(row.start) && <p className="col-span-2 text-xs font-medium text-forest">Ends the next day</p>}
        </div>}
      </fieldset>)}
    </div>
    <button type="button" className={button + " justify-self-start disabled:opacity-50"} disabled={!first} onClick={() => {
      if (first) setRows((old) => old.map((row) => row.enabled ? { ...row, start: first.start, end: first.end } : row));
    }}>Copy first available day’s hours to enabled days</button>
  </OperationForm>;
}

export function ExceptionEditor({ today, employeeId, exception }: { today: string; employeeId?: string; exception?: Exception }) {
  const [kind, setKind] = useState<Exception["kind"]>(exception?.kind ?? "unavailable");
  const [startDate, setStartDate] = useState(exception?.startsOn && exception.startsOn >= today ? exception.startsOn : today);
  const [endDate, setEndDate] = useState(exception?.endsOn && exception.endsOn >= today ? exception.endsOn : today);
  const [start, setStart] = useState(time(exception?.startMinute ?? 1020));
  const [end, setEnd] = useState(time(exception?.endMinute ?? 600));
  return <OperationForm operation="availability-exception" label={exception ? "Save exception" : "Add exception"}>
    {employeeId && <input type="hidden" name="employeeId" value={employeeId} />}
    {exception && <input type="hidden" name="id" value={exception.id} />}
    <label className="grid gap-1 text-sm font-medium">Exception type
      <select name="kind" className={field} value={kind} onChange={(e) => setKind(e.target.value as Exception["kind"])}>
        <option value="unavailable">Day off / vacation</option><option value="modified">Modified hours</option>
      </select>
    </label>
    <label className="grid gap-1 text-sm font-medium">{kind === "modified" ? "Date" : "First day off"}
      <input className={field} type="date" name="startsOn" min={today} required value={startDate}
        onChange={(e) => { const value = e.target.value; setStartDate(value); if (endDate < value) setEndDate(value); }} />
    </label>
    {kind === "unavailable" ? <label className="grid gap-1 text-sm font-medium">Last day off (inclusive)
      <input className={field} type="date" min={startDate} name="endsOn" value={endDate} required onChange={(e) => setEndDate(e.target.value)} />
    </label> : <>
      <input type="hidden" name="endsOn" value={startDate} />
      <div className="grid grid-cols-2 gap-2">
        <label className="grid min-w-0 gap-1 text-sm font-medium">Starts
          <input type="time" className={field} value={start} required onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">Ends
          <input type="time" className={field} value={end} required onChange={(e) => setEnd(e.target.value)} />
        </label>
        {minutes(end) <= minutes(start) && <p className="col-span-2 text-xs font-medium text-forest">Ends the next day</p>}
      </div>
    </>}
    <input type="hidden" name="startMinute" value={kind === "unavailable" ? "" : String(minutes(start))} />
    <input type="hidden" name="endMinute" value={kind === "unavailable" ? "" : String(endAfter(minutes(start), minutes(end)))} />
    <p className="text-xs text-muted">{kind === "unavailable" ? "Blocks the full dates, including overlapping overnight shifts." :
      "Replaces regular and one-off shifts starting on this date. A shift that began the previous day is unchanged; use a day off to block an entire date."}</p>
  </OperationForm>;
}

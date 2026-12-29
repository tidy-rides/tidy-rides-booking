"use client";

import { useState } from "react";
import { BookingIcon } from "./booking-icons";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });

export function BookingCalendar({ days, value, onChange, timeZone, enabled }: {
  days: string[]; timeZone: string; enabled: boolean; value: string; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState("");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const current = new Date(today.slice(0, 7) + "-01T00:00:00Z");
  const last = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 1, 1));
  const lastAvailable = [...days].sort().at(-1);
  const end = lastAvailable && lastAvailable.slice(0, 7) > last.toISOString().slice(0, 7)
    ? new Date(lastAvailable.slice(0, 7) + "-01T00:00:00Z") : last;
  const months: string[] = [];
  for (const date = new Date(current); date <= end; date.setUTCMonth(date.getUTCMonth() + 1)) months.push(date.toISOString().slice(0, 7));
  const month = months.includes(viewMonth) ? viewMonth : (value || [...days].sort()[0] || today).slice(0, 7);
  const index = months.indexOf(month);
  const first = month ? new Date(month + "-01T00:00:00Z") : null;
  const count = first ? new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate() : 0;

  return <div className="booking-date" onKeyDown={(event) => {
    if (event.key === "Escape" && open) {
      setOpen(false);
      document.getElementById("booking-date-trigger")?.focus();
    }
  }}>
    <span id="booking-date-label">Select date</span>
    <button id="booking-date-trigger" type="button" className="booking-input booking-date-trigger" aria-labelledby="booking-date-label booking-date-value"
      aria-expanded={open && Boolean(first)} aria-controls="booking-date-calendar" disabled={!enabled} onClick={() => setOpen(!open)}>
      <span id="booking-date-value">{value ? dayLabel.format(new Date(value + "T00:00:00Z")) : "Select a date"}</span>
      <BookingIcon kind="calendar" size={22} />
    </button>
    {open && first && <div id="booking-date-calendar" className="booking-calendar" role="group" aria-label="Choose a date">
      <div className="booking-calendar-heading">
        <button type="button" aria-label="Previous month" disabled={index <= 0} onClick={() => setViewMonth(months[index - 1])}>‹</button>
        <strong aria-live="polite">{monthLabel.format(first)}</strong>
        <button type="button" aria-label="Next month" disabled={index >= months.length - 1} onClick={() => setViewMonth(months[index + 1])}>›</button>
      </div>
      {!days.some((day) => day.startsWith(month)) && <p className="text-sm">No appointments available this month.</p>}
      <div className="booking-calendar-grid">
        {weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}
        {Array.from({ length: first.getUTCDay() }, (_, day) => <span key={"blank-" + day} />)}
        {Array.from({ length: count }, (_, index) => {
          const number = index + 1;
          const date = month + "-" + String(number).padStart(2, "0");
          return <button key={date} type="button" disabled={!days.includes(date)}
            aria-label={dayLabel.format(new Date(date + "T00:00:00Z"))} aria-pressed={date === value}
            onClick={() => { onChange(date); setOpen(false); document.getElementById("booking-date-trigger")?.focus(); }}>{number}</button>;
        })}
      </div>
    </div>}
  </div>;
}

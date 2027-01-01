"use client";
import { useRef, type ReactNode } from "react";
export function JobCalendarDialog({ title, time, earnings, muted, children }: { title: string; time: string; earnings?: string; muted: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" aria-label={time + " · " + title} onClick={() => dialog.current?.showModal()} className={"w-full rounded border px-0.5 py-1.5 text-left text-[10px] sm:px-2 sm:text-xs font-semibold " + (muted ? "border-gray-300 bg-gray-100 text-gray-500" : "border-edge bg-cream text-ink")}><span className="block break-words">{time}</span><span className="hidden break-all sm:block">{title}</span>{earnings && <span className="hidden text-right tabular-nums sm:block">{earnings}</span>}</button>
    <dialog ref={dialog} className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border border-edge bg-white p-4 text-ink backdrop:bg-black/50" aria-label={time + " · " + title}>
      <div className="mb-2 flex justify-between gap-3"><h2 className="font-semibold">Booking details</h2><button type="button" className="underline" onClick={() => dialog.current?.close()}>Close</button></div>
      {children}
    </dialog>
  </>;
}

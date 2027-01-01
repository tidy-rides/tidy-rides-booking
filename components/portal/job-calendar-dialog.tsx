"use client";
import { useRef, type ReactNode } from "react";
export function JobCalendarDialog({ title, earnings, muted, children }: { title: string; earnings?: string; muted: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" onClick={() => dialog.current?.showModal()} className={"w-full rounded border px-2 py-2 text-left text-xs font-semibold " + (muted ? "border-gray-300 bg-gray-100 text-gray-500" : "border-edge bg-cream text-ink")}><span>{title}</span>{earnings && <span className="block text-right tabular-nums">{earnings}</span>}</button>
    <dialog ref={dialog} className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border border-edge bg-white p-4 text-ink backdrop:bg-black/50" aria-label={title}>
      <div className="mb-2 flex justify-between gap-3"><h2 className="font-semibold">Booking details</h2><button type="button" className="underline" onClick={() => dialog.current?.close()}>Close</button></div>
      {children}
    </dialog>
  </>;
}

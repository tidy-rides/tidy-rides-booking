"use client";

import { useRef } from "react";
import { BookingTermsContent } from "./booking-terms-content";
import { Button } from "./ui/button";

export function BookingTermsDialog({ url, builtIn, accepted, onChange }: {
  url: string; builtIn: boolean; accepted: boolean; onChange: (accepted: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <label className="booking-check">
      <input type="checkbox" name="terms" required checked={accepted} onChange={(event) => onChange(event.target.checked)} />
      <span>I accept the <a className="font-medium underline underline-offset-2" href={url} aria-haspopup="dialog" onClick={(event) => {
        if (!dialog.current?.showModal) return;
        event.preventDefault();
        dialog.current.showModal();
      }}>booking terms</a>.</span>
    </label>
    <dialog ref={dialog} aria-labelledby="booking-terms-heading"
      className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-xl border border-edge bg-white p-6 text-ink backdrop:bg-ink/55">
      <h2 id="booking-terms-heading" className="mb-4 font-serif text-3xl">Booking terms</h2>
      {builtIn ? <BookingTermsContent /> : <>
        <iframe title="Booking terms document" src={url} loading="lazy" sandbox="" className="h-[55vh] w-full rounded border border-edge" />
        <a href={url} target="_blank" rel="noopener noreferrer" className="mt-3 block text-sm underline">Open terms in a new tab</a>
      </>}
      <div className="mt-6 flex flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>Close</Button>
        <Button type="button" onClick={() => { onChange(true); dialog.current?.close(); }}>Accept booking terms</Button>
      </div>
    </dialog>
  </>;
}

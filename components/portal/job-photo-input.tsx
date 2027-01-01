"use client";
import { useState } from "react";
import { jobPhotoMaxBytes, jobPhotoMaxCount } from "@/lib/booking/progress";

async function compress(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    for (const side of [1280, 960, 720, 480, 320]) {
      const ratio = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("Image processing unavailable.");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", 0.72).split(",")[1];
      if (jpeg && jpeg.length <= 4 * Math.floor(jobPhotoMaxBytes / 3)) return jpeg;
    }
    throw new Error("Image too large.");
  } finally { URL.revokeObjectURL(url); }
}

export function JobPhotoInput({ kind }: { kind: "cleaning" | "dropoff" }) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function add(files: File[]) {
    if (!files.length) return;
    if (photos.length + files.length > jobPhotoMaxCount) { setError("Maximum 10 photos."); return; }
    setBusy(true); setError("");
    try { setPhotos([...photos, ...await Promise.all(files.map(compress))]); }
    catch { setError("Could not read the images. Try taking another photo or choosing a JPEG."); }
    finally { setBusy(false); }
  }
  return <fieldset className="grid gap-2">
    <legend className="font-semibold">{kind === "cleaning" ? "Cleaning images" : "Drop off images (proof of delivery)"}</legend>
    <p className="text-sm text-muted">Take or upload 1–10 photos before continuing. {photos.length}/10 added.</p>
    <label className="text-sm">Take photo <input type="file" accept="image/*" capture="environment" disabled={busy || photos.length >= 10} onChange={e => { void add(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; }} /></label>
    <label className="text-sm">Upload images <input type="file" accept="image/*" multiple disabled={busy || photos.length >= 10} onChange={e => { void add(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; }} /></label>
    {busy && <p role="status">Preparing images…</p>}
    {error && <p role="alert">{error}</p>}
    <div className="grid grid-cols-3 gap-2">{photos.map((photo, i) => <div key={i}>
      <input type="hidden" name="photos" value={photo} />
      <img src={"data:image/jpeg;base64," + photo} alt={"Photo " + (i + 1)} className="aspect-square w-full rounded object-cover" />
      <button type="button" disabled={busy} className="text-sm underline" onClick={() => setPhotos(photos.filter((_, j) => i !== j))}>Remove</button>
    </div>)}</div>
  </fieldset>;
}

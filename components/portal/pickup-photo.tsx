"use client";

import { useRef, useState } from "react";
import { pickupPhotoMaxBytes } from "@/lib/booking/progress";

async function preparePhoto(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    for (const maxSide of [1280, 960, 640]) {
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Image editing is unavailable.");
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const base64 = canvas.toDataURL("image/jpeg", 0.74).split(",")[1];
      if (base64 && base64.length <= 4 * Math.floor(pickupPhotoMaxBytes / 3)) return base64;
    }
    throw new Error("The photo is too large.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PickupPhoto() {
  const payload = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <div className="grid gap-2">
    <input type="hidden" name="photo" ref={payload} />
    <label className="grid gap-1 text-sm font-medium">
      Pickup photo
      <input type="file" accept="image/*" capture="environment" disabled={busy}
        className="max-w-full text-sm file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-cream file:px-3 file:font-semibold"
        onChange={async (event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          if (!file || !payload.current) return;
          payload.current.value = "";
          setBusy(true);
          setMessage("Preparing pickup photo…");
          try {
            const image = await preparePhoto(file);
            if (!payload.current) return;
            payload.current.value = image;
            setMessage("Saving pickup…");
            payload.current.form?.requestSubmit();
          } catch {
            setMessage("Couldn’t read the photo. Take another photo or choose a JPEG image.");
          } finally {
            input.value = "";
            setBusy(false);
          }
        }} />
    </label>
    <p className="text-sm text-muted">Taking or choosing a photo saves this pickup and includes the photo in the customer email.</p>
    {message && <p className="text-sm" role="status">{message}</p>}
  </div>;
}

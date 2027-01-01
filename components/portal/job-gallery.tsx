import { photoMetadata } from "@/lib/booking/job-photos";
export async function JobGallery({ bookingId }: { bookingId: string }) {
  const photos = await photoMetadata(bookingId);
  return <>{(["cleaning", "dropoff"] as const).map(kind => {
    const images = photos.filter(photo => photo.kind === kind);
    return images.length > 0 && <section key={kind} className="grid gap-2">
      <h4 className="font-semibold">{kind === "cleaning" ? "Cleaning Images" : "Drop off Images"}</h4>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{images.map(({ id, position }) => <a key={id} href={"/api/job-photos/" + id} target="_blank" rel="noreferrer">
        <img src={"/api/job-photos/" + id} loading="lazy" alt={kind + " photo " + position} className="aspect-square w-full rounded-lg object-cover" />
      </a>)}</div>
    </section>;
  })}</>;
}

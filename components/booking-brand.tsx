import Image from "next/image";

export function BookingBrand({ embedded = false }: { embedded?: boolean }) {
  const logo = <Image src="/brand/tidy-rides-logo.webp" alt="Tidy Rides — For the Messy Years" width={88} height={88}
    className="booking-brand-logo" unoptimized priority />;
  return embedded ? <div className="booking-brand">{logo}</div> : <a className="booking-brand" href="/book">{logo}</a>;
}

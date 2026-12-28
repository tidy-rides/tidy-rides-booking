import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Tidy Rides Booking", icons: { icon: { url: "/favicon.ico?v=2", type: "image/x-icon", sizes: "16x16 32x32 48x48" } } };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}

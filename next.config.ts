import type { NextConfig } from "next";

const embedOrigins = (process.env.BOOKING_EMBED_ORIGINS ?? "").split(",")
  .map((value) => value.trim()).filter(Boolean).map((value) => {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value) {
      throw new Error("BOOKING_EMBED_ORIGINS must contain exact HTTPS origins");
    }
    return url.origin;
  });

const config: NextConfig = {
  async headers() {
    const framePolicy = (source: string, ancestors: string) => ({
      source,
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors " + ancestors },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    });
    return [
      framePolicy("/:path*", "'none'"),
      framePolicy("/embed/book", embedOrigins.join(" ") || "'none'"),
      { source: "/:privatePage(manage-booking|pay-booking)", headers: [
        { key: "Cache-Control", value: "private, no-store" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ] },
      { source: "/employee/setup-password", headers: [
        { key: "Cache-Control", value: "private, no-store" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ] },
      { source: "/employee-sw.js", headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Type", value: "application/javascript; charset=utf-8" },
      ] },
    ];
  },
};

export default config;

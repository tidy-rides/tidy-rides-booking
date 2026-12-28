import type { Appearance } from "@stripe/stripe-js";

// Stripe renders its secure fields in its own iframe; CSS cannot reach those fields.
export const bookingStripeAppearance: Appearance = {
  theme: "stripe",
  variables: {
    colorPrimary: "#3451c5",
    colorText: "#1f2350",
    colorBackground: "#ffffff",
    colorDanger: "#991b1b",
    fontFamily: "DM Sans, Arial, sans-serif",
    borderRadius: "10px",
  },
  rules: {
    ".Input": { borderColor: "#969bb7" },
    ".Input:focus": { borderColor: "#3451c5", boxShadow: "0 0 0 2px #bfd8ff" },
  },
};

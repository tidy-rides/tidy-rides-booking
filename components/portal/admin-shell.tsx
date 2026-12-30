import type { ReactNode } from "react";
import { ModuleShell } from "./module-shell";

const modules = [
  ["dashboard", "Dashboard"],
  ["jobs", "Bookings"],
  ["create-booking", "Create booking"],
  ["requests", "Change requests"],
  ["contractors", "Contractors"],
  ["schedule", "Shift calendar"],
  ["windows", "Appointment windows"],
  ["reports", "Reports"],
  ["promo-codes", "Promo codes"],
  ["promo-report", "Promo code report"],
  ["coverage", "ZIP coverage"],
  ["catalog", "Catalog and pricing"],
] as const;

export function AdminShell({ selected, email, children }: { selected: string; email: string; children: ReactNode }) {
  return <ModuleShell selected={selected} email={email} modules={modules} base="/admin" label="Admin modules">
    {children}
  </ModuleShell>;
}


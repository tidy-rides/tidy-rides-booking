import type { Metadata, Viewport } from "next";
import { EmployeeAppProvider } from "@/components/portal/employee-app";

export const metadata: Metadata = {
  title: "Tidy Rides Employee",
  manifest: "/employee-app/manifest.webmanifest",
  icons: {
    icon: "/employee-app/icon-192.png",
    apple: "/employee-app/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "Tidy Rides", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2f6b4f", viewportFit: "cover" };

export default function EmployeeLayout({ children }: { children: React.ReactNode }) {
  return <EmployeeAppProvider>
    <div className="employee-app-frame">{children}</div>
  </EmployeeAppProvider>;
}

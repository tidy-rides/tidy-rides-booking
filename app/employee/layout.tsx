import type { Metadata, Viewport } from "next";
import { EmployeeAppProvider } from "@/components/portal/employee-app";

export const metadata: Metadata = {
  title: "Tidy Rides Employee",
  manifest: "/employee-app/manifest.webmanifest",
  icons: {
    icon: { url: "/favicon.ico?v=2", type: "image/x-icon", sizes: "16x16 32x32 48x48" },
    apple: { url: "/employee-app/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" },
  },
  appleWebApp: { capable: true, title: "Tidy Rides", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#4A6CF7", viewportFit: "cover" };

export default function EmployeeLayout({ children }: { children: React.ReactNode }) {
  return <EmployeeAppProvider>
    <div className="employee-app-frame">{children}</div>
  </EmployeeAppProvider>;
}

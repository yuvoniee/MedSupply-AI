import "./globals.css";
import type { Metadata, Viewport } from "next";
import RegisterSW from "@/components/RegisterSW.tsx";

export const metadata: Metadata = {
  title: "MedSupply AI · Medicine Supply Intelligence",
  description: "Predict medicine shortages, prevent expiry waste and redistribute stock across facilities.",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "MedSupply", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2563eb" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}<RegisterSW /></body>
    </html>
  );
}

import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "MedSupply AI · Medicine Supply Intelligence",
  description: "Predict medicine shortages, prevent expiry waste and redistribute stock across facilities.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

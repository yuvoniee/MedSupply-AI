import "./globals.css";
import type { Metadata, Viewport } from "next";
import RegisterSW from "@/components/RegisterSW.tsx";
import ErrorReporter from "@/components/ErrorReporter.tsx";

export const metadata: Metadata = {
  title: "MedSupply AI · Medicine Supply Intelligence",
  description: "Predict medicine shortages, prevent expiry waste and redistribute stock across facilities.",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "MedSupply", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2563eb" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("medsupply-theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark");if(localStorage.getItem("medsupply-hc")==="1")document.documentElement.classList.add("hc");if(localStorage.getItem("medsupply-welcomed"))document.documentElement.classList.add("welcomed")}catch(e){}`,
          }}
        />
      </head>
      <body>
        {children}
        <RegisterSW />
        <ErrorReporter />
      </body>
    </html>
  );
}

import type { Metadata, Viewport } from "next";

import { PwaRegister } from "@/components/pwa-register";
import { Kr40AuthProvider } from "@/components/kr40-auth-provider";

import "./globals.css";

export const metadata: Metadata = {
  title: "KR40 · Korean to IW-FCV",
  description: "A 40-day Korean conversation cockpit for IW-FCV 2026.",
  applicationName: "KR40",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png", type: "image/png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f5f4ee",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Kr40AuthProvider>
          <PwaRegister />
          {children}
        </Kr40AuthProvider>
      </body>
    </html>
  );
}

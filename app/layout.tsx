import type { Metadata, Viewport } from "next";
import "./geist-fonts.css";
import "./globals.css";
import EnglishMeta from "./english/english-meta";

// The screen never zooms by double tap or pinch: pressing reload twice quickly had enlarged the page (owner, Oct 28).
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false };

export const metadata: Metadata = {
  title: "Tech Phase Research",
  description: "米国ハイテク株の速報、決算、目標株価、資料をまとめて確認できる日本語の米国株リサーチアプリです。",
  // Add to Home Screen: name, icon (180x180, opaque, square: iOS rounds the corners itself) and the web app manifest.
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/favicon.ico", sizes: "any" }], apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }] },
  appleWebApp: { capable: true, title: "Tech Phase" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        <link rel="preload" href="/fonts/geist/caa3a2e1cccd8315-s.p.09~u27dqhyhd6.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/geist/797e433ab948586e-s.p.08e28id.o-okb.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className="min-h-full">{children}<EnglishMeta /></body>
    </html>
  );
}

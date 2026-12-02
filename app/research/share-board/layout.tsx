import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

// The page itself is a client component, so its browser-tab title is set here.
export const metadata: Metadata = { title: "シェアボード | Tech Phase Research" };
/** viewport-fit=cover, so the browser reports the status bar's real top inset and the top row is kept clear of it (share-board-6-1202 §1);
 * the rest is the site's own viewport (app/layout.tsx). */
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}

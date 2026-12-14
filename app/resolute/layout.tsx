import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import ResoluteHtmlLang from "./html-lang";
import ResoluteLinkTitle from "./resolute-title";
const sans = localFont({src:"./fonts/noto-sans-jp.woff2",weight:"100 900",display:"swap",preload:false,variable:"--font-resolute-sans"});
const serif = localFont({src:"./fonts/noto-serif-jp.woff2",weight:"200 900",display:"swap",preload:false,variable:"--font-resolute-serif"});
// The landing page's RESOLUTE wordmark only (owner, Dec 14: it changed size after the page opened, as the large serif swapped in): its eight
// letters, preloaded and never drawn in a stand-in font.
const wordmark = localFont({src:"./fonts/resolute-wordmark.woff2",weight:"200 900",display:"block",preload:true,adjustFontFallback:false,variable:"--font-resolute-wordmark"});
/** RESOLUTE can be put on the home screen as its own app (own name, icon and scope), separate from Tech Phase. */
export const metadata: Metadata = {
 manifest: "/resolute.webmanifest",
 icons: { icon: [{ url: "/resolute-192.png", sizes: "192x192", type: "image/png" }], apple: [{ url: "/resolute-180.png", sizes: "180x180", type: "image/png" }] },
 appleWebApp: { capable: true, title: "RESOLUTE" },
};
/** Without viewport-fit=cover the browser reports a top inset of 0, so an overlay bar over the page could never be detected. */
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover" };
export default function ResoluteLayout({children}:{children:ReactNode}) {
 return <div className={`${sans.variable} ${serif.variable} ${wordmark.variable}`}><ResoluteHtmlLang />{children}<ResoluteLinkTitle /></div>;
}

import type { MetadataRoute } from "next";
import { robotsDisallow } from "@/lib/site-indexing";

/**
 * robots.txt (production QA, Nov 24). Indexing is decided page by page with `robots: { index: false }` (most research pages, the home
 * page and the legal pages are noindex on purpose before launch). Crawlers must be able to open those pages to see their noindex, so
 * robots.txt does not block them; it only keeps crawlers off the APIs and the owner-only operator pages (404 for everyone else).
 * No sitemap: the home page and most pages are deliberately noindex, so a sitemap would list pages that are not meant to be indexed.
 * Launch switch (owner, Dec 11; lib/site-indexing.ts): with SITE_INDEXING=public the member, post-purchase and operator screens are
 * disallowed too. Unset, the file is exactly the pre-launch one.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: robotsDisallow(),
    },
  };
}

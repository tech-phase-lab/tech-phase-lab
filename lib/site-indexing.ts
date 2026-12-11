import type { Metadata } from "next";

/**
 * Search-engine indexing switch (owner order, Dec 11: index the public pages at the public launch).
 *
 * One deployment variable decides it: SITE_INDEXING=public turns indexing on for the public pages listed in PUBLIC_INDEXABLE_PATHS.
 * Unset, or any other value, keeps today's behaviour exactly: every page keeps the robots metadata it had before this switch and
 * robots.txt stays the same (tests/site-indexing-switch.test.mjs). The value is read on the server only (no NEXT_PUBLIC_ prefix),
 * so turning it on or off is a variable change on Vercel production plus a redeploy; no visible UI changes either way.
 */
export const SITE_INDEXING_VARIABLE = "SITE_INDEXING";

type Env = Record<string, string | undefined>;

export function siteIndexingOn(env: Env = process.env): boolean {
  return env[SITE_INDEXING_VARIABLE]?.trim() === "public";
}

/** The robots metadata these public pages carried before the launch (noindex), kept while the switch is off. */
const PRE_LAUNCH_NOINDEX = { index: false, follow: false } as const;

/** Robots metadata for a public page: indexable when the switch is on, exactly the pre-launch noindex when it is off. */
export function publicPageRobots(env: Env = process.env): Metadata["robots"] {
  return siteIndexingOn(env) ? { index: true, follow: true } : { ...PRE_LAUNCH_NOINDEX };
}

/**
 * For private pages that today carry no robots metadata (member screens, PRO tools, account/billing): spread into their metadata.
 * Switch off: nothing is added (the page renders exactly as before). Switch on: noindex, nofollow.
 */
export function privatePageRobots(env: Env = process.env): { robots?: Metadata["robots"] } {
  return siteIndexingOn(env) ? { robots: { ...PRE_LAUNCH_NOINDEX } } : {};
}

/** Pages that become indexable when the switch is on (they were noindex before). */
export const PUBLIC_INDEXABLE_PATHS = [
  "/research", // Tech Phase home (techphase.app/ redirects here)
  "/resolute/lp", // RESOLUTE LP (Japanese)
  "/resolute/lp/en", // RESOLUTE LP (English)
  "/research/stocks", // stock search (FREE)
  "/research/quote/[ticker]", // stock page: price, chart, company introduction (FREE; holds the NVDA relationship-map free sample)
  "/research/calendar", // earnings / economic calendar (FREE)
  "/research/capital-map", // Capital Map (FREE per docs/TECH-PHASE-FREE-PRO-POLICY-2026-10-25.md)
  "/terms",
  "/privacy",
  "/commerce",
] as const;

/** Pages without robots metadata today that get noindex when the switch is on (member, PRO or account screens). */
export const PRIVATE_NOINDEX_WHEN_ON_PATHS = [
  "/research/account",
  "/research/account/billing",
  "/research/account/cancel",
  "/research/account/delivery",
  "/research/account/members",
  "/research/account/security",
  "/research/account/sign-up",
  "/research/notifications",
  "/research/compare",
  "/research/themes",
] as const;

/** robots.txt Disallow lines today (unchanged while the switch is off). */
const PRE_LAUNCH_DISALLOW = ["/api/", "/research/review", "/research/editorial", "/research/questions", "/research/intake"];

/** Added to robots.txt when the switch is on: operator tools, member screens and post-purchase screens (all also noindex). */
const LAUNCH_DISALLOW_EXTRA = [
  "/research/inbox-key",
  "/research/write",
  "/research/account",
  "/research/pro/thanks",
  "/research/watchlist",
  "/research/portfolio",
  "/research/notebook",
  "/research/notifications",
  "/resolute/news/owner",
  "/resolute/rizel-admin",
  "/resolute/review",
  "/resolute/notification-preview",
  "/resolute/recovery-check",
  "/resolute/ai-check",
  "/resolute/thanks",
  "/resolute/receive",
  "/resolute/bank",
  "/resolute/checkout",
  "/resolute/settings",
];

export function robotsDisallow(env: Env = process.env): string[] {
  return siteIndexingOn(env) ? [...PRE_LAUNCH_DISALLOW, ...LAUNCH_DISALLOW_EXTRA] : [...PRE_LAUNCH_DISALLOW];
}

/** next.config.ts headers: X-Robots-Tag noindex on every API route when the switch is on; nothing when it is off. */
export function apiNoindexHeaders(env: Env = process.env): { source: string; headers: { key: string; value: string }[] }[] {
  return siteIndexingOn(env) ? [{ source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }] : [];
}

// Site-wide security headers (owner request, Nov 19). The Content-Security-Policy was sent as Report-Only from Nov 19; it is
// enforced since Dec 7 (owner approval) after the production reports of Nov 30 – Dec 7 were reviewed (Clerk Protect's probe hosts,
// ROBOT PAYMENT's card form; see the PR). Violations are still reported (report-uri and report-to) to /api/csp-report and show in
// the Vercel logs as `csp-violation directive=... blocked=...`.
//
// A nonce policy (Next.js guide) would force every page to render per request (no static pages, no CDN cache), so this
// is an allow-list policy that keeps 'unsafe-inline' for scripts: Next.js and our boot scripts are inline. It still limits
// where scripts, connections and frames may come from, which is what protects the sign-in and payment pages.

export const CSP_HEADER_KEY = "Content-Security-Policy";
export const CSP_REPORT_PATH = "/api/csp-report";
/** The Reporting API group name (Reporting-Endpoints header + report-to directive). */
export const CSP_REPORT_GROUP = "csp";
/** ROBOT PAYMENT's card form (lib/membership/billing-client.ts ROBOT_PAYMENT_FORM_URL): the checkout pages POST to it. */
const ROBOT_PAYMENT = "https://credit.j-payment.co.jp";
const PRODUCTION_CLERK = "https://clerk.techphase.app";
const CLERK_PROTECT_SCRIPT = "https://cdn.protect.clerk.com";
const CLERK_PROTECT_PROBE = "https://*.client.protect.clerk.com:*";
/** PayPal's JS SDK for PRO's subscription button (owner, Dec 8; lib/membership/paypal-sdk.ts). The script comes from www.paypal.com
 * (and its assets from www.paypalobjects.com); the button frame and its logger are on www.paypal.com for a live client id and on
 * www.sandbox.paypal.com for a sandbox one (checked in Chrome with the SDK: those were the only hosts it used). */
const PAYPAL = "https://www.paypal.com";
const PAYPAL_OBJECTS = "https://www.paypalobjects.com";
const PAYPAL_SANDBOX = "https://www.sandbox.paypal.com";

/** The Clerk Frontend API host named by a publishable key (pk_live_/pk_test_ + base64("host$")); the key is public. */
export function clerkFrontendHost(publishableKey: string | undefined): string | null {
  const encoded = /^pk_(?:live|test)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey ?? "")?.[1];
  if (!encoded) return null;
  try {
    const host = Buffer.from(encoded, "base64").toString("utf8").replace(/\$$/, "");
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host.toLowerCase()}` : null;
  } catch { return null; }
}

export function contentSecurityPolicy({ clerk = PRODUCTION_CLERK, preview = false }: { clerk?: string | null; preview?: boolean } = {}) {
  const clerkHosts = [...new Set([PRODUCTION_CLERK, clerk ?? PRODUCTION_CLERK])];
  // Preview deployments use a Clerk development instance (telemetry) and the Vercel toolbar.
  const previewScript = preview ? ["https://vercel.live"] : [];
  const previewConnect = preview ? ["https://clerk-telemetry.com", "https://vercel.live", "wss://ws-us3.pusher.com"] : [];
  const previewFont = preview ? ["https://vercel.live", "https://assets.vercel.com"] : [];
  // Preview deployments use the PayPal sandbox app; production only the live one.
  const paypalFrames = preview ? [PAYPAL, PAYPAL_SANDBOX] : [PAYPAL];
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    // Clerk's script, Clerk Protect (seen on production /research, Nov 19) and Cloudflare Turnstile (Clerk bot protection on sign-up).
    // Clerk Protect also loads probe scripts from its per-visit hosts: the only report production sent from Dec 6 to Dec 7
    // (script-src-elem, *.client.protect.clerk.com). Without it an enforced policy would break Clerk's bot protection.
    ["script-src", ["'self'", "'unsafe-inline'", ...clerkHosts, CLERK_PROTECT_SCRIPT, CLERK_PROTECT_PROBE, "https://challenges.cloudflare.com", PAYPAL, PAYPAL_OBJECTS, ...previewScript]],
    // Inline style attributes are used throughout; /start loads Google Fonts.
    ["style-src", ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", ...previewScript]],
    // Notes / RIZEL'S DESK show owner-provided images from any HTTPS host; Clerk avatars; favicons.
    ["img-src", ["'self'", "data:", "blob:", "https:"]],
    ["font-src", ["'self'", "data:", "https://fonts.gstatic.com", ...previewFont]],
    // Clerk and Clerk Protect's probes (several ports); the monitor's price-target stream (Railway); direct uploads of DESK audio and photos (Cloudflare R2).
    ["connect-src", ["'self'", ...clerkHosts, CLERK_PROTECT_PROBE, "https://*.up.railway.app", "https://*.r2.cloudflarestorage.com", ...paypalFrames, ...previewConnect]],
    ["media-src", ["'self'", "blob:", "https:"]],
    // PayPal's subscription button is an iframe (PRO checkout); PayPal's approval opens in its own window, which CSP does not cover.
    ["frame-src", ["https://www.youtube-nocookie.com", "https://challenges.cloudflare.com", ...paypalFrames, ...previewScript]],
    // The notification service worker, the PDF viewer worker and Clerk's blob worker.
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    // ROBOT PAYMENT's card form: PRO and RESOLUTE card checkout leave with a top-level POST to it (production reports Dec 3–6:
    // form-action credit.j-payment.co.jp). PayPal is a plain navigation (location.assign), which form-action does not cover.
    ["form-action", ["'self'", ROBOT_PAYMENT]],
    ["frame-ancestors", ["'none'"]],
    ["report-uri", [CSP_REPORT_PATH]],
    ["report-to", [CSP_REPORT_GROUP]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}

/** Headers for every path. Stricter per-path rules listed after these (no-referrer) override them. */
export function siteSecurityHeaders(env: Record<string, string | undefined> = process.env) {
  return [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // The DESK voice memo records from the microphone on our own pages only.
    { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
    { key: "Reporting-Endpoints", value: `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"` },
    { key: CSP_HEADER_KEY, value: contentSecurityPolicy({ clerk: clerkFrontendHost(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY), preview: env.VERCEL_ENV === "preview" }) },
  ];
}

const KEYWORDS = new Set(["inline", "eval", "self", "data", "blob", "wasm-eval", "trusted-types-policy", "trusted-types-sink", "about", "filesystem", "mediastream"]);

/** Reduces a blocked URI to its host (or a CSP keyword). Paths, query strings and anything else are dropped. */
export function blockedHost(value: unknown): string {
  if (typeof value !== "string" || !value) return "none";
  const trimmed = value.trim().toLowerCase();
  if (KEYWORDS.has(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "wss:" || url.protocol === "ws:") return url.host.replace(/[^a-z0-9.:-]/g, "").slice(0, 100) || "unknown";
    const scheme = url.protocol.replace(/:$/, "");
    return /^[a-z][a-z0-9+.-]{0,20}$/.test(scheme) ? `${scheme}:` : "unknown";
  } catch {
    return "unknown";
  }
}

export function directiveName(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const name = value.trim().toLowerCase().split(/[\s;]+/)[0];
  return /^[a-z-]{1,40}$/.test(name) ? name : "unknown";
}

type Report = { directive: string; blocked: string };

/** A per-instance log budget: each (directive, blocked host) once per minute, at most `max` lines a minute. */
export function reportLimiter({ windowMs = 60_000, max = 30 } = {}) {
  let windowStart = 0;
  const seen = new Set<string>();
  return (key: string, now = Date.now()) => {
    if (now - windowStart >= windowMs) { windowStart = now; seen.clear(); }
    if (seen.has(key) || seen.size >= max) return false;
    seen.add(key);
    return true;
  };
}

/** Accepts the legacy report-uri body ({"csp-report": {...}}) and Reporting API batches ([{type, body}]). */
export function parseCspReports(body: unknown): Report[] {
  const items = Array.isArray(body) ? body.slice(0, 20).map(entry => (entry && typeof entry === "object" && (entry as { type?: unknown }).type === "csp-violation" ? (entry as { body?: unknown }).body : null))
    : [body && typeof body === "object" ? (body as Record<string, unknown>)["csp-report"] : null];
  return items.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const report = item as Record<string, unknown>;
    return [{
      directive: directiveName(report["effective-directive"] ?? report.effectiveDirective ?? report["violated-directive"]),
      blocked: blockedHost(report["blocked-uri"] ?? report.blockedURL),
    }];
  });
}

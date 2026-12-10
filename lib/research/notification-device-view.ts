import { QUIET_ZONES } from "./quiet-hours.ts";

/** スマホ通知's last settled view on this device, as a cookie scoped to the page (speed, Dec 10, owner: 「スマホ通知立ち上げ余計に遅く
 * なったな」). #1304 (Dec 9) kept the page's settings hidden until the browser had run its script and read this device's last view from
 * localStorage (or until the device check answered, up to 3 s), so the page that the server's HTML had drawn at once before now appeared
 * only after hydration. The same view now also travels in this cookie, so the server draws it in the first HTML, already in its final form.
 * Display only, like the localStorage copy: nothing in it is trusted for access (the server's own membership check still decides), every
 * field is checked here, and the device check replaces it as before. */
export const NOTIFICATION_VIEW_COOKIE = "tp-push-view";
export type DeviceView = { state: "on" | "off"; prefs?: Record<string, unknown>; access?: { pro: boolean; resolute: boolean; priceAlerts?: boolean } };

const BOOLEAN_KEYS = ["targets", "earnings", "news", "economic", "weeklyIssue", "rizelAnswer", "rizelNote", "weeklyDraft", "resolute", "priceAlerts"] as const;
const WORD = /^[A-Za-z0-9.\-]{1,16}$/;
const words = (value: unknown) => Array.isArray(value) && value.length <= 120 && value.every(item => typeof item === "string" && WORD.test(item)) ? value as string[] : null;
const hour = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 24;

function cleanPrefs(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>, prefs: Record<string, unknown> = {};
  for (const key of BOOLEAN_KEYS) if (typeof raw[key] === "boolean") prefs[key] = raw[key];
  for (const key of ["targets", "earnings", "news", "economic", "weeklyIssue", "rizelAnswer", "rizelNote"]) if (typeof prefs[key] !== "boolean") return null;
  const newsTickers = words(raw.newsTickers), economicKinds = words(raw.economicKinds);
  if (!newsTickers || !economicKinds) return null;
  prefs.newsTickers = newsTickers; prefs.economicKinds = economicKinds;
  const quiet = raw.quiet as Record<string, unknown> | undefined;
  if (!quiet || typeof quiet !== "object" || typeof quiet.on !== "boolean" || !hour(quiet.start) || !hour(quiet.end)) return null;
  prefs.quiet = { on: quiet.on, start: quiet.start, end: quiet.end, ...((QUIET_ZONES as readonly unknown[]).includes(quiet.zone) ? { zone: quiet.zone } : {}) };
  return prefs;
}

/** The cookie's value, field by field; null when it is missing or anything in it is not what the page itself wrote. */
export function parseDeviceView(raw: string | null | undefined): DeviceView | null {
  if (!raw || raw.length > 3_500) return null;
  let value: unknown;
  try { value = JSON.parse(decodeURIComponent(raw)); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const view = value as Record<string, unknown>;
  if (view.state !== "on" && view.state !== "off") return null;
  const out: DeviceView = { state: view.state };
  if (view.state === "on" && view.prefs !== undefined) { const prefs = cleanPrefs(view.prefs); if (prefs) out.prefs = prefs; }
  const access = view.access as Record<string, unknown> | undefined;
  if (access && typeof access === "object" && typeof access.pro === "boolean" && typeof access.resolute === "boolean")
    out.access = { pro: access.pro, resolute: access.resolute, ...(typeof access.priceAlerts === "boolean" ? { priceAlerts: access.priceAlerts } : {}) };
  return out;
}

/** The cookie line the page writes when the device's view settles: this page only, a year. */
export function deviceViewCookie(view: DeviceView): string {
  return `${NOTIFICATION_VIEW_COOKIE}=${encodeURIComponent(JSON.stringify(view))}; Path=/research/notifications; Max-Age=31536000; SameSite=Lax`;
}

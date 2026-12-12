/** Browser side of the account APIs (docs/ACCOUNT-API-HANDOFF-2026-10-31.md). Nothing here guesses a value. */
import { displayParts, formatDisplay } from "@/lib/research/display-time";
export type Profile = {
  displayName: string; email: string | null; plan: "free" | "pro" | "owner"; ownerAccess: boolean;
  passwordEnabled: boolean; twoFactorEnabled: boolean; icon: string; iconEditable: boolean;
};
export type Contract = {
  accessPlan: "free" | "pro" | null; verification: "verified" | "pending" | "unavailable";
  status: "active" | "renewal-stopped" | "none" | null; autoRenew: boolean | null;
  amount: string | null; currency: "JPY" | "USD" | null; period: "month" | "year" | null; nextBillingAt: string | null; accessExpiresAt: string | null;
  unavailableFields: string[];
  /** When the PayPal subscription started; null when PayPal did not say. */
  startedAt: string | null;
  /** PayPal is the only way to pay. brand/last4 only when PayPal itself returns the card (never made up). */
  paymentMethod: { provider: "paypal" | "card" | "bank"; brand: string | null; last4: string | null } | null;
  /** A card (ROBOT PAYMENT) contract: the numbers ROBOT PAYMENT's own card-change and stop forms ask for, and their links. */
  card?: CardInfo | null;
  /** Recorded payments, newest first (at most 12). null: the history could not be read (not the same as no payments). */
  payments: Payment[] | null;
  /** Yearly plan eligibility from the billing service (owner, Dec 7: yearly is for first-time PRO members only). false: this member
   * has a recorded Tech Phase PRO payment and a yearly checkout is refused (409 yearly-first-time-only); null: not known. Not shown yet. */
  yearlyEligible?: boolean | null;
  /** Renewing a bank-paid PRO year (owner, Dec 11): true from 30 days before that access ends and after it lapsed, when the member may
   * buy the next year (bank transfer, card or PayPal); the account page then shows 「PROを続ける（年額 ¥29,800）」. false / null: not shown. */
  bankRenewal?: boolean | null;
  /** "approval-pending": a checkout the member opened (PayPal or card) but never approved or paid; nothing was charged and it is not
   * a contract (billing account-view.mjs, #1205/#1214). The member can start a new checkout (production, Dec 7). Anything else: null. */
  reason?: "approval-pending" | null;
};
export type CardInfo = { notice: "declined" | "retrying" | "stopped-after-failure" | "stopped" | "charged-after-cancel" | null; paymentNumber: string | null;
  autoChargeNumber: string | null; cancelRequested: boolean; changeUrl: string | null; stopUrl: string | null };
const RP = /^https:\/\/credit\.j-payment\.co\.jp\/link\/creditcard\/auto-charge\/(update|stop)\?aid=\d{6}$/;
export function readCard(value: unknown): CardInfo | null {
  const v = value as Partial<CardInfo> | null;
  if (!v || typeof v !== "object") return null;
  const num = (x: unknown) => typeof x === "string" && /^\d{1,20}$/.test(x) ? x : null;
  const link = (x: unknown, kind: string) => typeof x === "string" && RP.exec(x)?.[1] === kind ? x : null;
  return { notice: ["declined", "retrying", "stopped-after-failure", "stopped", "charged-after-cancel"].includes(v.notice as string) ? v.notice as CardInfo["notice"] : null,
    paymentNumber: num(v.paymentNumber), autoChargeNumber: num(v.autoChargeNumber), cancelRequested: v.cancelRequested === true,
    changeUrl: link(v.changeUrl, "update"), stopUrl: link(v.stopUrl, "stop") };
}
/** ROBOT PAYMENT's change and stop forms with the 決済番号 already filled in (owner, Dec 6). The form fills its 決済番号 field from
 * `tid` when the number is a real payment of this store, so the member only types the 自動課金番号. It does not take the 自動課金番号
 * from the URL (checked on the demo store, iPhone, Dec 6). English readers get the English form (lang=en). */
export const rpFormUrl = (base: string, paymentNumber: string | null, ja: boolean) =>
  `${base}${paymentNumber ? `&tid=${encodeURIComponent(paymentNumber)}` : ""}${ja ? "" : "&lang=en"}`;
/** RESOLUTE automatic renewal as the account page shows it (GET/POST /api/resolute/live-payments/auto-renewal). card: a card plan
 * (ROBOT PAYMENT automatic billing, owner order Dec 13): the yearly fee, a failed charge ROBOT PAYMENT retries, a stop asked but not yet
 * confirmed, and the two numbers and ROBOT PAYMENT's forms. Anything unexpected reads as null (the row is hidden). */
export type ResoluteCardRenewal = { amount: number | null; retrying: boolean; stopRequested: boolean; paymentNumber: string | null; autoChargeNumber: string | null;
  stopUrl: string | null; changeUrl: string | null };
export type ResoluteRenewal = { available: boolean; enabled: boolean; card: ResoluteCardRenewal | null } | null;
export function readResoluteRenewal(value: unknown): ResoluteRenewal {
  const v = value as { sandbox?: unknown; available?: unknown; enabled?: unknown; method?: unknown; card?: Record<string, unknown> } | null;
  if (!v || typeof v !== "object" || v.sandbox !== false || typeof v.available !== "boolean") return null;
  const num = (x: unknown) => typeof x === "string" && /^\d{1,20}$/.test(x) ? x : null;
  const url = (x: unknown) => typeof x === "string" && RP.test(x) ? x : null;
  const c = v.method === "card" && v.card && typeof v.card === "object" ? v.card : null;
  return { available: v.available, enabled: v.enabled === true, card: c ? { amount: Number.isInteger(c.amount) ? c.amount as number : null, retrying: c.retrying === true,
    stopRequested: c.stopRequested === true, paymentNumber: num(c.paymentNumber), autoChargeNumber: num(c.autoChargeNumber), stopUrl: url(c.stopUrl), changeUrl: url(c.changeUrl) } : null };
}
export type Payment = { paidAt: string; amount: string; currency: "JPY" | "USD"; period: "month" | "year" | null; status: "paid" | "refunded" | "reversed" | "disputed" };

const isDate = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
export function readProfile(value: unknown): Profile {
  const v = value as Partial<Profile> | null;
  if (!v || typeof v.displayName !== "string" || !["free", "pro", "owner"].includes(v.plan as string) || typeof v.icon !== "string" || typeof v.passwordEnabled !== "boolean" || typeof v.twoFactorEnabled !== "boolean") throw Error("profile");
  return { displayName: v.displayName, email: typeof v.email === "string" ? v.email : null, plan: v.plan as Profile["plan"], ownerAccess: v.ownerAccess === true,
    passwordEnabled: v.passwordEnabled === true, twoFactorEnabled: v.twoFactorEnabled === true, icon: v.icon, iconEditable: v.iconEditable === true};
}
export function readContract(value: unknown): Contract {
  const v = value as Partial<Contract> | null;
  if (!v || !["verified", "pending", "unavailable"].includes(v.verification as string) || ![null, "active", "renewal-stopped", "none"].includes(v.status as never)) throw Error("contract");
  return { accessPlan: v.accessPlan === "free" || v.accessPlan === "pro" ? v.accessPlan : null, verification: v.verification as Contract["verification"], status: v.status ?? null,
    autoRenew: typeof v.autoRenew === "boolean" ? v.autoRenew : null, amount: typeof v.amount === "string" && v.amount ? v.amount : null,
    currency: v.currency === "JPY" || v.currency === "USD" ? v.currency : null, period: v.period === "month" || v.period === "year" ? v.period : null, nextBillingAt: isDate(v.nextBillingAt) ? (v.nextBillingAt as string) : null,
    accessExpiresAt: isDate(v.accessExpiresAt) ? (v.accessExpiresAt as string) : null, unavailableFields: Array.isArray(v.unavailableFields) ? v.unavailableFields.filter(x => typeof x === "string") : [],
    startedAt: isDate(v.startedAt) ? (v.startedAt as string) : null, paymentMethod: readPaymentMethod(v.paymentMethod), payments: readPayments(v.payments), card: readCard((v as { card?: unknown }).card),
    yearlyEligible: typeof v.yearlyEligible === "boolean" ? v.yearlyEligible : null,
    bankRenewal: v.bankRenewal === true,
    reason: (v as { reason?: unknown }).reason === "approval-pending" ? "approval-pending" : null };
}
function readPaymentMethod(value: unknown): Contract["paymentMethod"] {
  const v = value as { provider?: unknown; brand?: unknown; last4?: unknown } | null;
  if (v?.provider === "card") return { provider: "card", brand: null, last4: null };
  // PRO yearly paid by bank transfer (owner, Dec 11): one year, no automatic renewal.
  if (v?.provider === "bank") return { provider: "bank", brand: null, last4: null };
  if (!v || v.provider !== "paypal") return null;
  const last4 = typeof v.last4 === "string" && /^\d{4}$/.test(v.last4) ? v.last4 : null;
  return { provider: "paypal", brand: last4 && typeof v.brand === "string" && /^[A-Z][A-Z_]{1,24}$/.test(v.brand) ? v.brand : null, last4 };
}
/** A malformed row is dropped, never repaired; a missing list stays null (unknown), never an empty "no payments". */
function readPayments(value: unknown): Payment[] | null {
  if (!Array.isArray(value)) return null;
  return value.slice(0, 12).flatMap((row): Payment[] => {
    const r = row as Partial<Payment> | null;
    if (!r || !isDate(r.paidAt) || typeof r.amount !== "string" || !/^\d+(\.\d{1,2})?$/.test(r.amount) || (r.currency !== "JPY" && r.currency !== "USD") ||
      !["paid", "refunded", "reversed", "disputed"].includes(r.status as string)) return [];
    return [{ paidAt: r.paidAt as string, amount: r.amount, currency: r.currency, period: r.period === "month" || r.period === "year" ? r.period : null, status: r.status as Payment["status"] }];
  });
}
/** The contract card needs every value it prints. Anything missing means "could not check", never a guess. */
export function contractComplete(contract: Contract) {
  if (contract.verification !== "verified") return false;
  if (contract.status === "active") return !!contract.amount && !!contract.currency && !!contract.nextBillingAt;
  if (contract.status === "renewal-stopped") return !!contract.amount && !!contract.currency && !!contract.accessExpiresAt;
  return contract.status === "none";
}
/** Whether a FREE member's contract answer lets them start a checkout: the billing service confirms no contract, or the only open
 * checkout is one they opened (PayPal or card) but never approved or paid ('pending' / 'approval-pending'; production, Dec 7: an
 * abandoned PayPal checkout, PayPal may already answer 404 for it). Nothing was charged; the billing service resumes the same PayPal
 * checkout or replaces one PayPal can no longer approve. Anything else (unconfirmed, review, PRO access) keeps 申し込む disabled. */
export function freeMayCheckout(contract: Contract) {
  if (contract.verification === "verified") return contract.status === "none";
  return contract.verification === "pending" && contract.reason === "approval-pending" && contract.accessPlan !== "pro";
}
/** The same two addresses and window key as lib/research/account-early-boot.ts (the inline script the server sends with the HTML). */
const ACCOUNT_EARLY_READS = ["/api/research/account/contract", "/api/resolute/entitlements"];
const ACCOUNT_EARLY_KEY = "__techPhaseAccountEarly";
/** The inline script's answer for this address, taken once and only while fresh (10 s); null when there is none. */
function takeEarlyRead(url: string): Promise<unknown> | null {
  const boot = (window as unknown as Record<string, { at: number; tasks: Record<string, Promise<Response> | undefined> } | undefined>)[ACCOUNT_EARLY_KEY];
  const task = boot?.tasks?.[url];
  if (!boot || !task) return null;
  delete boot.tasks[url];
  if (Date.now() - boot.at >= 10_000) return null;
  return task.then(response => {
    if (!response.ok) throw Object.assign(Error("request"), { status: response.status });
    return response.json();
  });
}
const early = new Map<string, { task: Promise<unknown>; at: number }>();
let earlyAt = 0;
async function fetchJson(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
  if (!response.ok) throw Object.assign(Error("request"), { status: response.status });
  return response.json();
}
/** Start the two slow reads during hydration (or take the ones the page's inline script already started when the HTML arrived,
 * lib/research/account-early-boot.ts); the screen picks them up once, so nothing is asked twice. */
export function prefetchAccountData() {
  // Render runs many times: start once per visit (a visit is anything more than 8 s after the last start).
  if (typeof window === "undefined" || Date.now() - earlyAt < 8_000) return;
  earlyAt = Date.now();
  for (const url of ACCOUNT_EARLY_READS) { const task = takeEarlyRead(url) ?? fetchJson(url); task.catch(() => {}); early.set(url, { task, at: earlyAt }); }
}
export function getJson(url: string, signal?: AbortSignal) {
  const started = early.get(url);
  if (started) { early.delete(url); if (Date.now() - started.at < 10_000) return started.task; }
  return fetchJson(url, signal);
}
export async function patchProfile(body: { displayName?: string; icon?: string }) {
  const response = await fetch("/api/research/account/profile", { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw Object.assign(Error("patch"), { status: response.status });
  return readProfile(await response.json());
}
/** A billing or contract date (next billing, access end): the Japan-time calendar day on both sites, like billingDayParts
 * (billing/billing-data.ts); only the wording follows the language ("2027年1月6日" / "January 6, 2027"). */
export const formatBillingDay = (iso: string | null | undefined, ja: boolean) => {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  // Japan zone, the language's own wording (displayParts in the "ja" zone, then laid out per language).
  const p = displayParts(ms, "ja", { year: "numeric", month: "numeric", day: "numeric" }, "en-US");
  const get = (type: string) => Number(p.find(x => x.type === type)?.value);
  return ja ? `${get("year")}年${get("month")}月${get("day")}日` : `${EN_MONTH_LONG[get("month") - 1]} ${get("day")}, ${get("year")}`;
};
const EN_MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const formatDay = (iso: string | null | undefined, ja: boolean) => {
  const ms = iso ? Date.parse(iso) : NaN;
  // The day in Japan time on the Japanese site and U.S. Eastern time on the English site (owner, Nov 17).
  return Number.isFinite(ms) ? formatDisplay(ms, ja ? "ja" : "en", { year: "numeric", month: "long", day: "numeric" }) : null;
};
export const formatAmount = (amount: string, currency: "JPY" | "USD") => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  return currency === "JPY" ? `¥${Math.round(n).toLocaleString("ja-JP")}` : `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;
};
/** am***@gmail.com: the first two characters of the local part, then the domain. */
export function maskEmail(email: string) {
  const at = email.lastIndexOf("@");
  if (at < 1) return email ? "***" : "";
  const local = Array.from(email.slice(0, at));
  return `${local.slice(0, Math.min(2, local.length)).join("")}***${email.slice(at)}`;
}

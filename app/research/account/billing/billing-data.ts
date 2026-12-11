/** The PRO plan page (owner pack, Nov 29): which of the three states to show, and how its values read. Every value comes from
 * the contract the billing service returns (docs: services/tech-phase-billing/account-view.mjs); nothing is guessed. */
import { displayParts } from "@/lib/research/display-time";
import type { Contract, Payment } from "../account-data";

export type BillingMode = "live" | "sandbox";
export type Currency = "JPY" | "USD";
export type Period = "month" | "year";
export type BillingState =
  | { kind: "active"; amount: string; currency: Currency; period: Period | null; nextBillingAt: string; startedAt: string | null }
  | { kind: "stopped"; amount: string; currency: Currency; period: Period | null; accessExpiresAt: string }
  | { kind: "none"; currency: Currency | null }
  | { kind: "unknown" };

/** 1 契約中 / 2 解約手続き済み（期限までPRO）/ 3 契約なし. Anything the service could not confirm is "unknown", never one of the three. */
export function billingState(c: Contract, now = Date.now()): BillingState {
  if (c.verification === "pending") return { kind: "none", currency: c.currency }; // an interrupted checkout: nothing is paid yet
  if (c.verification !== "verified") return { kind: "unknown" };
  if (c.status === "none") return { kind: "none", currency: c.currency };
  if (c.status === "active" && c.amount && c.currency && c.nextBillingAt)
    return { kind: "active", amount: c.amount, currency: c.currency, period: c.period, nextBillingAt: c.nextBillingAt, startedAt: c.startedAt };
  if (c.status === "renewal-stopped") {
    const until = c.accessExpiresAt ? Date.parse(c.accessExpiresAt) : NaN;
    if (Number.isFinite(until) && until > now && c.amount && c.currency)
      return { kind: "stopped", amount: c.amount, currency: c.currency, period: c.period, accessExpiresAt: c.accessExpiresAt! };
    if (!c.accessExpiresAt && c.accessPlan === "free") return { kind: "none", currency: c.currency }; // renewal stopped and the paid time is over
  }
  return { kind: "unknown" };
}

export const money = (amount: string | number, currency: Currency) => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  return currency === "JPY" ? `¥${Math.round(n).toLocaleString("en-US")}` : `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
/** Display prices for the no-contract card (the same figures as the PRO card; the charge itself is set on the server and PayPal). */
export const LIST_PRICE: Record<Currency, Record<Period, number>> = { JPY: { month: 2980, year: 29800 }, USD: { month: 20, year: 200 } };

/**
 * Billing and contract dates (next billing, access end, payment history, the deletion sheet) are calendar days in Japan time on
 * both sites (Dec 6). The same contract showed 「2027/1/6」 in Japanese and "Jan 5, 2027" in English for one stored instant
 * (2027-01-06T03:00Z = 12:00 JST): the general site rule (owner, Nov 17: English in U.S. Eastern) moved it to the day before.
 * Billing runs in Japan: card periods end at 12:00 JST on the billing date (robot-payment.mjs), and the payment mails, Japanese
 * and English, already print the Japan-time date (signup-mail.mjs). `ja` only picks the wording, never the day.
 */
export const billingDayParts = (iso: string) => {
  const p = displayParts(Date.parse(iso), "ja", { year: "numeric", month: "numeric", day: "numeric" }, "en-US");
  const get = (type: string) => Number(p.find(x => x.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
};
const EN_MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const thisYear = (now: number) => billingDayParts(new Date(now).toISOString()).year;
/** "12月29日" / "Dec 29": the Japan-time billing day on both sites (billingDayParts). A date in another
 * year keeps its year ("2027/10/30" / "Oct 30, 2027"), so a yearly plan's next charge never reads like its start day. */
export function dayLabel(iso: string, ja: boolean, now = Date.now()) {
  const { year, month, day } = billingDayParts(iso), other = year !== thisYear(now);
  if (other) return ja ? `${year}/${month}/${day}` : `${EN_MONTH[month - 1]} ${day}, ${year}`; // fits the half-width box on a phone
  return ja ? `${month}月${day}日` : `${EN_MONTH[month - 1]} ${day}`;
}
/** "12/29まで" / "Until Dec 29" ("2027/10/30まで" / "Until Oct 30, 2027" in another year). */
export function untilLabel(iso: string, ja: boolean, now = Date.now()) {
  const { year, month, day } = billingDayParts(iso), other = year !== thisYear(now);
  return ja ? `${other ? `${year}/` : ""}${month}/${day}まで` : `Until ${EN_MONTH[month - 1]} ${day}${other ? `, ${year}` : ""}`;
}
/** History rows: "11/29"; a payment from another year keeps its year ("2025/11/29"). */
export function historyDate(iso: string, ja: boolean, now = Date.now()) {
  const { year, month, day } = billingDayParts(iso);
  return year === thisYear(now) ? `${month}/${day}` : `${year}/${month}/${day}`;
}
const BRANDS: Record<string, string> = { VISA: "VISA", MASTERCARD: "Mastercard", AMEX: "American Express", JCB: "JCB", DISCOVER: "Discover", DINERS: "Diners Club" };
/** 「PayPal（VISA ••••4242）」 only when PayPal returned the card; otherwise just 「PayPal」. */
export function methodLabel(method: Contract["paymentMethod"], ja: boolean) {
  if (method?.provider === "card") return ja ? "カード" : "Card";
  if (method?.provider === "bank") return ja ? "銀行振込（自動更新なし）" : "Bank transfer (no automatic renewal)";
  if (!method?.last4) return "PayPal";
  const card = `${method.brand ? `${BRANDS[method.brand] ?? method.brand} ` : ""}••••${method.last4}`;
  return ja ? `PayPal（${card}）` : `PayPal (${card})`;
}
/** PayPal's own page for automatic payments (where a subscriber changes the card or bank used for this subscription). */
export const paypalAutopayUrl = (mode: BillingMode) => mode === "live" ? "https://www.paypal.com/myaccount/autopay/" : "https://www.sandbox.paypal.com/myaccount/autopay/";

export const paymentPlan = (p: Payment, ja: boolean) => p.period === "year" ? (ja ? "年額 PRO" : "Yearly PRO") : p.period === "month" ? (ja ? "月額 PRO" : "Monthly PRO") : "PRO";
export const paymentStatus = (p: Payment, ja: boolean) => ({ paid: ja ? "支払い済み" : "Paid", refunded: ja ? "返金済み" : "Refunded", reversed: ja ? "取り消し" : "Reversed", disputed: ja ? "確認中" : "In review" })[p.status];

/** The owner's display check (?preview=active|stopped|none): sample values, clearly marked on screen, no request is made. */
export type PreviewKind = "active" | "stopped" | "none";
// Whole days (noon UTC), so the server and the browser render the same sample.
export function sampleContract(kind: PreviewKind, period: Period, currency: Currency, now = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 43_200_000): Contract {
  const day = 86_400_000, amount = String(currency === "JPY" ? LIST_PRICE.JPY[period] : `${LIST_PRICE.USD[period]}.00`);
  // Monthly: started two months ago, three payments; yearly: started a month ago, one payment.
  const start = now - (period === "year" ? 30 : 60) * day, next = period === "year" ? start + 365 * day : now + 30 * day;
  const payments: Payment[] = kind === "none" ? [] : Array.from({ length: period === "year" ? 1 : 3 }, (_, i) => ({ paidAt: new Date(period === "year" ? start : now - i * 30 * day).toISOString(), amount, currency, period, status: "paid" as const }));
  const base = { accessPlan: kind === "none" ? "free" as const : "pro" as const, verification: "verified" as const, autoRenew: kind === "active", amount: kind === "none" ? null : amount, currency,
    period: kind === "none" ? null : period, unavailableFields: [], payments, startedAt: kind === "none" ? null : new Date(start).toISOString(),
    paymentMethod: kind === "active" ? { provider: "paypal" as const, brand: "VISA", last4: "4242" } : null };
  const nextIso = new Date(next).toISOString();
  return kind === "active" ? { ...base, status: "active", nextBillingAt: nextIso, accessExpiresAt: nextIso }
    : kind === "stopped" ? { ...base, status: "renewal-stopped", nextBillingAt: null, accessExpiresAt: nextIso }
    : { ...base, status: "none", nextBillingAt: null, accessExpiresAt: null };
}

// Browser-facing protocol only; no provider credentials or membership writes.
export type BillingSubscription = { id: string; currency: "JPY" | "USD"; period?: "month" | "year"; state: string };
export type BillingSummary = { environment: "sandbox" | "live"; plan: "free" | "pro"; proExpiresAt: string | null; subscription: BillingSubscription | null; reviewRequired?: boolean };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function sandboxApproval(value: unknown, mode: "sandbox" | "live" = "sandbox"): string {
  if (typeof value !== "string") throw Error("billing-unavailable");
  let url: URL;
  try { url = new URL(value); } catch { throw Error("billing-unavailable"); }
  if (url.origin !== (mode === "live" ? "https://www.paypal.com" : "https://www.sandbox.paypal.com") || url.pathname !== "/webapps/billing/subscriptions" ||
    url.username || url.password || url.hash || [...url.searchParams].length !== 1 ||
    !/^BA-[A-Z0-9]{8,64}$/.test(url.searchParams.get("ba_token") ?? "")) throw Error("billing-unavailable");
  return url.href;
}
/** The PayPal subscription id (I-…) and the public REST client id the billing service returns with a new PRO checkout. */
export type PaypalButtonCheckout = { id: string; paypalId: string; clientId: string };
export function paypalButtonCheckout(value: unknown): PaypalButtonCheckout | null {
  const v = value as Partial<PaypalButtonCheckout> | null;
  if (!v || typeof v.id !== "string" || !uuid.test(v.id) || typeof v.paypalId !== "string" || !/^I-[A-Z0-9]{8,32}$/.test(v.paypalId) ||
    typeof v.clientId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(v.clientId)) return null;
  return { id: v.id, paypalId: v.paypalId, clientId: v.clientId };
}
export function billingReturn(search: string) {
  const params = new URLSearchParams(search), ids = params.getAll("billing");
  return { id: ids.length === 1 && uuid.test(ids[0]) ? ids[0] : null, cancelled: params.get("cancel") === "1" };
}
export function billingSummary(value: unknown, mode: "sandbox" | "live" = "sandbox"): BillingSummary {
  const v = value as BillingSummary;
  if (!v || v.environment !== mode || !["free", "pro"].includes(v.plan) ||
    (v.reviewRequired !== undefined && typeof v.reviewRequired !== "boolean") ||
    (v.reviewRequired === true && !v.subscription) ||
    (v.plan === "pro" ? v.proExpiresAt === null : v.proExpiresAt !== null) ||
    !(v.proExpiresAt === null || (typeof v.proExpiresAt === "string" && Number.isFinite(Date.parse(v.proExpiresAt)))) ||
    !(v.subscription === null || (v.subscription && uuid.test(v.subscription.id) && ["JPY", "USD"].includes(v.subscription.currency) &&
      ["creating", "approval_pending", "active", "suspended", "cancelled", "expired"].includes(v.subscription.state)))) throw Error("billing-unavailable");
  return v;
}
// A return URL is only a hint to reconcile the already authenticated member's
// persisted contract. It never creates a purchase or grants access itself.
export async function verifyBillingReturn(
  returned: ReturnType<typeof billingReturn>, current: BillingSummary,
  signal: AbortSignal, request = (action: string, body?: Record<string, unknown>, signal?: AbortSignal) => billingRequest(action, body, signal, current.environment),
) {
  const sub = current.subscription;
  if (signal.aborted || returned.cancelled || !returned.id || returned.id !== sub?.id ||
      current.plan === "pro" || current.reviewRequired ||
      !["approval_pending", "active", "suspended"].includes(sub.state)) return null;
  let review = false;
  try {
    const result = await request("reconcile", { id: sub.id }, signal);
    review = result.status === "review-required";
  } catch (error) {
    if (signal.aborted) throw error;
    // An interrupted response is not proof of failed payment. Do not retry the
    // mutation; read the durable result, including concurrent webhook updates.
    review = error instanceof Error && error.message === "settlement-review-required";
  }
  if (signal.aborted) return null;
  const next = billingSummary(await request("status", undefined, signal), current.environment);
  if (signal.aborted) return null;
  if (next.subscription?.id !== sub.id) throw Error("billing-unavailable");
  return { summary: next, notice: next.reviewRequired || review ? "review" : next.plan === "pro" ? "verified" : "pending" };
}
export async function billingRequest(action: string, body?: Record<string, unknown>, signal?: AbortSignal, mode: "sandbox" | "live" = "sandbox") {
  if (!["readiness", "status", "account", "paypal-client", "create", "reconcile", "cancel", "card-available", "card-create", "card-status", "bank-create", "bank-order", "bank-pending", "guest-email"].includes(action)) throw Error("input");
  const response = await fetch(`/api/research/billing/${mode}/${action}`, {
    method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  });
  // A paused deployment/proxy may return HTML instead of the billing protocol.
  // Bound the body and never surface arbitrary upstream text to the UI.
  if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await response.body?.cancel().catch(() => {});
    throw Error("billing-unavailable");
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("billing-unavailable");
  let result;
  try {
    const chunks: Uint8Array[] = []; let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16_384) throw Error("billing-unavailable");
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    result = JSON.parse(new TextDecoder().decode(bytes));
    if (!result || typeof result !== "object" || Array.isArray(result)) throw Error("billing-unavailable");
  } catch {
    await reader.cancel().catch(() => {});
    throw Error("billing-unavailable");
  } finally { reader.releaseLock(); }
  if (!response.ok) throw Error(typeof result?.error === "string" ? result.error : "billing-unavailable");
  // HTTP success alone is not evidence that renewal was stopped. A malformed
  // response must take the existing read-only recovery path, never show success.
  // A card contract without the static-IP stop API answers "stop-form": the member finishes on ROBOT PAYMENT's stop form.
  if (action === "cancel" && result.status !== "cancelled" && !(result.status === "stop-form" && result.card && typeof result.card === "object")) throw Error("billing-unavailable");
  if (action === "paypal-client" && (typeof result.clientId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(result.clientId))) throw Error("billing-unavailable");
  if (action === "card-status" && !["paid", "pending", "declined"].includes(result.outcome)) throw Error("billing-unavailable");
  // PRO bank transfer: a new order comes with ROBOT PAYMENT's bank form; an order still waiting for money only with its id.
  if (action === "bank-create" && !(typeof result.orderId === "string" && uuid.test(result.orderId) &&
      (result.state === "waiting" || (result.state === "created" && result.form && typeof result.form === "object")))) throw Error("billing-unavailable");
  if (action === "create") {
    if (typeof result.id !== "string" || !uuid.test(result.id)) throw Error("billing-unavailable");
    if (result.approvalUrl !== null && result.approvalUrl !== undefined) {
      sandboxApproval(result.approvalUrl, mode);
      // The PayPal JS SDK button (paypal-sdk.ts) needs both or neither; an older billing service sends neither.
      if ((result.paypalId !== undefined || result.clientId !== undefined) && !paypalButtonCheckout(result)) throw Error("billing-unavailable");
    } else if (!["APPROVED", "ACTIVE", "SUSPENDED", "CANCELLED", "EXPIRED"].includes(result.status)) {
      throw Error("billing-unavailable");
    }
  }
  if (action === "reconcile") {
    if (!["verified", "payment-pending", "review-required"].includes(result.status)) throw Error("billing-unavailable");
    billingSummary({ ...result, subscription: null }, mode);
  }
  return result;
}

// ---- Card payments (ROBOT PAYMENT link method; owner pack 2026-12-03). Kept in this module so every screen that already
// talks to billing gets them from one place.
export const ROBOT_PAYMENT_FORM_URL = "https://credit.j-payment.co.jp/link/creditcard";
export const CARD_FAILED = { ja: "このカードは使えませんでした。PayPalでもお支払いできます。", en: "This card could not be used. You can also pay with PayPal." } as const;
const ALLOWED = new Set(["aid", "jb", "cod", "inm", "em", "lang", "am", "tx", "sf", "actp", "acam", "actx", "acsf", "ac4"]);
const PENDING_KEY = "tech-phase:card-checkout:v1";
export type CardForm = { action: string; fields: Record<string, string> };
/** Checked copy of the server's form: only ROBOT PAYMENT's form URL and the documented fields. */
export function cardForm(value: unknown): CardForm {
  const v = value as CardForm;
  if (!v || v.action !== ROBOT_PAYMENT_FORM_URL || !v.fields || typeof v.fields !== "object") throw Error("billing-unavailable");
  const entries = Object.entries(v.fields);
  if (!entries.length || entries.some(([k, x]) => !ALLOWED.has(k) || typeof x !== "string" || x.length > 254) ||
      !/^\d{6}$/.test(v.fields.aid ?? "") || !/^[PR][0-9a-f]{32}$/.test(v.fields.cod ?? "") || !/^\d{1,7}$/.test(v.fields.am ?? "")) throw Error("billing-unavailable");
  return { action: v.action, fields: Object.fromEntries(entries) };
}
/** Remember what we are waiting for, then leave for ROBOT PAYMENT's form (a top-level POST from our page). */
export function postCardForm(value: unknown, pending: { kind: "pro" | "resolute"; id: string; lang?: "ja" | "en" }) {
  submitRobotPaymentForm(cardForm(value), pending);
}
/** ROBOT PAYMENT's bank transfer form (バンクチェック, HTML link method; RESOLUTE (R codes, resolute-bank-1209) and Tech Phase PRO yearly
 * (P codes, owner Dec 11)). */
export const ROBOT_PAYMENT_BANK_FORM_URL = "https://credit.j-payment.co.jp/link/bankcheck";
const BANK_ALLOWED = new Set(["aid", "jb", "cod", "am", "tx", "sf", "exp"]);
/** Checked copy of the server's bank form: only ROBOT PAYMENT's bank form URL and the documented fields (exp = 支払期限 yyyymmdd). */
export function bankForm(value: unknown, line: "R" | "P" = "R"): CardForm {
  const v = value as CardForm;
  if (!v || v.action !== ROBOT_PAYMENT_BANK_FORM_URL || !v.fields || typeof v.fields !== "object") throw Error("billing-unavailable");
  const entries = Object.entries(v.fields);
  if (!entries.length || entries.some(([k, x]) => !BANK_ALLOWED.has(k) || typeof x !== "string" || x.length > 254) || v.fields.jb !== "CAPTURE" ||
      !/^\d{6}$/.test(v.fields.aid ?? "") || !new RegExp(`^${line}[0-9a-f]{32}$`).test(v.fields.cod ?? "") || !/^\d{1,7}$/.test(v.fields.am ?? "") || !/^\d{8}$/.test(v.fields.exp ?? "")) throw Error("billing-unavailable");
  return { action: v.action, fields: Object.fromEntries(entries) };
}
/** Leave for ROBOT PAYMENT's bank transfer form. Coming back (the shared return page) goes on to お振込のご案内. */
export function postBankForm(value: unknown, id: string, kind: "resolute-bank" | "pro-bank" = "resolute-bank") {
  submitRobotPaymentForm(bankForm(value, kind === "pro-bank" ? "P" : "R"), { kind, id });
}
type PendingKind = "pro" | "resolute" | "resolute-bank" | "pro-bank";
function submitRobotPaymentForm(form: CardForm, pending: { kind: PendingKind; id: string; lang?: "ja" | "en" }) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, at: Date.now() })); } catch { /* the return page also works from the account */ }
  // The account and checkout pages send no Referer (Referrer-Policy: no-referrer). ROBOT PAYMENT's link form checks the Referer
  // against 決済データ送信元URL (https://techphase.app/) and without one answers ER007, so for this one navigation the page sends
  // only its origin (no path, no query). The meta tag changes this document's policy; we are leaving the page right after.
  setReferrerOrigin(document);
  const element = document.createElement("form");
  element.method = "POST"; element.action = form.action; element.acceptCharset = "UTF-8"; element.style.display = "none";
  for (const [name, val] of Object.entries(form.fields)) {
    const input = document.createElement("input"); input.type = "hidden"; input.name = name; input.value = val; element.appendChild(input);
  }
  document.body.appendChild(element);
  element.submit();
}
/** Switch the document's referrer policy to "origin" (only https://techphase.app/ is sent), as ROBOT PAYMENT requires. */
export function setReferrerOrigin(doc: Document) {
  let meta = doc.head.querySelector<HTMLMetaElement>('meta[name="referrer"]');
  if (!meta) { meta = doc.createElement("meta"); meta.name = "referrer"; doc.head.appendChild(meta); }
  meta.content = "origin";
}
/** The card checkout started on this device in the last two hours, if any. `lang`: the RESOLUTE page language (guest return). */
export function pendingCardCheckout(): { kind: PendingKind; id: string; lang?: "ja" | "en" } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
    if (v && ["pro", "resolute", "resolute-bank", "pro-bank"].includes(v.kind) && /^[0-9a-f-]{36}$/i.test(v.id) && Date.now() - v.at < 2 * 3600_000)
      return { kind: v.kind, id: v.id, ...(v.lang === "en" || v.lang === "ja" ? { lang: v.lang as "ja" | "en" } : {}) };
  } catch { /* none */ }
  return null;
}
export function clearPendingCardCheckout() { try { sessionStorage.removeItem(PENDING_KEY); } catch { /* optional */ } }

/** The one line shown while a card payment is being confirmed (owner, Dec 3: a calm wait, nothing more). */
export const CARD_WAIT = { ja: "お支払いを確認しています（30秒ほどかかることがあります）", en: "Confirming your payment (this can take about 30 seconds)" } as const;
/** ROBOT PAYMENT's return appends its result to our URL; only the order code is read (to know which product came back). */
export function cardReturnFromUrl(search: string): { kind: "pro" | "resolute"; id: string; gid?: string } | null {
  const params = new URLSearchParams(search), gid = params.get("gid") ?? "";
  const m = /^([PR])([0-9a-f]{8})([0-9a-f]{4})(4[0-9a-f]{3})([89ab][0-9a-f]{3})([0-9a-f]{12})$/.exec(params.get("cod") ?? "");
  return m ? { kind: m[1] === "P" ? "pro" : "resolute", id: m.slice(2).join("-"), ...(/^\d{1,20}$/.test(gid) ? { gid } : {}) } : null;
}
/** Poll every 2 s for the first minute (ROBOT PAYMENT's notice usually lands within ~15 s), then every 5 s; stop after 3 minutes. */
export function cardPollDelay(elapsedMs: number): number | null {
  return elapsedMs < 60_000 ? 2000 : elapsedMs < 180_000 ? 5000 : null;
}
/** PRO's sign-up complete page (owner pack pro-thanks-1205). Card returns carry the checkout id and ROBOT PAYMENT's 決済番号 (gid);
 * PayPal returns carry the subscription id (and cancel=1 when the member left PayPal). The shared return URL is still the billing page. */
export const proThanksUrl = (language: "ja" | "en", back: { card?: string; paypal?: string; gid?: string; cancel?: boolean }) =>
  `/research/pro/thanks?${new URLSearchParams({ lang: language, ...(back.card ? { card: back.card } : {}), ...(back.paypal ? { paypal: back.paypal } : {}),
    ...(back.gid ? { gid: back.gid } : {}), ...(back.cancel ? { cancel: "1" } : {}) })}`;
/** RESOLUTE's purchase-complete page for a returning card order (the shared return URL is the billing page). ROBOT PAYMENT's
 * 決済番号 (gid) goes with it so the server can ask ROBOT PAYMENT for the result right away. */
/** お振込のご案内 (RESOLUTE bank transfer): where a returning bank order goes, and the address it can be opened at again. */
export const resoluteBankUrl = (id: string) => `/resolute/bank?${new URLSearchParams({ order: id })}`;
/** お振込のご案内 for a Tech Phase PRO yearly bank order (owner, Dec 11): the same page shape, Tech Phase PRO words. */
export const proBankUrl = (id: string) => `/research/pro/bank?${new URLSearchParams({ order: id })}`;
/** Back from ROBOT PAYMENT: a bank order started on this device goes to お振込のご案内, even when ROBOT PAYMENT appended the order
 * code (a bank code reads like a card code). Otherwise the returned code, then the stored checkout, as before. */
export function returnTarget(returned: { kind: "pro" | "resolute"; id: string; gid?: string } | null, stored: { kind: PendingKind; id: string; lang?: "ja" | "en" } | null) {
  if (stored && (stored.kind === "pro-bank" || stored.kind === "resolute-bank") && (!returned || returned.id === stored.id)) return stored;
  return returned ?? stored;
}
export const resoluteCardReturnUrl = (language: "ja" | "en", id: string, gid?: string, guest = false) =>
  `/resolute/thanks?${new URLSearchParams({ lang: language, order: id, ...(gid ? { gid } : {}), ...(guest ? { guest: "1" } : {}) })}`;

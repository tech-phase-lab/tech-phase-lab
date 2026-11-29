export type CheckoutLanguage = "ja" | "en";
/** In-page payment methods (PayPal Expanded Checkout); an order without one is today's PayPal redirect order. */
export type PaymentMethod = "card" | "paypal" | "google_pay" | "apple_pay";
export const PAYMENT_METHODS: readonly PaymentMethod[] = ["card", "paypal", "google_pay", "apple_pay"];
export type LiveOrder = {
 orderId: string; sandbox: false; state: string; expiresAt: string; approvalUrl?: string | null; claimRequired?: boolean;
 /** The server asks PayPal to save the payment method for automatic renewal (RESOLUTE_AUTO_RENEWAL_ENABLED). */
 autoRenewal?: true;
 /** Back from PayPal: PayPal says the buyer approved, so the checkout screen completes the payment by itself. */
 approved?: true;
 quote: { kind: "initial" | "renewal"; language: CheckoutLanguage; currency: "JPY" | "USD"; value: string; priceClass: string };
 /** An in-page order: the page hands paypalOrderId to PayPal's card fields, button or wallet sheet. */
 method?: PaymentMethod; paypalOrderId?: string | null;
 /** 3-D Secure is still open for this in-page order: the page runs it again before completing. */
 authenticationRequired?: true;
};
export function checkoutUrl(language: CheckoutLanguage, orderId?: string | null, cancelled = false, guest = false, renewal = false) {
 const query = new URLSearchParams({lang: language});
 if (renewal) query.set("kind", "renewal");
 if (orderId) query.set("order", orderId);
 if (guest) query.set("guest", "1");
 if (cancelled) query.set("cancel", "1");
 return `/resolute/checkout?${query}`;
}
export function liveApprovalUrl(value: unknown): string | null {
 return typeof value === "string" && /^https:\/\/www\.paypal\.com\/checkoutnow\?token=[A-Z0-9]{8,32}$/.test(value) ? value : null;
}
export function liveOrder(value: unknown): LiveOrder {
 const o = value as LiveOrder;
 if (!o || o.sandbox !== false || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(o.orderId) ||
  !["creating","created","capturing","paid","held","suspended","revoked","declined"].includes(o.state) || !Number.isFinite(Date.parse(o.expiresAt)) ||
  (o.claimRequired !== undefined && typeof o.claimRequired !== "boolean") || (o.autoRenewal !== undefined && o.autoRenewal !== true) || (o.approved !== undefined && o.approved !== true) ||
  !o.quote || !["initial","renewal"].includes(o.quote.kind) || !["ja","en"].includes(o.quote.language) ||
  o.quote.currency !== (o.quote.language === "ja" ? "JPY" : "USD") ||
  typeof o.quote.value !== "string" || !/^\d+(?:\.\d{2})?$/.test(o.quote.value) || Number(o.quote.value) <= 0 ||
  (o.approvalUrl != null && !liveApprovalUrl(o.approvalUrl)) ||
  (o.method !== undefined && (!PAYMENT_METHODS.includes(o.method) || o.approvalUrl != null ||
   (o.state === "created" && (typeof o.paypalOrderId !== "string" || !/^[A-Z0-9]{8,32}$/.test(o.paypalOrderId))))) ||
  (o.authenticationRequired !== undefined && o.authenticationRequired !== true)) throw Error("PAYMENT_UNAVAILABLE");
 return o;
}
export async function liveCheckoutRequest(path: string, body?: object, guest = false) {
 if (!["orders","capture","access","claim","session","auto-renewal"].includes(path) && !/^orders\/[0-9a-f-]{36}$/i.test(path)) throw Error("INVALID_PAYMENT_INPUT");
 const response = await fetch(`/api/resolute/live-payments/${guest ? "guest/" : ""}${path}`, {
  method: body ? "POST" : "GET", cache: "no-store", credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(25000),
  ...(body ? {headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {}),
 });
 const data = await response.json();
 if (!response.ok) throw Error(typeof data.error === "string" ? data.error : "PAYMENT_UNAVAILABLE");
 if (path !== "access" && data.sandbox !== false) throw Error("PAYMENT_UNAVAILABLE");
 return data;
}

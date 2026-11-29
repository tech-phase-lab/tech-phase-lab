// Shared PayPal JS SDK loader (v5) for in-page payments: card fields, the PayPal button, Google Pay and Apple Pay.
// Product-neutral on purpose (RESOLUTE checkout today; Tech Phase PRO billing may reuse it): no prices, flags or copy here.
// https://developer.paypal.com/sdk/js/configuration/
//
// The script is loaded once per page and configuration (same URL = same promise), from PayPal's own host only. The
// client id is public (it is in every page that shows a PayPal button); secrets never reach the browser.

export type PaypalComponent = "buttons" | "card-fields" | "googlepay" | "applepay";
export type PaypalSdkOptions = {
  clientId: string;
  currency: "JPY" | "USD";
  components: readonly PaypalComponent[];
  /** PayPal's UI language. */
  locale?: "ja_JP" | "en_US";
  /** Funding sources the PayPal button must not offer (e.g. "card" when card fields are on the page). */
  disableFunding?: readonly ("card" | "credit" | "paylater" | "venmo")[];
  /** A window property name, so two products' SDKs never overwrite each other's `window.paypal`. */
  namespace?: string;
};

export const PAYPAL_SDK_ORIGIN = "https://www.paypal.com";
const COMPONENTS: readonly PaypalComponent[] = ["buttons", "card-fields", "googlepay", "applepay"];

/** A PayPal REST app client id as PayPal issues them (letters, digits, "-" and "_"). */
export function isPaypalClientId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{20,128}$/.test(value);
}

/** The SDK script URL, or an Error for anything malformed (never a URL built from unchecked input). */
export function paypalSdkUrl(options: PaypalSdkOptions): string {
  const { clientId, currency, components, locale, disableFunding = [], namespace } = options;
  if (!isPaypalClientId(clientId)) throw Error("PAYPAL_SDK_CONFIG");
  if (currency !== "JPY" && currency !== "USD") throw Error("PAYPAL_SDK_CONFIG");
  if (!components.length || components.some(c => !COMPONENTS.includes(c)) || new Set(components).size !== components.length) throw Error("PAYPAL_SDK_CONFIG");
  if (locale !== undefined && locale !== "ja_JP" && locale !== "en_US") throw Error("PAYPAL_SDK_CONFIG");
  if (disableFunding.some(f => !["card", "credit", "paylater", "venmo"].includes(f))) throw Error("PAYPAL_SDK_CONFIG");
  if (namespace !== undefined && !/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(namespace)) throw Error("PAYPAL_SDK_CONFIG");
  const query = new URLSearchParams({ "client-id": clientId, components: components.join(","), currency, intent: "capture" });
  if (locale) query.set("locale", locale);
  if (disableFunding.length) query.set("disable-funding", disableFunding.join(","));
  return `${PAYPAL_SDK_ORIGIN}/sdk/js?${query}`;
}

const pending = new Map<string, Promise<unknown>>();

/**
 * Loads the SDK and resolves with its namespace object (`window.paypal`, or `window[namespace]`). A failed load is
 * forgotten, so a later call may try again. Rejects with Error("PAYPAL_SDK_UNAVAILABLE") on a network or script error
 * or after `timeoutMs`.
 */
export function loadPaypalSdk<T = unknown>(options: PaypalSdkOptions, { timeoutMs = 15000, doc = globalThis.document }: { timeoutMs?: number; doc?: Document } = {}): Promise<T> {
  const src = paypalSdkUrl(options), name = options.namespace ?? "paypal";
  const key = `${name}\n${src}`;
  const known = pending.get(key);
  if (known) return known as Promise<T>;
  const view = doc?.defaultView as unknown as Record<string, unknown> | null;
  if (!doc || !view) return Promise.reject(Error("PAYPAL_SDK_UNAVAILABLE"));
  const promise = new Promise<T>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = src;
    script.async = true;
    if (options.namespace) script.setAttribute("data-namespace", options.namespace);
    const timer = setTimeout(() => done(Error("PAYPAL_SDK_UNAVAILABLE")), timeoutMs);
    function done(error?: Error) {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      const sdk = view?.[name];
      if (error || !sdk) { pending.delete(key); script.remove(); reject(error ?? Error("PAYPAL_SDK_UNAVAILABLE")); }
      else resolve(sdk as T);
    }
    script.onload = () => done();
    script.onerror = () => done(Error("PAYPAL_SDK_UNAVAILABLE"));
    doc.head.appendChild(script);
  });
  pending.set(key, promise);
  return promise;
}

/** Google's Pay API script (Google Pay through PayPal needs it next to the SDK). */
export const GOOGLE_PAY_SCRIPT = "https://pay.google.com/gp/p/js/pay.js";
export function loadScriptOnce(src: string, doc: Document = globalThis.document): Promise<void> {
  if (src !== GOOGLE_PAY_SCRIPT) return Promise.reject(Error("PAYPAL_SDK_CONFIG"));
  const known = pending.get(src);
  if (known) return known as Promise<void>;
  const promise = new Promise<void>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = src; script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { pending.delete(src); script.remove(); reject(Error("PAYPAL_SDK_UNAVAILABLE")); };
    doc.head.appendChild(script);
  });
  pending.set(src, promise);
  return promise;
}

/** Content-Security-Policy sources the SDK, its card fields / 3-D Secure frames, Google Pay and Apple Pay need. */
export function paypalCspSources({ sandbox = false }: { sandbox?: boolean } = {}) {
  const paypal = ["https://www.paypal.com", ...(sandbox ? ["https://www.sandbox.paypal.com"] : [])];
  return {
    script: [...paypal, "https://www.paypalobjects.com", "https://c.paypal.com", "https://pay.google.com"],
    frame: [...paypal, "https://pay.google.com"],
    connect: [...paypal, "https://api-m.paypal.com", ...(sandbox ? ["https://api-m.sandbox.paypal.com"] : []),
      "https://c.paypal.com", "https://t.paypal.com", "https://pay.google.com", "https://google.com"],
  };
}

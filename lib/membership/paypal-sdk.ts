// PRO's PayPal checkout through PayPal's JS SDK button (owner, Dec 8). The hosted approval page that the old redirect opened
// offers 「カードで支払う」, a guest path PayPal does not support for subscriptions (it ends at 「現在問題が起きているようです」).
// The SDK button is loaded for subscriptions with card, PayPal Credit and Pay Later turned off, and only the PayPal (log-in)
// button is rendered. The subscription itself is still created by the billing service (reserve, plan check, custom_id, consent);
// the button only opens PayPal's approval for that subscription id. RESOLUTE (one-time, Orders v2) is not affected.

/** Hosts the SDK uses; lib/security-headers.ts allows exactly these. Sandbox client ids load from the same script host. */
export const PAYPAL_SDK_ORIGIN = "https://www.paypal.com";
export const PAYPAL_SDK_HOSTS = ["https://www.paypal.com", "https://www.paypalobjects.com"] as const;
export const PAYPAL_SANDBOX_HOST = "https://www.sandbox.paypal.com";
/** Funding sources turned off for PRO: guest card, PayPal Credit and Pay Later. */
export const PRO_DISABLED_FUNDING = ["card", "credit", "paylater"] as const;

export function paypalSdkUrl(clientId: string): string {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(clientId)) throw Error("billing-unavailable");
  const params = new URLSearchParams({ "client-id": clientId, vault: "true", intent: "subscription", components: "buttons",
    "disable-funding": PRO_DISABLED_FUNDING.join(",") });
  return `${PAYPAL_SDK_ORIGIN}/sdk/js?${params}`;
}

/** Where PayPal's own redirect would have returned (the billing page reconciles and moves on to the thanks page). */
export const paypalReturnPath = (id: string, cancelled = false) =>
  `/research/account/billing?${new URLSearchParams({ billing: id, ...(cancelled ? { cancel: "1" } : {}) })}`;

type ButtonsOptions = {
  fundingSource: string; style: Record<string, string | number>;
  createSubscription: () => Promise<string>; onApprove: (data: { subscriptionID?: string }) => void | Promise<void>;
  onCancel: () => void; onError: (error: unknown) => void;
};
export type PaypalButtons = { isEligible: () => boolean; render: (element: HTMLElement) => Promise<void>; close?: () => Promise<void> };
export type PaypalNamespace = { FUNDING: { PAYPAL: string }; Buttons: (options: ButtonsOptions) => PaypalButtons };

const NAMESPACE = "techPhasePaypal";
let loading: { clientId: string; promise: Promise<PaypalNamespace> } | null = null;
/** Loads the SDK once per page for one client id (sandbox and live never meet on one deployment). */
export function loadPaypalSdk(clientId: string, doc: Document = document): Promise<PaypalNamespace> {
  if (loading?.clientId === clientId) return loading.promise;
  const src = paypalSdkUrl(clientId);
  const promise = new Promise<PaypalNamespace>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = src; script.async = true; script.dataset.namespace = NAMESPACE;
    script.onload = () => {
      const ns = (doc.defaultView as unknown as Record<string, PaypalNamespace | undefined>)?.[NAMESPACE];
      if (ns?.Buttons && ns.FUNDING?.PAYPAL) resolve(ns); else reject(Error("paypal-sdk"));
    };
    script.onerror = () => { script.remove(); reject(Error("paypal-sdk")); };
    doc.head.appendChild(script);
  });
  promise.catch(() => { if (loading?.promise === promise) loading = null; });
  loading = { clientId, promise };
  return promise;
}

/** PayPal's button height on PRO's sheet: the largest PayPal allows (25–55) so it matches the gold rows above it. */
export const PRO_PAYPAL_BUTTON_HEIGHT = 55;
/** The PayPal log-in button only (no card button). Pressing it asks the billing service to create the subscription (start) and
 * opens PayPal's approval for that id; the SDK opens PayPal's window at the press, so the wait for the server is inside it. */
export function proSubscriptionButtons(paypal: PaypalNamespace, start: () => Promise<{ id: string; paypalId: string }>,
  handlers: { onApproved: (path: string) => void; onCancel: () => void; onError: () => void }) {
  let started: { id: string; paypalId: string } | null = null;
  return paypal.Buttons({
    fundingSource: paypal.FUNDING.PAYPAL,
    // Black (owner, Dec 11), as tall as the sheet's gold rows (55 px: PayPal's maximum for this layout), full sheet width. Label and logo unchanged.
    style: { layout: "vertical", color: "black", shape: "rect", label: "paypal", height: PRO_PAYPAL_BUTTON_HEIGHT },
    // The subscription is created by the billing service (reserve, plan check, custom_id, consent); never in the browser.
    createSubscription: async () => { started = await start(); return started.paypalId; },
    // Never trusted on its own: the billing page reconciles with PayPal before anything is granted.
    onApprove: () => { if (started) handlers.onApproved(paypalReturnPath(started.id)); else handlers.onError(); },
    onCancel: handlers.onCancel,
    onError: handlers.onError,
  });
}

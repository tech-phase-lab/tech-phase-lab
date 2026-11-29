/**
 * PayPal JS SDK loader for Tech Phase PRO card fields (browser only). One script per currency, each under its own
 * namespace, so switching JPY/USD on the PRO card never reloads or mixes SDK instances. The client id is public (it
 * comes from the billing service's card-config); the SDK host is fixed. If a shared loader appears in lib/payments/
 * (RESOLUTE card fields), this file can be replaced by it without changing the PRO card.
 * https://developer.paypal.com/docs/checkout/save-payment-methods/during-purchase/js-sdk/cards/
 */
export type CardFieldsInstance = {
  isEligible(): boolean;
  NumberField(options?: Record<string, unknown>): { render(target: HTMLElement): Promise<void>; close?: () => Promise<void> };
  ExpiryField(options?: Record<string, unknown>): { render(target: HTMLElement): Promise<void>; close?: () => Promise<void> };
  CVVField(options?: Record<string, unknown>): { render(target: HTMLElement): Promise<void>; close?: () => Promise<void> };
  submit(): Promise<void>;
};
export type CardFieldsOptions = {
  createOrder: () => Promise<string>;
  onApprove: (data: { orderID: string; liabilityShift?: string }) => Promise<void>;
  onError: (error: unknown) => void;
  style?: Record<string, Record<string, string>>;
};
type Sdk = { CardFields(options: CardFieldsOptions): CardFieldsInstance };

const SDK = "https://www.paypal.com/sdk/js";
const loading = new Map<string, Promise<Sdk>>();
export function sdkUrl(clientId: string, currency: "JPY" | "USD") {
  if (!/^[A-Za-z0-9_-]{10,128}$/.test(clientId)) throw Error("billing-unavailable");
  const params = new URLSearchParams({ "client-id": clientId, components: "card-fields", currency, intent: "capture" });
  return `${SDK}?${params}`;
}
export const sdkNamespace = (currency: "JPY" | "USD") => `techPhasePayPalCard${currency}`;
export function loadCardSdk(clientId: string, currency: "JPY" | "USD"): Promise<Sdk> {
  const key = `${clientId}:${currency}`, namespace = sdkNamespace(currency);
  const existing = loading.get(key);
  if (existing) return existing;
  const task = new Promise<Sdk>((resolve, reject) => {
    const ready = (window as unknown as Record<string, Sdk | undefined>)[namespace];
    if (ready) { resolve(ready); return; }
    const script = document.createElement("script");
    script.src = sdkUrl(clientId, currency);
    script.async = true;
    script.dataset.namespace = namespace;
    script.onload = () => { const sdk = (window as unknown as Record<string, Sdk | undefined>)[namespace]; if (sdk) resolve(sdk); else reject(Error("billing-unavailable")); };
    script.onerror = () => { script.remove(); loading.delete(key); reject(Error("billing-unavailable")); };
    document.head.appendChild(script);
  });
  loading.set(key, task);
  return task;
}

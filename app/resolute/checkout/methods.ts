import { isPaypalClientId } from "../../../lib/payments/paypal-sdk.ts";

/** In-page payment methods the RESOLUTE checkout shows (PayPal Expanded Checkout). */
export type CheckoutMethods = { clientId: string; card: true; paypal: true; googlePay: boolean; applePay: boolean };

/**
 * Read on the server (app/resolute/checkout/page.tsx). Off unless RESOLUTE_CARD_FIELDS_ENABLED=true and the live
 * PayPal app's public client id is set (RESOLUTE_PAYPAL_LIVE_CLIENT_ID, the same value as on the RESOLUTE API service).
 * The API service has the same three flags (services/resolute-api/payments/methods.mjs): a method is offered only when
 * both sides have it on. With null the checkout is today's PayPal redirect, unchanged.
 */
export function checkoutMethods(env: Record<string, string | undefined>): CheckoutMethods | null {
  if (env.RESOLUTE_CARD_FIELDS_ENABLED !== "true" || !isPaypalClientId(env.RESOLUTE_PAYPAL_LIVE_CLIENT_ID)) return null;
  return { clientId: env.RESOLUTE_PAYPAL_LIVE_CLIENT_ID, card: true, paypal: true,
    googlePay: env.RESOLUTE_GOOGLE_PAY_ENABLED === "true", applePay: env.RESOLUTE_APPLE_PAY_ENABLED === "true" };
}

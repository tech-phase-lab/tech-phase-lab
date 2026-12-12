"use client";
import { useEffect } from "react";
import { billingReturn, cardReturnFromUrl, clearPendingCardCheckout, pendingCardCheckout, proBankUrl, proThanksUrl, resoluteBankUrl, resoluteCardReturnUrl, returnTarget } from "@/lib/membership/billing-client";

/** Back from ROBOT PAYMENT's card form without an account (RESOLUTE, owner pack resolute-paysheet-1209 §3): straight on to RESOLUTE's
 * purchase-complete page for that order as a guest, in the language the purchase was made in (kept on this device when the form was
 * posted). ROBOT PAYMENT's own query (it may carry the buyer's e-mail) is taken out of the address bar first and never passed on;
 * only the order code and 決済番号 are read. The order is settled by ROBOT PAYMENT's notice, not by this page. */
export default function GuestCardReturn() {
  useEffect(() => {
    const returned = cardReturnFromUrl(window.location.search), pending = pendingCardCheckout(), paypal = billingReturn(window.location.search);
    window.history.replaceState(window.history.state, "", window.location.pathname);
    // Tech Phase PRO without logging in (owner, Dec 12): PayPal's return, a PRO card return, or a bank form (PRO or RESOLUTE) started here.
    if (paypal.id && !returned) { window.location.replace(proThanksUrl(pending?.lang === "en" ? "en" : "ja", { paypal: paypal.id, cancel: paypal.cancelled })); return; }
    const target = returnTarget(returned, pending);
    if (target?.kind === "pro-bank") { clearPendingCardCheckout(); window.location.replace(proBankUrl(target.id)); return; }
    if (target?.kind === "resolute-bank") { clearPendingCardCheckout(); window.location.replace(resoluteBankUrl(target.id)); return; }
    if (returned?.kind === "pro") {
      clearPendingCardCheckout();
      window.location.replace(proThanksUrl(pending?.kind === "pro" && pending.id === returned.id && pending.lang === "en" ? "en" : "ja", { card: returned.id, gid: returned.gid }));
      return;
    }
    if (!returned || returned.kind !== "resolute") { window.location.replace("/research/account"); return; }
    const language = pending?.kind === "resolute" && pending.id === returned.id && pending.lang === "en" ? "en" : "ja";
    clearPendingCardCheckout();
    window.location.replace(resoluteCardReturnUrl(language, returned.id, returned.gid, true));
  }, []);
  return <main style={{ minHeight: "100vh", background: "#0b0d12" }} aria-busy="true" />;
}

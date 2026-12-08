"use client";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { BAR_EVENT, BAR_STATE_KEY, barStateFromAnswer, needsRefresh, parseBarState, writeBarState } from "@/lib/research/resolute-bar-state";
import { FIRST_VISIT_KEY, entryDecision, ownedGuardScript, signedInFromCookies, staleNotOwned } from "@/lib/resolute/landing-gate";
import { requestPlan } from "@/lib/resolute/plan-client";

/** Opening RESOLUTE: a purchaser goes to the home (the quiz first, once), everyone else sees the landing page.
 * Decided from what this device remembers, refreshed in the background; while the device cannot say for
 * sure the page stays plain dark, so a purchaser never sees the landing page, not even for a moment. */
function subscribe(notify: () => void) {
 window.addEventListener("storage", notify);
 window.addEventListener(BAR_EVENT, notify);
 return () => { window.removeEventListener("storage", notify); window.removeEventListener(BAR_EVENT, notify); };
}
const ownerHintNow = () => { try { const hint = JSON.parse(localStorage.getItem("tech-phase:member-hint") ?? "null"); return hint?.ownerAccount === true && Number.isFinite(hint.accessExpiresAt) && hint.accessExpiresAt > Date.now() ? "1" : "0"; } catch { return "0"; } };
const snapshot = () => {
 try { return `${localStorage.getItem(BAR_STATE_KEY) ?? ""}|${signedInFromCookies(document.cookie) ? "1" : "0"}|${localStorage.getItem(FIRST_VISIT_KEY) ?? ""}|${ownerHintNow()}`; } catch { return "|||"; }
};
/** `visitor` (the server saw no session cookie and no user): the first HTML is drawn as this device would decide with nothing remembered,
 * the landing page, instead of a plain dark screen until hydration. A device that remembers a purchase hides it before the first paint
 * (ownedGuardScript) and then opens the home, as before. */
export const visitorSnapshot = "|0||0";
const splash = <div style={{ minHeight: "100vh", background: "#070b14" }} aria-hidden="true" />;

export default function EntryGate({ landing, children, visitor = false }: { landing: ReactNode; children: ReactNode; visitor?: boolean }) {
 const router = useRouter();
 const [failed, setFailed] = useState(false);
 const serverSnapshot = useCallback(() => visitor ? visitorSnapshot : "", [visitor]);
 const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
 const [stateRaw, signedRaw, visited, ownerRaw] = raw.split("|");
 const signedIn = raw === "" ? null : signedRaw === "1";
 const decision = entryDecision(stateRaw || null, signedIn, undefined, ownerRaw === "1");
 const firstVisit = decision === "home" && !visited;

 useEffect(() => {
  if (signedIn === null) return;
  if (decision !== "unknown" && !needsRefresh(parseBarState(stateRaw || null), signedIn, Date.now()) && !staleNotOwned(stateRaw || null, signedIn)) return;
  const controller = new AbortController();
  (async () => {
   try {
    const response = await fetch("/api/resolute/entitlements", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
    if (controller.signal.aborted) return;
    if (response.status === 401) { writeBarState({ owned: false, anon: true }); return; }
    if (!response.ok) { setFailed(true); return; }
    const body = await response.json();
    // The owner opens the home directly: the first-time quiz is for purchasers only.
    if (body && body.accessBasis === "owner" && body.canUseTools === true) { try { localStorage.setItem(FIRST_VISIT_KEY, "1"); } catch { /* storage may be blocked */ } }
    const answer = barStateFromAnswer(body);
    if (answer) writeBarState(answer); else setFailed(true);
   } catch { if (!controller.signal.aborted) setFailed(true); }
  })();
  return () => controller.abort();
 }, [signedIn, decision, stateRaw]);

 useEffect(() => {
  if (!firstVisit) return;
  const controller = new AbortController();
  requestPlan(undefined, controller.signal).then(snapshot => {
   if (controller.signal.aborted) return;
   try { localStorage.setItem(FIRST_VISIT_KEY, "1"); } catch { /* storage may be blocked */ }
   window.dispatchEvent(new Event(BAR_EVENT));
   // A link that names the language (?lang=en) keeps it on the way to the first quiz (site audit, Nov 30).
   if (snapshot.plan === null) router.replace(new URLSearchParams(window.location.search).get("lang") === "en" ? "/resolute/diagnosis?lang=en" : "/resolute/diagnosis");
  }, () => {
   // Cannot tell: show the home rather than keep the purchaser waiting.
   if (!controller.signal.aborted) { try { localStorage.setItem(FIRST_VISIT_KEY, "1"); } catch { /* storage may be blocked */ } window.dispatchEvent(new Event(BAR_EVENT)); }
  });
  return () => controller.abort();
 }, [firstVisit, router]);

 // If the answer cannot be had, the home explains and offers a retry; the landing page is never guessed.
 if (decision === "unknown" && failed) return <>{children}</>;
 if (decision === "unknown" || firstVisit) return splash;
 return decision === "home" ? <>{children}</> : <>{visitor && <script dangerouslySetInnerHTML={{ __html: ownedGuardScript(BAR_STATE_KEY) }} />}{landing}</>;
}

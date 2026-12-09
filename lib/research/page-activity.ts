/** The pageshow that ends the page's own first load (not a back/forward-cache restore). Every reader has just read its data, so
 * treating it as a return made the account, PRO and notification screens and the feeds ask the server for everything twice. */
export const firstLoadPageshow = (event?: Event) => event?.type === "pageshow" && (event as PageTransitionEvent).persisted === false;

/** Resume public feeds after app switching or a back/forward-cache restore. */
export function observePageActivity(resume: () => void, pause: () => void) {
  const visible = (event?: Event) => { if (firstLoadPageshow(event)) return; if (document.visibilityState === "visible") resume(); else pause(); };
  const hide = () => pause();
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", visible);
  window.addEventListener("focus", visible);
  window.addEventListener("online", visible);
  if (document.visibilityState === "hidden") pause();
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", visible);
    window.removeEventListener("focus", visible);
    window.removeEventListener("online", visible);
  };
}

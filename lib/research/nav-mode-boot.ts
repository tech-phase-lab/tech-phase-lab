/** Runs before the bottom menu paints (app/research/layout.tsx, beside the member hint script): marks <html> with whether this is a plain
 * browser tab ("0") or the home-screen app ("1"), by the same two checks the menu makes after hydration (bottom-nav.tsx isBrowser). The menu's
 * stylesheet draws the browser dock from the first paint with it, instead of the floating bar first and the dock about 0.7 s later
 * (startup-followup, Dec 9). Presentation only; without the mark the menu behaves as before. */
export const navModeBoot = `(function(){try{var a=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;document.documentElement.setAttribute('data-nav-app',a?'1':'0');}catch(e){}})();`;

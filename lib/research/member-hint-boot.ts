/** Runs before the header paints: the last verified paid state (same key the display provider keeps) is
 * exposed as a data attribute so CSS can show the owner/PRO label and reload ring on the first paint.
 * It is also mirrored into the readable `tp-member-hint` cookie (lib/research/member-first-paint.ts, same encoding) so the server can
 * draw the next page as that member, and cleared when there is no valid hint.
 * A memory the check confirmed within the hour (member-first-paint.ts, MEMBER_HINT_FRESH_MS) also sets data-member-checked, so the
 * owner's label is drawn at once; an older one waits for the check (owner, Dec 18).
 * Presentation only; the real membership check still confirms or clears it after hydration. */
export const memberHintBoot = `(function(){var v='';try{var h=JSON.parse(localStorage.getItem('tech-phase:member-hint')||'null');
if(h&&Number.isFinite(h.accessExpiresAt)&&h.accessExpiresAt>Date.now()){
if(h.ownerAccount===true)document.documentElement.dataset.memberHint='owner';
else if(h.plan==='pro')document.documentElement.dataset.memberHint='pro';
if(Number.isFinite(h.verifiedAt)&&Date.now()-h.verifiedAt>=-6e4&&Date.now()-h.verifiedAt<36e5)document.documentElement.dataset.memberChecked='1';
if(h.ownerAccount===true||h.plan==='pro')v=[h.plan==='pro'?'pro':'free',h.owner?1:0,h.ownerMode?1:0,h.ownerAccount===true?1:0,Math.round(h.accessExpiresAt)].concat(Number.isFinite(h.verifiedAt)?[Math.round(h.verifiedAt)]:[]).join('.');}}catch(e){}
try{var s=location.protocol==='https:'?'; Secure':'';var m=Math.floor(Math.min(v?Number(v.split('.')[4])-Date.now():0,346e8)/1e3);
if(v&&m>0)document.cookie='tp-member-hint='+v+'; Max-Age='+m+'; Path=/; SameSite=Lax'+s;
else if(/(?:^|; )tp-member-hint=/.test(document.cookie))document.cookie='tp-member-hint=; Max-Age=0; Path=/; SameSite=Lax'+s;}catch(e){}})();`;

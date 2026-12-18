"use client";
import { keepTail } from "../keep-tail";
import Link from "next/link";
import { warmWatchlist } from "@/lib/research/watchlist-warm";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import type { Language } from "@/lib/research/data";
import { useMemberDisplay, useMemberSettled, useMemberVerified, useOwnerAccount } from "./member-display-provider";
import { useIdentitySignedIn } from "./identity-provider";
import { valueCheckEnabled } from "@/lib/research/value-check";
import { whaleMovesEnabled } from "@/lib/research/whale-moves";
import { useProIntroduction } from "./header-pro";
import { useScrollLock } from "./use-scroll-lock";
import { rememberHash } from "@/lib/research/view-hash";
import { claimSignedInNote, SIGNED_IN_NOTE_MS, SIGNED_IN_NOTE_TEXT } from "@/lib/research/signed-in-note";
import { createPortal } from "react-dom";
import { SnsLinks } from "./sns-links";
import base from "./research.module.css";
import styles from "./site-header.module.css";

/** "RESEARCH · 運営者/Owner | PRO | FREE"; signed-out and unknown visitors read FREE. */
export function planLabel(lang: Language, plan: "free" | "pro" | null, ownerAccount: boolean) {
  if (ownerAccount) return lang === "ja" ? "運営者" : "Owner";
  return plan === "pro" ? "PRO" : "FREE";
}

const REFRESHED_KEY = "tech-phase:refreshed-at";
export function reloadPage() {
  // Leave a note for the next page, which says "updated" for a moment so a reload can be told from nothing happening (owner, Oct 28).
  try { sessionStorage.setItem(REFRESHED_KEY, String(Date.now())); } catch { /* storage may be blocked */ }
  // Paint the pressed state before the full document reload.
  window.setTimeout(() => window.location.reload(), 150);
}

/** "Updating…" while the reload starts, "Updated" on the page that comes back from it. */
let updatedShown = false, updatedRead = false;
const updatedListeners = new Set<() => void>();
function subscribeUpdated(notify: () => void) { updatedListeners.add(notify); return () => { updatedListeners.delete(notify); }; }
function updatedSnapshot() {
  if (!updatedRead) {
    updatedRead = true;
    try {
      const at = Number(sessionStorage.getItem(REFRESHED_KEY));
      sessionStorage.removeItem(REFRESHED_KEY);
      if (at > 0 && Date.now() - at < 20_000) { updatedShown = true; window.setTimeout(() => { updatedShown = false; updatedListeners.forEach(listener => listener()); }, 2200); }
    } catch { /* storage may be blocked */ }
  }
  return updatedShown;
}
function RefreshNote({ updating, ja }: { updating: boolean; ja: boolean }) {
  const updated = useSyncExternalStore(subscribeUpdated, updatedSnapshot, () => false);
  if (!updating && !updated) return null;
  return <div className={styles.refreshNote} role="status" aria-live="polite">{updating ? (ja ? "更新中…" : "Updating…") : (ja ? "更新しました" : "Updated")}</div>;
}

const RefreshIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" /></svg>;

/** One-row header (owner's final design): brand · JA/EN · PRO or 更新 · menu. */
export default function SiteHeader({ lang, setLang, nav }: { lang: Language; setLang: (lang: Language) => void; nav?: ReactNode }) {
  const plan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const settled = useMemberSettled() || ownerAccount || plan !== null;
  // 「運営者/Owner」 is drawn only when it is known to be current: confirmed by the check within the hour (the usual opening, drawn at once)
  // or by this page's check. A device that still remembered the owner view after the account was switched to the FREE or PRO view on
  // another device read 「Owner」 for a moment before its real plan (owner, Dec 18). Until then the label and its shield keep their place
  // but are not drawn, so nothing moves when the confirmed label appears.
  const ownerPending = !useMemberVerified();
  const hold = { visibility: "hidden" } as const;
  const pathname = usePathname();
  // The menu is drawn from what the device remembers (the pre-paint hint) until the membership check answers, so it never changes shape after opening.
  const hint = useSyncExternalStore(() => () => {}, () => document.documentElement.dataset.memberHint ?? "", () => "");
  const member = ownerAccount || plan === "pro";
  const menuMember = member || (!settled && hint !== "");
  const menuOwner = ownerAccount || (!settled && hint === "owner");
  const pro = useProIntroduction();
  const signedIn = useIdentitySignedIn();
  const [menu, setMenu] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const ja = lang === "ja";
  function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    // The arrow turns once (0.7 s) as the page reloads immediately after.
    reloadPage();
  }
  // Desktop (owner, Oct 14; every research page since Oct 27): two buttons left of the home icon.
  const home = pathname === "/research";
  const tier = ownerAccount ? "owner" : plan === "pro" ? "pro" : "free";
  // Desktop home button (owner, Oct 9): on the home page itself, return to the
  // main view the same way the phone bar does.
  function goHome(event: MouseEvent<HTMLAnchorElement>) {
    if (pathname !== "/research" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", "/research#research-main");
    rememberHash("#research-main");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return <>
    <header className={styles.header} data-plan={tier} data-promo={home ? "home" : "on"}>
      <Link href="/research" className={styles.brand} aria-label="Tech Phase Research">
        <span className={styles.markWrap}><span className={`${base.logoMark} ${styles.mark}${home ? "" : ` ${styles.markInline}`}`} aria-hidden="true" /></span>
        <span className={styles.words}><span className={`${base.brandText} ${styles.name}`}>TECH PHASE</span><small className={styles.sub}>
          {tier === "pro" && <svg className={styles.planIcon} viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></svg>}
          {tier === "owner" && <svg className={styles.planIcon} style={ownerPending ? hold : undefined} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" /><path d="M12 8l3.2 3.5L12 16l-3.2-4.5z" /></svg>}
          {settled
            ? <><span>RESEARCH ·</span><span className={styles.planName} style={ownerAccount && ownerPending ? hold : undefined}>{planLabel(lang, plan, ownerAccount)}</span></>
            : <><span>RESEARCH</span>
                <span className={styles.hintOwner}><span>·</span><span className={`${styles.planName} ${styles.hintHold}`}>{planLabel(lang, null, true)}</span></span>
                <span className={styles.hintPro}><span>·</span><span className={styles.planName}>PRO</span></span></>}</small></span>
      </Link>
      {nav && <div className={styles.center}>{nav}</div>}
      <div className={styles.tools}>
        <div className={styles.promo}>
          <Link href="/research/pro" prefetch={false} className={styles.proBtn} aria-label={ja ? "Tech Phase PROを見る" : "See Tech Phase PRO"}><span>Tech Phase PRO</span><b className={styles.proTag}>PRO</b></Link>
          <Link href={ja ? "/resolute" : "/resolute?lang=en"} className={styles.rzBtn} aria-label="RESOLUTE"><span aria-hidden="true">⚓</span>RESOLUTE</Link>
        </div>
        <Link href="/research#research-main" className={`${styles.ico} ${styles.home}`} aria-label={ja ? "ホームへ" : "Home"} onClick={goHome}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" /></svg>
        </Link>
        <div className={styles.lang} role="group" aria-label={ja ? "言語" : "Language"}>
          <button type="button" data-research-lang="ja" aria-pressed={ja} onClick={() => setLang("ja")}>JA</button>
          <button type="button" data-research-lang="en" aria-pressed={!ja} onClick={() => setLang("en")}>EN</button>
        </div>
        <SignInEntry ja={ja} gold={member} />
        {member
          ? <button type="button" className={`${styles.ring} ${refreshing ? styles.spinOnce : ""}`} aria-label={ja ? "再読み込み" : "Refresh"} aria-busy={refreshing} onClick={refresh}>
              <svg className={styles.ringTrack} viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" /></svg>
              <RefreshIcon />
            </button>
          : !settled
          ? <><span className={`${styles.pro} ${styles.hintHide}`} style={{ visibility: "hidden" }} aria-hidden="true">PRO</span>
              <button type="button" className={`${styles.ring} ${styles.hintRing}`} aria-label={ja ? "再読み込み" : "Refresh"} onClick={refresh}>
                <svg className={styles.ringTrack} viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" /></svg>
                <RefreshIcon />
              </button></>
          : <Link href="/research/pro" prefetch={false} className={styles.pro} aria-label={ja ? "PROを見る" : "Explore PRO"}>PRO</Link>}
        <button type="button" className={`${styles.ico} ${styles.menuBtn}`} aria-label={ja ? "メニュー" : "Menu"} aria-expanded={menu} aria-controls="site-menu" onClick={() => { if (!menu) window.dispatchEvent(new Event("tech-phase:menu-open")); setMenu(value => !value); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          {signedIn === true && <MenuCheck gold={member} />}
        </button>
      </div>
    </header>
    <RefreshNote updating={refreshing} ja={ja} />
    {signedIn === true && settled && <SignedInNote ja={ja} gold={member} />}
    {menu && <SiteMenu lang={lang} member={menuMember} ownerAccount={menuOwner} onClose={closeMenu} onRefresh={refresh} onPro={() => pro.toggle(true)} />}
  </>;
}

/** The sign-in entry on a PC (owner, Nov 29, pc-login-1129): signed out, a filled 「ログイン」 button to the sign-in screen, right of JA/EN;
 * signed in, a round account icon with a person mark, to My account (owner, login-check-market-1130: no initial; mint for FREE, gold for PRO).
 * While the identity SDK is still loading the place is kept, empty. A phone's header has neither (menu-account-1129): only the small ✓ on the
 * menu button once signed in (MenuCheck). */
function SignInEntry({ ja, gold }: { ja: boolean; gold: boolean }) {
  const signedIn = useIdentitySignedIn();
  if (signedIn === true) return <AccountMark ja={ja} gold={gold} />;
  if (signedIn === null) return <span className={`${styles.signIn} ${styles.signInWait}`} aria-hidden="true">{ja ? "ログイン" : "Sign in"}</span>;
  return <Link href="/research/account" className={styles.signIn}>{ja ? "ログイン" : "Sign in"}</Link>;
}
/** The white check mark of the signed-in mark: small and bold so it reads clearly inside an 18px (or 13px) circle. */
const CheckMark = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 12.5l3.6 3.6L17.5 8.6" /></svg>;
/** Phone, signed in (owner, login-check-market-1130, replacing the initial of menu-account-1129): an 18px circle with a white ✓ over the menu
 * button's lower right corner — mint for FREE, the header's gold for PRO (a dark ✓). Never a name or an e-mail address. The button still just opens the menu. */
function MenuCheck({ gold }: { gold: boolean }) {
  return <span className={styles.menuCheck} data-gold={gold || undefined} data-signed-mark="phone" aria-hidden="true"><CheckMark /></span>;
}
function AccountMark({ ja, gold }: { ja: boolean; gold: boolean }) {
  return <Link href="/research/account" className={styles.accountIcon} data-gold={gold || undefined} data-signed-mark="desktop" aria-label={ja ? "マイアカウント" : "My account"}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="4" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg></Link>;
}

/** The note right after signing in (owner, login-check-market-1130): a bubble under the header, its corner pointing at the signed-in mark
 * (the ✓ on the menu button on a phone, the round account icon on a PC). Once per device; it fades after about 4 seconds and any tap closes it.
 * Navy with a mint line for FREE, deep gold-brown with a gold line for PRO (and the owner). */
let signedNoteUntil = 0;
function SignedInNote({ ja, gold }: { ja: boolean; gold: boolean }) {
  const [place, setPlace] = useState<{ top: number; right: number; arrow: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let fade: ReturnType<typeof setTimeout> | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const leave = () => { signedNoteUntil = 0; setLeaving(true); clearTimeout(fade); fade = setTimeout(() => setDone(true), 260); };
    // Measured after the header has been laid out; the device's "shown" mark is written only when the note is really going to show.
    const frame = requestAnimationFrame(() => {
      const target = Array.from(document.querySelectorAll<HTMLElement>("[data-signed-mark]")).find(element => element.getBoundingClientRect().width > 0);
      if (!target) return;
      // The header can be drawn again while the note is up (a page part settling): the note then carries on for the rest of its 4 seconds.
      if (Date.now() >= signedNoteUntil) {
        let storage: Storage | null = null;
        try { storage = window.localStorage; } catch { /* storage may be blocked */ }
        if (!claimSignedInNote(storage)) return;
        signedNoteUntil = Date.now() + SIGNED_IN_NOTE_MS;
      }
      const mark = target.getBoundingClientRect(), width = document.documentElement.clientWidth;
      const centre = mark.left + mark.width / 2;
      const header = target.closest("header")?.getBoundingClientRect();
      // The bubble's right edge sits a little right of the mark (never closer than 10px to the screen's edge); its corner stays clear of the rounded end.
      const right = Math.max(10, width - centre - 22);
      setPlace({ top: Math.max(header?.bottom ?? 0, mark.bottom) + 12, right, arrow: Math.max(20, width - right - centre) });
      timer = setTimeout(leave, signedNoteUntil - Date.now());
      window.addEventListener("pointerdown", leave, { capture: true, once: true });
      window.addEventListener("keydown", leave, { capture: true, once: true });
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); clearTimeout(fade); window.removeEventListener("pointerdown", leave, { capture: true }); window.removeEventListener("keydown", leave, { capture: true }); };
  }, []);
  if (done || !place) return null;
  const text = SIGNED_IN_NOTE_TEXT[ja ? "ja" : "en"];
  return createPortal(<div className={styles.signedNote} data-gold={gold || undefined} data-leaving={leaving || undefined} role="status" style={{ top: place.top, right: place.right, ["--arrow" as string]: `${place.arrow}px` }}>
    <b>{text.title}</b>
    <span>{text.before}<span className={styles.noteCheck} data-gold={gold || undefined} role="img" aria-label="✓"><CheckMark /></span>{text.after}</span>
  </div>, document.body);
}

type MenuIcon = keyof typeof menuIcons;
const menuIcons = {
  news: <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h6M9 13h6" />,
  alerts: <path d="M13 3L5 14h6l-1 7 8-11h-6z" />,
  gem: <path d="M12 3l7 9-7 9-7-9z" />,
  next: <path d="M9 6l6 6-6 6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
  bell: <path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4" />,
  refresh: <path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" />,
  tracked: <path d="M5 20V9l7-5 7 5v11zM9 20v-6h6v6" />,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>,
  changes: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  targets: <path d="M4 4v16h16M9 16v-5M13 16V8M17 16v-3" />,
  saved: <path d="M7 4h10v16l-5-4-5 4z" />,
  notebook: <><path d="M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6zM6 3v18M10 8h6M10 12h6" /></>,
  wallet: <><path d="M4 7a2 2 0 0 1 2-2h11v3M4 7v10a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H6a2 2 0 0 1-2-2z" /><circle cx="16.5" cy="13.5" r="1" /></>,
  anchor: <><circle cx="12" cy="5" r="2" /><path d="M12 7v14M7 11h10M5 15c0 3 3 5 7 5s7-2 7-5" /></>,
  desk: <path d="M4 6h16v10H4zM9 20h6M12 16v4M8 10h8" />,
  search: <><circle cx="11" cy="11" r="6" /><path d="M16 16l5 5" /></>,
  market: <><circle cx="12" cy="12" r="3" /><path d="M12 2v5M12 17v5M2 12h5M17 12h5" /></>,
  share: <path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />,
  watch22: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></>,
  bars: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  compare: <path d="M12 4v16M5 8h14M5 8l-2 5h4zM19 8l-2 5h4z" />,
  pulse: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  tag: <><path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1.4 1.4 0 0 1 0 2l-6.2 6.2a1.4 1.4 0 0 1-2 0z" /><circle cx="8.3" cy="8.3" r="1.4" /></>,
  whale: <path d="M12 20.5v-7.2M12 13.3C10.4 9.6 7 7.6 3 7.8c1 3.4 4.6 5.8 9 5.5zM12 13.3c1.6-3.7 5-5.7 9-5.5-1 3.4-4.6 5.8-9 5.5z" />,
  radar: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><path d="M12 12l5-5M12 3.5v2M3.5 12h2" /></>,
  crown: <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" />,
  book: <path d="M4 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H4zM20 5h-6" />,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" /></>,
} as const;
/** The PRO emblem (owner, Oct 26): a gold crown for PRO, a star for the owner; `shine` lets light sweep across it. */
function ProBadge({ size = 22, shine = false, star = false }: { size?: number; shine?: boolean; star?: boolean }) {
  const id = useId();
  return <svg className={shine ? `${styles.proBadge} ${styles.proShine}` : styles.proBadge} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <defs>
      <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff3c9" /><stop offset=".5" stopColor="#e8c46a" /><stop offset="1" stopColor="#a67c24" /></linearGradient>
      <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff8dc" /><stop offset="1" stopColor="#c9972f" /></linearGradient>
    </defs>
    {star
      ? <path d="M16 2.8l3.9 8.1 8.9 1.2-6.5 6.2 1.6 8.8L16 22.7l-7.9 4.4 1.6-8.8-6.5-6.2 8.9-1.2z" fill={`url(#${id}a)`} stroke="#8a6518" strokeWidth=".9" strokeLinejoin="round" />
      : <>
        <path d="M3.5 10.5l5.6 5.2L16 6l6.9 9.7 5.6-5.2-2.1 14.2H5.6z" fill={`url(#${id}a)`} stroke="#8a6518" strokeWidth=".9" strokeLinejoin="round" />
        <path d="M5.6 24.7h20.8v3.1H5.6z" fill={`url(#${id}b)`} stroke="#8a6518" strokeWidth=".8" strokeLinejoin="round" />
        <circle cx="3.5" cy="9.6" r="2" fill={`url(#${id}b)`} stroke="#8a6518" strokeWidth=".6" /><circle cx="16" cy="5.2" r="2.2" fill={`url(#${id}b)`} stroke="#8a6518" strokeWidth=".6" /><circle cx="28.5" cy="9.6" r="2" fill={`url(#${id}b)`} stroke="#8a6518" strokeWidth=".6" />
        <path d="M9 24l1.4-6.5M16 24V13M23 24l-1.4-6.5" stroke="#fff3c9" strokeOpacity=".5" strokeWidth=".8" fill="none" />
      </>}
    {shine && <rect className={styles.proSweep} x="-14" y="0" width="9" height="32" fill="#fff" fillOpacity=".55" transform="skewX(-20)" />}
  </svg>;
}
const Icon = ({ name, className }: { name: MenuIcon; className?: string }) => <svg className={className} viewBox="0 0 24 24" aria-hidden="true">{menuIcons[name]}</svg>;

/** Menu sheet (owner's "プラン別メニュー見本"): plan card, two short buttons,
 * then PRO (members only), Research and Guides. Phone: bottom sheet; desktop:
 * a panel from the top right with the same content. */
function SiteMenu({ lang, member, ownerAccount, onClose, onRefresh, onPro }: { lang: Language; member: boolean; ownerAccount: boolean; onClose: () => void; onRefresh: () => void; onPro: () => void }) {
  const ja = lang === "ja";
  const pathname = usePathname();
  const panel = useRef<HTMLElement>(null);
  const unlock = useScrollLock(true);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  useEffect(() => {
    // Phone sheet follows the finger (owner, Oct 9): past the top it slides
    // down and closes when pulled far enough; past the end it gives a little.
    const sheet = panel.current;
    if (!sheet || !window.matchMedia("(max-width:760px)").matches) return;
    let start: number | null = null, offset = 0;
    const place = (value: number, animate: boolean) => {
      offset = value;
      sheet.style.transition = animate ? "transform .22s cubic-bezier(.3,.9,.3,1)" : "none";
      sheet.style.transform = value ? `translateY(${value}px)` : "";
    };
    const down = (event: TouchEvent) => { start = event.touches.length === 1 ? event.touches[0].clientY : null; };
    const move = (event: TouchEvent) => {
      if (start === null) return;
      const dy = event.touches[0].clientY - start;
      const atTop = sheet.scrollTop <= 0, atEnd = sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 1;
      if (dy > 0 && atTop) place(dy, false);
      else if (dy < 0 && atEnd) place(Math.max(dy * 0.25, -28), false);
      else if (offset) place(0, false);
    };
    const up = () => {
      if (start === null) return;
      start = null;
      if (offset > 90) { place(window.innerHeight, true); window.setTimeout(onClose, 180); }
      else if (offset) place(0, true);
    };
    sheet.addEventListener("touchstart", down, { passive: true });
    sheet.addEventListener("touchmove", move, { passive: true });
    sheet.addEventListener("touchend", up);
    sheet.addEventListener("touchcancel", up);
    return () => {
      sheet.removeEventListener("touchstart", down); sheet.removeEventListener("touchmove", move);
      sheet.removeEventListener("touchend", up); sheet.removeEventListener("touchcancel", up);
    };
  }, [onClose]);
  function navigate(event: MouseEvent<HTMLAnchorElement>, href: string) {
    const samePage = pathname === "/research" && href.startsWith("/research#");
    // Going to another page: do not carry this page's scroll position over to it (it used to open halfway down).
    unlock(samePage);
    onClose();
    if (!samePage) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
    rememberHash(href.slice(href.indexOf("#")));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const act = (run: () => void) => () => { unlock(); onClose(); run(); };
  const realtime = ja ? "リアルタイム監視" : "Real-time monitoring";
  const alerts = ja ? "スマホ通知" : "Mobile alerts";
  const item = (href: string, icon: MenuIcon, label: string, extra?: ReactNode, note?: string) =>
    <Link key={href} className={styles.item} href={href} onClick={event => navigate(event, href)} onPointerDown={href === "/research/watchlist" ? warmWatchlist : undefined}><span className={styles.glassIcon}><Icon name={icon} className={styles.itemIcon} /></span><span>{label}{note && <small className={styles.itemNote}>{note}</small>}</span>{extra}<Icon name="next" className={styles.chev} /></Link>;
  const tile = (href: string, icon: MenuIcon, label: string) =>
    <Link key={href} className={styles.proTile} href={href} onClick={event => navigate(event, href)}><Icon name={icon} className={styles.itemIcon} /><span>{label}</span></Link>;
  const my = (href: string, icon: MenuIcon, label: string) =>
    <Link key={href} className={styles.myItem} href={href} onClick={event => navigate(event, href)} onPointerDown={href === "/research/watchlist" ? warmWatchlist : undefined}><span className={styles.myIcon}><Icon name={icon} /></span><span className={styles.myName}>{label}</span></Link>;
  const heading = (text: string, crown = false) => <h4>{crown && <Icon name="crown" className={styles.headCrown} />}<span className={styles.headText}>{text}</span></h4>;
  // Shown once the owner turns it on; the owner's accounts see it before that (AGENTS.md, operator access).
  const valueCheck = valueCheckEnabled() || ownerAccount;
  const whaleMoves = whaleMovesEnabled() || ownerAccount;
  const perks = [`RIZEL'S DESK`, ja ? "テーマランキング" : "Theme Ranking", ja ? "銘柄比較" : "Compare", ja ? "連関マップ" : "Relationship maps", realtime, alerts];
  return <>
    <button type="button" className={styles.backdrop} aria-label={ja ? "メニューを閉じる" : "Close menu"} onClick={onClose} />
    <nav ref={panel} id="site-menu" tabIndex={-1} className={member ? `${styles.sheet} ${styles.luxe}` : `${styles.sheet} ${styles.navy}`} aria-label={ja ? "メニュー" : "Menu"}>
      <div className={styles.grab} aria-hidden="true" />
      <div className={styles.shHead}><h2>{ja ? "メニュー" : "Menu"}</h2>
        <span className={styles.headTools}>
          <button type="button" className={styles.refreshPill} onClick={act(onRefresh)}><Icon name="refresh" />{ja ? "再読み込み" : "Refresh"}</button>
          <button type="button" className={styles.close} aria-label={ja ? "閉じる" : "Close"} onClick={onClose}><Icon name="close" /></button>
        </span>
      </div>
      {member
        ? <div className={styles.memberCard}><div className={styles.memberInner}>
            <span className={styles.crownDisc} aria-hidden="true">{ownerAccount ? <svg viewBox="0 0 24 24" className={styles.ownerSeal}><path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" /><path d="M12 7.6l3.6 4-3.6 5-3.6-5z" className={styles.ownerGem} /></svg> : <Icon name="crown" />}</span>
            <span className={styles.memberText}><b>{ownerAccount ? "OWNER" : "PRO MEMBER"}</b><small>{ja ? "全機能をご利用中です" : "All features unlocked"}</small></span>
            <Link className={styles.manage} href="/research/account" onClick={event => navigate(event, "/research/account")}>{ja ? "プランの管理" : "Manage plan"} ›</Link>
          </div></div>
        : <button type="button" className={styles.cardFree} aria-label={ja ? "PROの案内を見る" : "Learn more about PRO"} onClick={act(onPro)}>
            <span className={styles.frTop}><span className={styles.frTitle}><ProBadge size={24} /><span>{keepTail(ja ? "PROで、もっと深く" : "Go deeper with PRO", !ja)}</span></span><span className={styles.frGo}>{ja ? "案内を見る" : "Learn more"}<Icon name="next" /></span></span>
            <span className={styles.frPerks} lang={ja ? "ja" : "en"}>{perks.map(name => <span key={name}>{name}</span>)}</span>
          </button>}
      {!member && <div className={styles.grp}>
        {item("/research/pro-experience", "crown", ja ? "PRO機能体験" : "PRO feature tour", <b className={styles.proTagMini}><Icon name="crown" className={styles.proTagCrown} />PRO</b>)}
      </div>}
      <div className={styles.grp}>
        {heading(ja ? "ニュース" : "News")}
        {item("/research/news", "alerts", ja ? "ハイテク速報" : "Tech Alerts", member ? <b className={styles.liveTag}>LIVE</b> : undefined, member ? undefined : (ja ? "30分遅れ · 直近5件" : "30-minute delay · latest 5 updates"))}
        {item("/research/general-news", "news", ja ? "注目トピック" : "Top Topics")}
      </div>
      {member && <div className={styles.grp}>
        {heading(ja ? "PRO機能" : "PRO features", true)}
        <div className={styles.proTiles}>
          {tile("/research/notes", "desk", "RIZEL'S DESK")}
          {tile("/research#monitored-companies", "watch22", ja ? "監視22銘柄" : "22 Tracked Stocks")}
          {tile("/research/themes", "bars", ja ? "テーマランキング" : "Theme Ranking")}
          {/* Owner's sheet (Nov 22): トレジャーハント (formerly 割安判別ツール) right of Theme Ranking, クジラの足あと right of Compare. 財務レーダー stays under Research. */}
          {valueCheck && tile("/research/treasure-hunt", "tag", ja ? "トレジャーハント" : "Treasure Hunt")}
          {tile("/research/compare", "compare", ja ? "銘柄比較" : "Compare")}
          {whaleMoves && tile("/research/whales", "whale", ja ? "クジラの足あと" : "Whale Tracks")}
        </div>
      </div>}
      <div className={styles.grp}>
        {heading(ja ? "リサーチ" : "Research")}
        {item("/research/stocks", "search", ja ? "銘柄検索" : "Stock Search")}
        {item("/research/market", "market", ja ? "マーケット" : "Markets")}
        {/* シェアボード (owner pack share-board-1201): right under マーケット, one line, in the FREE and the PRO menu alike. */}
        {item("/research/share-board", "share", ja ? "シェアボード" : "Share Board")}
        {item("/research/calendar", "calendar", ja ? "決算・経済指標" : "Earnings & economic calendar")}
        {item("/research/capital-map", "pulse", ja ? "資本マップ" : "Capital Map")}
        {item("/research/radar", "radar", ja ? "財務レーダー" : "Financial Radar")}
        {item("/research/price-targets", "bars", ja ? "目標株価" : "Price targets")}
      </div>
      <div className={styles.grp}>
        {heading(ja ? "マイページ" : "My workspace")}
        {member ? <div className={styles.myGrid}>
          {my("/research/portfolio", "wallet", ja ? "資産管理" : "Portfolio")}
          {my("/research/watchlist", "star", ja ? "ウォッチリスト" : "Watchlist")}
          {my("/research/notebook", "notebook", ja ? "銘柄手帳" : "Stock Notebook")}
          {my("/research#saved", "saved", ja ? "リサーチノート" : "Research notes")}
          {my("/research/notifications", "bell", alerts)}
          {my("/research/account", "account", ja ? "アカウント" : "Account")}
        </div> : <>
          {item("/research/watchlist", "star", ja ? "ウォッチリスト" : "Watchlist")}
          {item("/research/notebook", "notebook", ja ? "銘柄手帳" : "Stock Notebook")}
          {item("/research#saved", "saved", ja ? "リサーチノート" : "Research notes")}
          {/* Owner pack sns-links-1201: FREE's Account sits here as the last My workspace row, like PRO's. */}
          {item("/research/account", "account", ja ? "アカウント" : "Account")}
        </>}
      </div>
      <Link href={ja ? "/resolute" : "/resolute?lang=en"} className={styles.resCard} onClick={event => navigate(event, ja ? "/resolute" : "/resolute?lang=en")}>
        <span className={styles.resEmblem} aria-hidden="true"><Icon name="anchor" /></span>
        <span className={styles.resText}><b>RESOLUTE</b><small>{ja ? "暴落に備える、自分だけのルール作り" : "Your own rules for a market crash"}</small></span>
        <Icon name="next" className={styles.resChev} />
      </Link>
      <div className={styles.footLinks}>
        <Link href="/research/learn" onClick={event => navigate(event, "/research/learn")}>{ja ? "米国株のはじめ方" : "US stock basics"}</Link><i aria-hidden="true">|</i>
        <Link href="/research/faq" onClick={event => navigate(event, "/research/faq")}>{ja ? "よくある質問・使い方" : "FAQ & help"}</Link>
      </div>
      <SnsLinks lang={ja ? "ja" : "en"} className={styles.menuSns} />
    </nav>
  </>;
}

"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useResearchLanguage } from "./use-research-language";
import styles from "./first-star-prompt.module.css";

/** Once per device (owner, Nov 29): the first ★ a signed-out visitor taps opens this note at the bottom of the screen. */
const SHOWN_KEY = "tech-phase:first-star-prompt:v1";
const EVENT = "tech-phase:first-star";
let open = false;
/** True while the note is on screen; the short "added" toast stays away so the two do not cover each other. */
export function firstStarPromptOpen() { return open; }
function alreadyShown() { try { return localStorage.getItem(SHOWN_KEY) === "1"; } catch { return true; } }
/** Called when a signed-out visitor's ★ adds a stock. Does nothing after the note has been shown once on this device. */
export function announceFirstStar() {
  if (typeof window === "undefined" || alreadyShown()) return;
  try { localStorage.setItem(SHOWN_KEY, "1"); } catch { return; }
  open = true;
  window.dispatchEvent(new Event(EVENT));
}

export default function FirstStarPrompt() {
  const [lang] = useResearchLanguage(), ja = lang === "ja";
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = () => setShown(true);
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  if (!shown) return null;
  const close = () => { open = false; setShown(false); };
  return <div className={styles.prompt} role="dialog" aria-labelledby="first-star-title">
    <p id="first-star-title" className={styles.title}><span aria-hidden="true">★</span>{ja ? "ウォッチリストに追加しました" : "Added to your watchlist"}</p>
    <p className={styles.text}>{ja ? "ログインしておくと、端末を変えても消えません。" : "Sign in to keep it, even on another device."}</p>
    <div className={styles.actions}>
      <button type="button" className={styles.later} onClick={close}>{ja ? "あとで" : "Later"}</button>
      <Link href="/research/account" className={styles.signIn} onClick={close}>{ja ? "ログインする" : "Sign in"}</Link>
    </div>
  </div>;
}

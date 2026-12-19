"use client";
import { useSyncExternalStore } from "react";
import LoadingWordmark from "../loading-wordmark";
import { recall } from "@/lib/resolute/view-memory";
import styles from "../diagnosis.module.css";

/** Opening RESOLUTE from Tech Phase (the standing bar, the bottom menu): the page waits on the server for the sign-in, a bank transfer
 * and the thermometer before it can be drawn, and until then a tap showed nothing for seconds (owner, Dec 19: tapped again and again).
 * This answers the tap at once with the home's own loader (the same anchor, wordmark and 「確認中…」 the home shows while it checks).
 * Only /resolute itself (this route group); the other RESOLUTE pages are unchanged. In the first HTML of a direct load it is the plain
 * dark screen EntryGate shows while the device cannot decide yet, so a visitor is never shown the loader before the landing page. */
const noop = () => () => {};
const onDevice = () => true, onServer = () => false;
const english = () => { try { return recall<string>("locale") === "en" || new URLSearchParams(window.location.search).get("lang") === "en"; } catch { return false; } };

export default function ResoluteEntryLoading() {
 const client = useSyncExternalStore(noop, onDevice, onServer);
 const en = useSyncExternalStore(noop, english, onServer);
 if (!client) return <div style={{ minHeight: "100vh", background: "#070b14" }} aria-hidden="true" />;
 return <main className={`${styles.page} ${styles.mobile} ${styles.homePage}`} lang={en ? "en" : "ja"}><div className={styles.homeWrap}>
  <section className={styles.loadingBrand} role="status" aria-live="polite">
   <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="9" r="4" /><path d="M24 13v28M17 19h14M9 31c0 7 7 11 15 11s15-4 15-11M5 33l4-4 4 4M35 33l4-4 4 4" /></svg>
   <LoadingWordmark /><span>{en ? "Checking…" : "確認中…"}</span></section>
 </div></main>;
}

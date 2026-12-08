"use client";

import Link from "next/link";
import HomeLink from "../home-link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { parsePreferences } from "@/lib/resolute/preferences-data";
import { PreferencesError, requestPreferences } from "@/lib/resolute/preferences-client";
import AddToHomeSteps from "../add-to-home-steps";
import styles from "./settings.module.css";
import d from "../diagnosis.module.css";
import { ResoluteHeader, ResolutePcFrame } from "../tool-shell";
import { useDesktop } from "../use-desktop";
import { usePathname } from "next/navigation";
import SectionHeading from "../section-heading";
import { recall, remember } from "@/lib/resolute/view-memory";

const copy = {
  ja: { title: "言語とタイムゾーン", intro: "RESOLUTEで使う言語と、日時を表示する地域を設定します。",
    language: "言語", choose: "選択してください", zone: "タイムゾーン",
    device: "端末のタイムゾーンを使う", deviceError: "端末の地域を取得できませんでした。一覧から選んでください。",
    save: "設定を保存", saving: "保存しています…", loading: "設定を読み込んでいます…",
    unset: "設定がまだ保存されていません。言語とタイムゾーンを選んで保存してください。",
    saved: "設定を保存しました。", changed: "変更はまだ保存されていません。", invalid: "言語と有効なタイムゾーンを選んでください。",
    loadError: "設定を読み込めませんでした。時間をおいて再読込してください。",
    saveError: "保存を確認できませんでした。保存済みの設定を再読込して確認してください。",
    reload: "保存済みの設定を再読込", login: "設定を保存するにはログインしてください。",
    account: "ログイン画面へ", afterLogin: "ログイン後にこの画面へ戻り、設定を再読込してください。" },
  en: { title: "Language & time zone", intro: "Choose the language for RESOLUTE and the time zone used to display dates and times.",
    language: "Language", choose: "Please select", zone: "Time zone",
    device: "Use this device’s time zone", deviceError: "We couldn’t detect your time zone. Please choose one from the list.",
    save: "Save settings", saving: "Saving…", loading: "Loading settings…",
    unset: "Your settings haven’t been saved yet. Choose a language and time zone, then save.",
    saved: "Settings saved.", changed: "You have unsaved changes.", invalid: "Choose a language and a valid time zone.",
    loadError: "We couldn’t load your settings. Try again in a moment.",
    saveError: "We couldn’t confirm your settings were saved. Reload them to check.",
    reload: "Reload saved settings", login: "Sign in to save your settings.", account: "Go to sign-in",
    afterLogin: "After signing in, return here and reload your settings." },
};
/** audit-fixes-1208 B13: the time zone is chosen from a list (it was typed, 「America/New_York」). The device's zone and a saved zone that
 * is not listed here are added to the list under their own names. The Japanese names use only characters in RESOLUTE's font subset. */
const ZONES: readonly (readonly [string, string, string])[] = [
  ["Asia/Tokyo", "日本", "Japan"], ["America/New_York", "米国東部", "US Eastern"], ["America/Chicago", "米国中部", "US Central"],
  ["America/Denver", "米国マウンテン", "US Mountain"], ["America/Los_Angeles", "米国太平洋", "US Pacific"], ["Pacific/Honolulu", "ハワイ", "Hawaii"],
  ["Europe/London", "英国", "UK"], ["Europe/Paris", "ドイツ・フランス", "Germany & France"], ["Asia/Shanghai", "中国", "China"],
  ["Asia/Taipei", "台湾", "Taiwan"], ["Asia/Seoul", "韓国", "South Korea"], ["Asia/Kolkata", "インド", "India"],
  ["Australia/Sydney", "オーストラリア東部", "Australia Eastern"], ["UTC", "世界標準時", "UTC"],
];
/** The device's zone when it is a valid one, else Japan. */
function deviceZone(): string {
  try { return parsePreferences({ locale: "ja", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })?.timezone ?? "Asia/Tokyo"; }
  catch { return "Asia/Tokyo"; }
}
type Phase = "loading" | "ready" | "saving" | "saved" | "signed-out" | "error";
type Message = "unset" | "saved" | "changed" | "invalid" | "loadError" | "saveError" | "deviceError" | null;

export default function SettingsScreen({ identityReady = true }: { identityReady?: boolean }) {
  // The language already shown in this tab (chosen with EN/JA on another RESOLUTE page) carries over to this page; it was
  // replaced by Japanese here when nothing had been saved yet (English review, Dec 1). Same order as tool-shell.tsx:
  // a ?lang= link, then the language shown in this tab, then the saved preference, then Japanese.
  const [viewLocale, setShownLocale] = useState<"ja" | "en">(() => recall<"ja" | "en">("locale") ?? "ja");
  const setViewLocale = (next: "ja" | "en") => { remember("locale", next); setShownLocale(next); };
  const desktop = useDesktop(), pathname = usePathname();
  const [locale, setLocale] = useState("");
  const [timezone, setTimezone] = useState("");
  const [phase, setPhase] = useState<Phase>("loading");
  const [message, setMessage] = useState<Message>(null);
  const [loaded, setLoaded] = useState(false);
  const pending = useRef<AbortController | null>(null);
  // A link that names the language (?lang=en / ?lang=ja) opens the page in it, as on the other RESOLUTE screens (tool-shell.tsx);
  // this page always opened in Japanese (site sweep, Nov 29). The saved preference no longer overrides a language the link named.
  const asked = useRef<"ja" | "en" | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("lang");
    // The address is only known in the browser, after the first (server) render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (value === "en" || value === "ja") { asked.current = value; remember("locale", value); setShownLocale(value); }
  }, []);
  const c = copy[viewLocale];
  const busy = !identityReady || phase === "loading" || phase === "saving";

  function load(controller: AbortController) {
    return requestPreferences(undefined, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      // Nothing saved yet: the device's zone (else Japan) is chosen to start with (B13).
      setLocale(value.locale ?? ""); setTimezone(value.timezone ?? deviceZone());
      // The saved language is used only when this tab has not shown one yet, so a reader on the English pages is not
      // switched to the saved (or Japanese) language just by opening settings.
      if (value.locale && !asked.current && recall("locale") === undefined) setViewLocale(value.locale);
      setLoaded(true); setPhase("ready"); setMessage(value.configured ? null : "unset");
    }, error => {
      if (controller.signal.aborted) return;
      setLoaded(false); setTimezone(current => current || deviceZone());
      const signedOut = error instanceof PreferencesError && error.kind === "signed-out";
      setPhase(signedOut ? "signed-out" : "error"); setMessage(signedOut ? null : "loadError");
    });
  }

  useEffect(() => {
    if (!identityReady) return;
    const controller = new AbortController(); pending.current = controller;
    void load(controller);
    return () => { pending.current?.abort(); };
  }, [identityReady]);

  function reload() {
    pending.current?.abort();
    setPhase("loading"); setMessage(null);
    const controller = new AbortController(); pending.current = controller;
    void load(controller);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !loaded) return;
    const preferences = parsePreferences({ locale, timezone });
    if (!preferences) { setMessage("invalid"); return; }
    setPhase("saving"); setMessage(null);
    const controller = new AbortController(); pending.current = controller;
    try {
      const result = await requestPreferences(preferences, controller.signal);
      if (controller.signal.aborted) return;
      setLocale(result.locale ?? ""); setTimezone(result.timezone ?? "");
      if (result.locale) setViewLocale(result.locale);
      setPhase("saved"); setMessage("saved");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof PreferencesError && error.kind === "signed-out") {
        setLoaded(false); setPhase("signed-out"); setMessage(null);
      } else {
        setPhase("ready"); setMessage(error instanceof PreferencesError && error.kind === "invalid" ? "invalid" : "saveError");
      }
    }
  }

  function useDeviceZone() {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const value = parsePreferences({ locale: "ja", timezone: zone });
    if (!value) { setMessage("deviceError"); return; }
    setTimezone(value.timezone); setMessage("changed");
  }

  const en = viewLocale === "en";
  // PC (1024px+, desktop pass Nov 29): the same left-menu frame as the other RESOLUTE PC pages; the content is the phone's, unchanged.
  // Phone design (owner, Nov 25 §19): the shared top bar, the heading, language as round buttons, the time zone and save;
  // adding to the home screen as three numbered steps.
  const content = <>
    <SectionHeading label="SETTINGS" title={c.title} description={c.intro} id="settings-heading" />
    <section className={d.card} aria-labelledby="settings-heading" aria-busy={busy}>
      {phase === "loading" || !identityReady ? <p role="status" className={styles.hint}>{c.loading}</p> : null}
      {phase === "signed-out" ? <div className={styles.notice}><p>{c.login}</p>
        <Link href="/research/account" prefetch={false}>{c.account}</Link><p>{c.afterLogin}</p></div> : null}
      <form onSubmit={save}>
        <fieldset disabled={!loaded || busy} className={styles.fields}>
          <legend className={styles.srOnly}>{c.title}</legend>
          <span id="resolute-locale" className={styles.label}>{c.language}</span>
          <div role="radiogroup" aria-labelledby="resolute-locale" className={styles.pills}>
            {([["ja", "日本語"], ["en", "English"]] as const).map(([value, name]) =>
              <button key={value} type="button" role="radio" aria-checked={locale === value} className={d.pill}
                onClick={() => { setLocale(value); setMessage("changed"); }}>{name}</button>)}
          </div>
          <label htmlFor="resolute-timezone" className={styles.label}>{c.zone}</label>
          <select id="resolute-timezone" name="timezone" required className={styles.zone} value={timezone}
            onChange={event => { setTimezone(event.target.value); setMessage("changed"); }}>
            {timezone && !ZONES.some(([zone]) => zone === timezone) ? <option value={timezone}>{timezone}</option> : null}
            {ZONES.map(([zone, ja, english]) => <option key={zone} value={zone}>{en ? `${english} (${zone})` : `${ja}（${zone}）`}</option>)}
          </select>
          <button type="button" className={d.secondary} onClick={useDeviceZone}>{c.device}</button>
          <button type="submit" className={d.primary}>{phase === "saving" ? c.saving : c.save}</button>
        </fieldset>
      </form>
      <p role="status" aria-live="polite" className={message ? styles.status : styles.srOnly}>{message ? c[message] : ""}</p>
      {phase === "error" ? <button type="button" className={d.secondary} onClick={reload}>{c.reload}</button> : null}
    </section>
    <section id="home-screen" className={`${d.card} ${styles.homeCard}`} aria-labelledby="home-screen-heading">
      <h2 id="home-screen-heading">{en ? "Add to Home Screen" : "ホーム画面に追加する方法"}</h2>
      <AddToHomeSteps en={en} steps={3} className={styles.steps} />
    </section>
  </>;
  if (desktop) return <ResolutePcFrame locale={viewLocale} setLocale={setViewLocale} current={pathname}>{content}</ResolutePcFrame>;
  return <main className={`${d.page} ${d.mobile}`} lang={viewLocale}><div className={d.wrap}>
    <ResoluteHeader locale={viewLocale} setLocale={setViewLocale} />
    <HomeLink en={viewLocale === "en"} />
    {content}
  </div></main>;
}

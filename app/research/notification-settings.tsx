"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { renewIdentityWhenReady, waitForIdentity } from "@/lib/research/member-recovery";
import { preferencesFailure, preferencesNextStep, PREFERENCES_RETRY_MS, type PreferencesFailure } from "@/lib/research/preferences-load";
import { useIdentityRefresh } from "./identity-provider";
import { healDue, settledDeviceState } from "@/lib/research/device-settle";
import type { Language } from "@/lib/research/data";
import styles from "./price-targets-panel.module.css";
import { useOwnerAccount, useOwnerMode } from "./member-display-provider";
import PushDiagnosticPanel from "./push-diagnostic-panel";
import { PUSH_SW_OPTIONS, PUSH_SW_URL, reinstallPushWorker, type ContainerLike, type ReinstallResult } from "@/lib/research/push-sw-facts";
import NotificationPageView, { type Preferences } from "./notification-page-view";
import { deviceViewCookie, type DeviceView } from "@/lib/research/notification-device-view";
import { enablePushDevice, PushEnableError, pushEnableReportLine, readyWithin, type PushEnableReport } from "@/lib/research/push-subscribe";
/** The pageshow that ends this page's own first load (not a back/forward-cache restore): the reads have just started, so it is not
 * a return (the same rule as firstLoadPageshow in lib/research/page-activity.ts; kept here so this file needs no new import). */
const firstLoadPageshow = (event?: Event) => event?.type === "pageshow" && (event as PageTransitionEvent).persisted === false;

const DEVICE_KEY = "tech-phase:notification-device-state";
const readDeviceState = () => { try { return localStorage.getItem(DEVICE_KEY) ?? ""; } catch { return ""; } };
/** The スマホ通知 page's last settled view on this device (speed, Dec 9): the settings the server last returned and what it let the member
 * receive, drawn at once beside the remembered on/off so the switches, counts and rows do not change after the page appears. Display
 * only: nothing here is sent back, the server's own answer replaces it, and the switches stay locked until that answer arrives. */
const VIEW_KEY = "tech-phase:notification-device-view:v1";
const readDeviceView = () => { try { return localStorage.getItem(VIEW_KEY) ?? ""; } catch { return ""; } };
/** The longest the page holds its settings back for the check before it shows what it has (each part then tells its own state). */
const SETTLE_WAIT_MS = 3_000;
const noStore = () => () => {};
type State = "checking" | "off" | "on" | "unknown" | "blocked" | "unsupported" | "unavailable" | "sign-in" | "pro-required";
/** scope "resolute" (owner, Nov 17): the same part on RESOLUTE's ③ and ④ screens, worded 「この端末で受け取る」 for the RESOLUTE notices. */
/** `onState` hears this device's settled state; `enableRef` gets a function that turns this device on, for a button elsewhere on the
 * page (RESOLUTE ③'s 「スマホ通知がオフです［オンにする］」 banner, owner Nov 25). Call it inside the tap, so the permission prompt can show. */
export default function NotificationSettings({ lang, initiallyOpen = false, page = false, scope = "research", onState, enableRef, initialAccess, initialDevice = null }: { lang: Language; initiallyOpen?: boolean; page?: boolean; scope?: "research" | "resolute";
  onState?: (state: State) => void; enableRef?: { current: (() => void) | null };
  /** The page's server-side answer (notifications/page.tsx), so a FREE member with RESOLUTE never sees the PRO rows while this checks. */ initialAccess?: { pro: boolean; resolute: boolean };
  /** This device's last settled view from the page's cookie (lib/research/notification-device-view.ts, speed Dec 10): the server's HTML draws it. */ initialDevice?: DeviceView | null }) {
  const resoluteScope = scope === "resolute";
  const ownerMode = useOwnerMode();
  const ownerAccount = useOwnerAccount();
  const refreshIdentity = useIdentityRefresh();
  // The latest renewal function: the one captured when a check starts never sees the identity SDK finish loading.
  const refreshRef = useRef(refreshIdentity);
  useEffect(() => { refreshRef.current = refreshIdentity; }, [refreshIdentity]);
  const [open, setOpen] = useState(initiallyOpen || page);
  const [state, setState] = useState<State>("checking");
  const [hasSubscription, setHasSubscription] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [testSent, setTestSent] = useState(false);
  const [received, setReceived] = useState(false);
  // What this member may receive, as the server decided: PRO (the Tech Phase notices) and/or RESOLUTE (its ③④ notices).
  const [access, setAccess] = useState<{ pro: boolean; resolute: boolean; priceAlerts?: boolean }>(initialAccess ?? { pro: true, resolute: false });
  const [retryAt, setRetryAt] = useState(0);
  const inspection = useRef(0);
  const operation = useRef(false);
  const pendingInspection = useRef(false);
  const [refresh, setRefresh] = useState(0);
  // Per-device choices live on the server. Nothing stored in this browser is ever sent back.
  // The last settled device state is remembered only to draw the card at once; the check below has the final say.
  // The server's HTML (and the hydrating render) use the page's cookie; the browser then reads its own copy, which says the same.
  const serverDevice = page ? initialDevice : null;
  const remembered = useSyncExternalStore(() => () => {}, () => readDeviceState() || serverDevice?.state || "", () => serverDevice?.state ?? "");
  const [starting, setStarting] = useState(false);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [prefsState, setPrefsState] = useState<"idle" | "loading" | "ready" | "error" | "unsupported">("idle");
  const [prefsMessage, setPrefsMessage] = useState("");
  const confirmed = useRef<Preferences | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saving = useRef(0);
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  // Nov 15: the iPhone app showed "could not load your settings" although the device was registered and a test notice arrived.
  // A read the browser cut off (app sent to the background, a request stopped by iOS) or one we cancelled ourselves is not a failure:
  // it waits quietly and the page's own check reads again when the app is shown. A server failure gets bounded quiet retries, a lapsed
  // sign-in is renewed once, and only then is the error shown. Each failure is logged as a short code with nothing personal in it.
  async function loadPreferences(subscription: PushSubscription, signal: AbortSignal, active: () => boolean, attempt = 0): Promise<void> {
    // Wait for any save in flight so an older read cannot replace a newer choice.
    if (saving.current) return;
    setPrefsState(current => current === "ready" ? current : "loading");
    const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    let failure: PreferencesFailure;
    try {
      const response = await fetch("/api/research/notifications", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "preferences", subscription: subscription.toJSON() }), signal });
      const result = await response.json().catch(() => null);
      if (!active() || saving.current) return;
      if (response.ok && result?.ok && result.preferences) { confirmed.current = result.preferences; setPrefs(result.preferences); setPrefsState("ready"); setPrefsMessage(""); return; }
      failure = preferencesFailure({ status: response.status, body: result, aborted: false, hidden: hidden(), online: navigator.onLine !== false });
    } catch (error) {
      failure = preferencesFailure({ error, aborted: signal.aborted, timedOut: (signal.reason as { name?: unknown } | undefined)?.name === "TimeoutError", hidden: hidden(), online: navigator.onLine !== false });
    }
    if (!active() || saving.current) return;
    const step = preferencesNextStep(failure, attempt, hidden());
    if (step === "show") console.warn(`[notifications] preferences load failed: ${failure}`);
    else console.info(`[notifications] preferences load ${step}: ${failure}`);
    if (step === "wait") return;
    if (step === "renew" || step === "retry") {
      try {
        if (step === "renew") await waitForIdentity(refreshIdentity(true), signal);
        else await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, PREFERENCES_RETRY_MS[Math.min(attempt, PREFERENCES_RETRY_MS.length - 1)]);
          signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
        });
      } catch { return; }
      if (!active()) return;
      return loadPreferences(subscription, signal, active, attempt + 1);
    }
    setPrefsState("error"); setPrefsMessage(t("設定を読み込めませんでした。再読み込みしてください。", "Could not load your settings. Reload to try again."));
  }
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let requestController: AbortController | undefined;
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    async function inspect() {
      if (operation.current) { pendingInspection.current = true; return; }
      pendingInspection.current = false;
      const current = ++inspection.current;
      requestController?.abort();
      requestController = new AbortController();
      const signal = AbortSignal.any([requestController.signal, AbortSignal.timeout(15_000)]);
      const active = () => !cancelled && current === inspection.current && !signal.aborted;
      clearTimeout(expiryTimer);
      setState("checking"); setKey(""); setTestSent(false); setReceived(false); setMessage("");
      try {
        let response = await fetch("/api/research/notifications", { cache: "no-store", signal });
        let config = await response.json();
        // Opening the app after a while: the sign-in cookie has lapsed and is renewed by the page a moment later. Renew it now and ask again
        // once, so a signed-in member is not shown "sign in" (and "off") only because the page asked first.
        // The renewal waits for the identity SDK to load; with no session there it is a plain "sign in" (PRO audit, Nov 29).
        if (config.reason === "sign-in" && await renewIdentityWhenReady(() => refreshRef.current, signal)) {
          response = await fetch("/api/research/notifications", { cache: "no-store", signal });
          config = await response.json();
        }
        if (!active()) return;
        // Resolve membership before device guidance so signed-out and Free users
        // are not asked to change permissions for a feature they cannot use yet.
        const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
        const registration = supported ? await waitForIdentity(navigator.serviceWorker.getRegistration("/research"), signal) : undefined;
        const subscription = registration ? await waitForIdentity(registration.pushManager.getSubscription(), signal) : undefined;
        if (!active()) return;
        setHasSubscription(Boolean(subscription));
        if (config.reason === "sign-in" || config.reason === "pro-required") { setState(config.reason); return; }
        if (!response.ok || !config.enabled || !config.publicKey) { setState("unavailable"); return; }
        setAccess({ pro: config.pro !== false, resolute: config.resolute === true, priceAlerts: config.priceAlerts === true });
        setPrefsState(current => config.preferencesVersion === 1 ? current === "unsupported" ? "idle" : current : "unsupported");
        if (!Number.isFinite(config.validUntil) || config.validUntil <= Date.now()) { setState("pro-required"); return; }
        // A capped browser timer is a recheck, not proof that paid access expired.
        expiryTimer = setTimeout(() => { void inspect(); }, Math.min(config.validUntil - Date.now(), 2_147_483_647));
        if (!supported) { setState("unsupported"); return; }
        if (Notification.permission === "denied") { setState("blocked"); return; }
        setKey(config.publicKey);
        if (subscription) {
          const ask = () => fetch("/api/research/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "status", subscription: subscription.toJSON() }), signal });
          let check = await ask();
          if (check.status === 401 && await renewIdentityWhenReady(() => refreshRef.current, signal)) check = await ask();
          const result = await check.json();
          if (active()) setState(check.status === 401 ? "sign-in" : check.status === 403 ? "pro-required" : check.ok && result.ok ? result.registered ? "on" : "off" : "unknown");
          if (active() && page && config.preferencesVersion === 1 && check.ok && result.ok && result.registered) await loadPreferences(subscription, signal, active);
        } else if (active()) setState("off");
      } catch { if (!cancelled && current === inspection.current) setState("unavailable"); }
    }
    // The first load's own pageshow is not a return: inspect() below has just started (it ran twice on every open before, Dec 9).
    const visible = (event?: Event) => { if (!firstLoadPageshow(event) && document.visibilityState === "visible") { clearTimeout(resumeTimer); resumeTimer = setTimeout(() => { void inspect(); }, 0); } };
    void inspect();
    window.addEventListener("focus", visible);
    window.addEventListener("pageshow", visible);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("tech-phase:membership-changed", inspect);
    return () => { cancelled = true; requestController?.abort(); clearTimeout(expiryTimer); clearTimeout(resumeTimer); window.removeEventListener("focus", visible); window.removeEventListener("pageshow", visible); window.removeEventListener("online", visible); document.removeEventListener("visibilitychange", visible); window.removeEventListener("tech-phase:membership-changed", inspect); };
  }, [open, refresh]);
  // The monitor's reason for refusing a request (a short code), in words; unknown codes keep the generic message.
  function refusalMessage(code: unknown): string | null {
    switch (code) {
      case "not-owned": return t("この端末は、ログイン中のアカウントに登録されていません。通知をオフにして、オンにし直してください。", "This device is not registered to the account you are signed in with. Turn notifications off, then on again.");
      case "expired-membership": return resoluteScope ? t("終値アラートの利用期間を確認できませんでした。ログインし直してから、もう一度お試しください。", "Your closing-price alert access could not be confirmed. Sign in again and retry.")
        : t("PRO会員の有効期限を確認できませんでした。ログインし直してから、もう一度お試しください。", "Your PRO access could not be confirmed. Sign in again and retry.");
      case "not-registered": return t("この端末はまだ登録されていません。通知をオンにしてください。", "This device is not registered yet. Turn notifications on.");
      case "disabled": return t("サーバー側で通知が止まっています。しばらくしてからお試しください。", "Notifications are paused on the server. Try again later.");
      default: return null;
    }
  }
  async function request(action: string, subscription: PushSubscription, extra: Record<string, unknown> = {}) {
    const response = await fetch("/api/research/notifications", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, subscription: subscription.toJSON(), allTargets: true, language: lang, ...extra }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) { setState(response.status === 401 ? "sign-in" : "pro-required"); throw new Error(resoluteScope ? t("ログインと終値アラートの利用期間を確認してください。", "Check your sign-in and your closing-price alert access.") : t("ログインとPRO会員の有効期限を確認してください。", "Check your sign-in and PRO membership.")); }
    const result = await response.json();
    // The refusal code goes with the error, so enablePushDevice can make a new subscription for a device another account registered (Dec 6).
    if (!response.ok || !result.ok) throw Object.assign(new Error(refusalMessage(result?.error) ?? t("接続できませんでした。もう一度お試しください。", "Unable to connect. Please try again.")),
      { refusal: typeof result?.error === "string" ? result.error : undefined });
    return result;
  }
  // updateViaCache "none": the browser always fetches research-sw.js from the network when it checks for a new version.
  async function activeWorker() {
    const registration = await navigator.serviceWorker.register(PUSH_SW_URL, PUSH_SW_OPTIONS);
    // Wait for installation without relying on an indefinitely pending ready promise.
    if (!registration.active) await new Promise<void>((resolve, reject) => {
      const worker = registration.installing || registration.waiting;
      if (!worker) { reject(new Error("Service worker unavailable")); return; }
      const timeout = setTimeout(() => { worker.removeEventListener("statechange", changed); reject(new Error("Service worker timeout")); }, 10_000);
      function changed() { if (worker?.state === "activated") { clearTimeout(timeout); worker.removeEventListener("statechange", changed); resolve(); } }
      worker.addEventListener("statechange", changed); changed();
    });
    return registration;
  }
  // A failed (or retried) enable is logged on the server as a stage and an error name only: never an endpoint, a key or a message.
  function reportEnable(report: PushEnableReport) {
    console.info(`[notifications] enable ${pushEnableReportLine(report)}`);
    try {
      void fetch("/api/research/notifications", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "client-error", report }) }).catch(() => {});
    } catch { /* the report is best effort */ }
  }
  // Shown only when the retry failed too.
  function enableFailure(error: PushEnableError): string {
    if (error.errorName === "NotAllowedError") return t("この端末で通知が許可されていません。設定アプリでTech Phaseの通知を許可してください。", "Notifications are not allowed on this device. Allow Tech Phase notifications in Settings.");
    if (error.stage === "worker") return t("通知の仕組み（サービスワーカー）を準備できませんでした。アプリを開き直してから、もう一度お試しください。", "The notification service worker could not start. Reopen the app and try again.");
    if (error.stage === "register") return t("サーバーに接続できませんでした。通信状態を確認して、もう一度お試しください。", "Could not reach the server. Check your connection and try again.");
    return t(`この端末を通知サービスに登録できませんでした。少し待ってから、もう一度お試しください。（${error.errorName}）`, `This device could not be registered with the push service (${error.errorName}). Wait a moment and try again.`);
  }
  async function run(action: "enable" | "disable" | "status" | "test") {
    if (operation.current) return;
    operation.current = true;
    inspection.current++; // An older inspection must not overwrite this device action.
    setBusy(true); setMessage("");
    try {
      if (action === "enable") {
        if (Notification.permission !== "granted") {
          const permission = await Notification.requestPermission();
          if (permission !== "granted") { setState(permission === "denied" ? "blocked" : "off"); return; }
        }
        // Nov 17: off then on failed on the first tap on the owner's iPhone (no register request ever left the phone). The subscription is
        // made by enablePushDevice, which waits for the ready worker and tries a transient failure once more without asking permission again.
        const { subscription, result } = await enablePushDevice({
          prepare: async attempt => attempt === 1 ? await activeWorker() : await readyWithin(navigator.serviceWorker.ready),
          key: keyBytes(), register: subscription => request("register", subscription), subscribed: () => setHasSubscription(true),
          wait: ms => new Promise<void>(resolve => { setTimeout(resolve, ms); }), report: reportEnable,
        });
        // Nov 17 (owner): "on" was set before the choices were read (up to 15 s) while the button still said 「設定中…」, so the tag read
        // オン next to the outlined off-style button for a moment. The state now changes together with busy: read first, then show "on"
        // (still "on" when the read fails, as before: the device is registered).
        const registered = result.registered === true;
        setReceived(false); setTestSent(false);
        if (page && registered) { try { await loadPreferences(subscription, AbortSignal.timeout(15_000), () => true); } catch { /* shown by loadPreferences */ } }
        setState(registered ? "on" : "unknown");
        return;
      }
      const registration = await activeWorker();
      const subscription = await registration.pushManager.getSubscription();
      if (action === "disable") {
        // A successful browser unsubscribe stops this device even if the server is unavailable.
        if (subscription) {
          if (!await subscription.unsubscribe()) throw new Error(t("停止できませんでした。", "Could not stop notifications."));
          try { await request("remove", subscription); } catch { /* Browser endpoint has already been revoked. */ }
        }
        wasOn.current = false; setHasSubscription(false); setState("off"); setTestSent(false); setReceived(false); confirmed.current = null; setPrefs(null); setPrefsState("idle"); return;
      }
      if (!subscription) { setState("off"); }
      else if (action === "status") {
        const result = await request("status", subscription); setState(result.registered ? "on" : "off");
      } else {
        if (Date.now() < retryAt) throw new Error(t("次のテストは1分後に送れます。", "Wait one minute before testing again."));
        setReceived(false); setTestSent(false); setRetryAt(Date.now() + 60_000);
        const result = await request("test", subscription);
        if (result.expired) { setState("off"); await subscription.unsubscribe(); }
        setTestSent(result.accepted === true);
        const failure = result.retryAfter ? t("次のテストは1分後に送れます。", "Wait one minute before testing again.")
          : result.expired ? t("端末の通知登録が期限切れです。通知をオンにし直してください。", "This device subscription expired. Turn notifications on again.")
          : result.providerStatus === 401 || result.providerStatus === 403 ? t("通知サービスの送信認証で失敗しました。管理者が設定を確認します。", "Push service authentication failed. The administrator needs to check the configuration.")
          : result.providerStatus === 429 ? t("通知サービスが送信を制限しています。時間をおいて再試行してください。", "The push service is limiting requests. Try again later.")
          : result.providerStatus === 0 ? t("通知送信処理でエラーが発生しました。管理者がログを確認します。", "The push sender encountered an error. The administrator needs to inspect the logs.")
          : t("通知サービスに受け付けられませんでした。1分後に再試行できます。", "The push service did not accept the message. You can retry in one minute.");
        setMessage(result.accepted ? t("送信を受け付けました。スマホに届いたら「届きました」を押してください。", "Send accepted. Select Received after it appears on your phone.") : failure);
      }
    } catch (error) { setMessage(error instanceof PushEnableError ? enableFailure(error) : error instanceof Error ? error.message : t("接続を確認してください。", "Check your connection.")); if (action === "enable") setState(current => current === "sign-in" || current === "pro-required" ? current : "unknown"); }
    finally { operation.current = false; setBusy(false); if (pendingInspection.current) setRefresh(value => value + 1); }
  }
  const keyBytes = () => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  // Owner button 「通知の仕組みを入れ直す」 (Nov 16): the owner's phone kept an old worker. Every push-worker registration is removed, the
  // worker is registered again and this device is subscribed and saved through the usual "register" action. The previous device's
  // choices are read first and saved on the new one, and the previous device is then removed, so notices keep arriving as chosen.
  async function reinstall(): Promise<ReinstallResult> {
    if (operation.current || !key || !("serviceWorker" in navigator)) throw new Error("unavailable");
    operation.current = true;
    inspection.current++;
    setBusy(true); setMessage("");
    try {
      return await reinstallPushWorker({
        container: navigator.serviceWorker as unknown as ContainerLike, origin: window.location.origin,
        resubscribe: async (installed, before) => {
          const registration = installed as unknown as ServiceWorkerRegistration;
          const previous = before as PushSubscription | null;
          const subscription = await registration.pushManager.getSubscription()
            ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes() });
          setHasSubscription(true);
          let choices: Preferences | null = null;
          if (previous && previous.endpoint !== subscription.endpoint) {
            try { choices = (await request("preferences", previous)).preferences ?? null; } catch { choices = null; }
          }
          const result = await request("register", subscription);
          let kept = false;
          if (result.registered && choices) { try { kept = (await request("save-preferences", subscription, { preferences: choices })).ok === true; } catch { kept = false; } }
          if (result.registered && previous && previous.endpoint !== subscription.endpoint) { try { await request("remove", previous); } catch { /* it expires on the next send */ } }
          wasOn.current = result.registered === true;
          setState(result.registered ? "on" : "unknown"); setTestSent(false); setReceived(false);
          if (page && result.registered) await loadPreferences(subscription, AbortSignal.timeout(15_000), () => true);
          return { registered: result.registered === true, keptPreferences: kept };
        },
      });
    } finally { operation.current = false; setBusy(false); if (pendingInspection.current) setRefresh(value => value + 1); }
  }
  // iPhone's home-screen app sometimes drops the device's push registration on its own; the quiet re-registration below then runs.
  // Until it has run, "off" is not this device's settled state: the card, onState (RESOLUTE's 「スマホ通知がオフです」 banner) and the
  // remembered state see "checking", so "off" never flashes before the device turns back on (owner, Dec 15).
  const wasOn = useRef<boolean | null>(null);
  if (wasOn.current === null) wasOn.current = typeof window !== "undefined" && readDeviceState() === "on";
  const healed = useRef(false);
  const [healing, setHealing] = useState(false);
  const healPending = healDue({ state, key, wasOn: wasOn.current, healed: healed.current, permission: typeof Notification === "undefined" ? undefined : Notification.permission });
  const view: State = settledDeviceState(state, healPending || healing);
  const label = { "sign-in": t("通知を利用するにはログインしてください", "Sign in to use notifications"), "pro-required": resoluteScope ? t("スマホ通知は、終値アラートを使える期間に利用できます", "Phone notifications are available while your closing-price alerts are active") : t("スマホ通知はPRO会員向けです", "Phone notifications are available with PRO"), checking: t("確認中…", "Checking…"), off: t("この端末：通知オフ", "This device: off"), on: t("この端末：通知オン", "This device: on"), unknown: t("この端末：登録状態を確認", "This device: verify registration"), blocked: t("この端末：通知が許可されていません", "This device: permission blocked"), unsupported: t("このブラウザでは通知を利用できません", "Notifications unavailable in this browser"), unavailable: t("通知サービスに接続できません", "Notification service unavailable") }[view];
  const usable = ["off", "on", "unknown"].includes(view);
  // Saves run one at a time. A failed save returns to the last value the server confirmed.
  function savePreferences(patch: Partial<Preferences>) {
    if (!prefs || prefsState !== "ready") return;
    setPrefs({ ...prefs, ...patch }); setPrefsMessage("");
    saving.current++;
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration("/research");
        const subscription = await registration?.pushManager.getSubscription();
        if (!subscription) throw new Error("subscription");
        const response = await fetch("/api/research/notifications", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save-preferences", subscription: subscription.toJSON(), preferences: patch }), signal: AbortSignal.timeout(15_000) });
        const result = await response.json();
        if (response.status === 401 || response.status === 403) setState(response.status === 401 ? "sign-in" : "pro-required");
        if (!response.ok || !result.ok || !result.preferences) throw new Error("save");
        confirmed.current = result.preferences;
        if (saving.current === 1) setPrefs(result.preferences);
      } catch {
        if (saving.current === 1 && confirmed.current) setPrefs(confirmed.current);
        setPrefsMessage(t("保存できませんでした。もう一度お試しください。", "Could not save. Please try again."));
      } finally { saving.current--; }
    });
  }
  // While the check runs the card keeps showing the remembered state (off on a first visit).
  const shownState: State = view === "checking" ? remembered === "on" ? "on" : "off" : view;
  useEffect(() => {
    if (view === "on" || view === "off") { try { localStorage.setItem(DEVICE_KEY, view); } catch { /* storage may be blocked */ } }
    // Off: the cookie says so (no settings to draw). On: written with the settings below, once they have come.
    if (page && view === "off") { try { document.cookie = deviceViewCookie({ state: "off", access }); } catch { /* cookies blocked */ } }
  }, [view, page, access]);
  // The page (speed, Dec 9: the screen visibly switched while opening): the server's HTML cannot know this device, so the settings are
  // drawn only in the browser, and only once they are final: at once from this device's last view (remembered on/off, settings and
  // rows), otherwise when the check has answered, or after SETTLE_WAIT_MS at the latest.
  const serverView = serverDevice?.state === "on" && serverDevice.prefs ? JSON.stringify({ prefs: serverDevice.prefs, access: serverDevice.access }) : "";
  const keptRaw = useSyncExternalStore(noStore, () => readDeviceView() || serverView, () => serverView);
  const kept = (() => { try { const value = keptRaw ? JSON.parse(keptRaw) as { prefs?: Preferences; access?: typeof access } : null; return value && typeof value === "object" ? value : null; } catch { return null; } })();
  const inBrowser = useSyncExternalStore(noStore, () => true, () => false);
  const [waited, setWaited] = useState(false);
  useEffect(() => { if (!page) return; const timer = setTimeout(() => setWaited(true), SETTLE_WAIT_MS); return () => clearTimeout(timer); }, [page]);
  useEffect(() => {
    if (!page || state !== "on" || prefsState !== "ready" || !prefs) return;
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ prefs, access })); } catch { /* storage may be blocked */ }
    try { document.cookie = deviceViewCookie({ state: "on", prefs, access }); } catch { /* cookies blocked: the next open waits for the script as before */ }
  }, [page, state, prefsState, prefs, access]);
  const checking = view === "checking" || (view === "on" && (prefsState === "idle" || prefsState === "loading") && !prefs);
  const keptPrefs = !prefs && checking && shownState === "on" && kept?.prefs ? kept.prefs : null;
  // While checking: this device's last view (on, from localStorage), else the page's cookie (on or off), so an off device's RESOLUTE row is
  // in the first paint instead of being inserted once the check answers (production check, Dec 10).
  const shownAccess = view === "checking" ? kept?.access ?? serverDevice?.access ?? access : access;
  const settledView = !checking || remembered === "off" || !!keptPrefs;
  // Without the page's cookie the server cannot know this device, so its HTML keeps the settings back until the browser has its own copy;
  // with the cookie (a settled view: off, or on with its settings) the first HTML is already the final view (speed, Dec 10).
  const pending = (!inBrowser && !serverDevice) || (!settledView && !waited);
  // iPhone's home-screen app sometimes drops the device's push registration on its own. If this device was on, the permission is still
  // granted and the check now says off, register it again quietly (once per visit) instead of leaving it off until a person notices.
  useEffect(() => {
    if (!healPending || busy) return;
    healed.current = true; setHealing(true);
    void run("enable").then(() => { setMessage(""); setHealing(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [healPending, busy]);
  // A press made before the check finished waits for it, then turns notifications on.
  useEffect(() => {
    if (!starting || state === "checking") return;
    const id = setTimeout(() => { setStarting(false); if (state === "off") void run("enable"); }, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starting, state]);
  const toggle = () => { if (view === "checking" && shownState === "off") { setStarting(true); return; } void run(shownState === "on" ? "disable" : "enable"); };
  useEffect(() => { if (view !== "checking") onState?.(view); }, [view, onState]);
  useEffect(() => {
    if (!enableRef) return;
    enableRef.current = () => { if (state === "checking") setStarting(true); else if (state === "off" || state === "unknown") void run("enable"); };
    return () => { enableRef.current = null; };
  });
  if (page) return <NotificationPageView owner={ownerMode} access={shownAccess} lang={lang} state={shownState} label={label} busy={busy} starting={starting} usable={usable || view === "checking"} hasSubscription={hasSubscription} message={message} testSent={testSent} received={received}
    pending={pending} prefs={prefs ?? keptPrefs} prefsState={prefsState} prefsMessage={prefsMessage} onPrefs={savePreferences}
    diagnostic={ownerAccount ? <PushDiagnosticPanel lang={lang} onReinstall={key ? reinstall : undefined} /> : null}
    onToggle={toggle} onDisable={() => void run("disable")} onTest={() => void run("test")} onRetry={() => setRefresh(value => value + 1)} onStatus={() => void run("status")} onReceived={() => { setReceived(true); setMessage(""); }} />;
  return <>
    <button type="button" className={styles.notificationToggle} aria-expanded={open} aria-controls={open ? "price-target-notifications" : undefined} onClick={() => setOpen(!open)}><svg className={styles.bellIcon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 22a2.3 2.3 0 0 0 2.3-2.3H9.7A2.3 2.3 0 0 0 12 22zm6.6-6.4V11a6.6 6.6 0 0 0-5.1-6.4V3.9a1.5 1.5 0 0 0-3 0v.7A6.6 6.6 0 0 0 5.4 11v4.6L3.6 17.4V19h16.8v-1.6z"/></svg>{t("スマホ通知設定", "Mobile notifications")}</button>
    {open && <div id="price-target-notifications" className={styles.notificationBody}>
      <strong className={styles.notificationTitle}>{resoluteScope ? t("RESOLUTEのスマホ通知", "RESOLUTE phone notifications") : t("目標株価・決算速報のスマホ通知", "Price target and earnings phone alerts")}</strong>
      <p role="status">{label}</p>
      {(view === "unavailable" || view === "checking") && <button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)}>{t("再確認", "Try again")}</button>}
      {/* audit-fixes-1208 B14: "Sign in" goes to the account page; "View plans" is its own link to /research/pro. */}
      {(view === "sign-in" || (view === "pro-required" && !resoluteScope && lang === "ja")) && <Link href="/research/account">{t("ログイン・会員情報", "Sign in")}</Link>}
      {(view === "sign-in" || (view === "pro-required" && !resoluteScope)) && lang !== "ja" && <Link href="/research/pro">View plans</Link>}
      {!usable && hasSubscription && <button type="button" disabled={busy} onClick={() => void run("disable")}>{t("この端末の通知をオフ", "Turn off on this device")}</button>}
      {view === "unsupported" && <p>{t("iPhoneではSafariの共有メニューからホーム画面に追加し、そのアイコンから開いてください。", "On iPhone, add this site to your Home Screen using Safari’s Share menu, then open that icon.")}</p>}
      {view === "blocked" && <p>{t("端末またはブラウザの設定で、Tech Phaseの通知を許可してください。", "Allow Tech Phase notifications in your device or browser settings.")}</p>}
      {usable && <>
        <div className={styles.notificationActions}>
          <button type="button" disabled={busy} onClick={() => void run(view === "on" ? "disable" : "enable")}>{view === "on" ? t("この端末の通知をオフ", "Turn off on this device") : resoluteScope ? t("この端末で受け取る", "Get them on this device") : t("通知をオンにする", "Turn on notifications")}</button>
          {view === "unknown" && <><button type="button" disabled={busy} onClick={() => void run("status")}>{t("登録状態を確認", "Check registration")}</button><button type="button" disabled={busy} onClick={() => void run("disable")}>{t("この端末の通知をオフ", "Turn off on this device")}</button></>}
          {view === "on" && <button type="button" disabled={busy} onClick={() => void run("test")}>{t("テスト通知を送る", "Send test notification")}</button>}
        </div>
        {view === "on" && <p><Link href="/research/notifications">{t("届く内容を選ぶ", "Choose what you receive")}</Link></p>}
        {view !== "on" && <p>{resoluteScope ? t("オンにすると、この端末にスマホ通知で届きます。", "Turn this on to get them as phone notifications on this device.") : t("通知をオンにすると、この設定で届きます。", "This applies once notifications are on.")}</p>}
      </>}
      {busy && <p role="status">{t("処理中…", "Working…")}</p>}
      {message && <p role="status">{message}</p>}
      {testSent && !received && <button type="button" onClick={() => { setReceived(true); setMessage(""); }}>{t("届きました", "Received")}</button>}
      {received && <p role="status">{t("この端末で受信を確認しました。", "Receipt confirmed on this device.")}</p>}
    </div>}
  </>;
}

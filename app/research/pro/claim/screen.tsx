"use client";
import { useEffect, useRef, useState } from "react";
import { SignIn, SignUp, useAuth, useUser } from "@clerk/nextjs";
import { PRO_CLAIM, claimError, claimStateOf, type ClaimState } from "./copy";
import { claimAppearance } from "./appearance";
import styles from "./styles.module.css";

const post = async (step: "link" | "claim" | "resend", body: object) => {
  const r = await fetch(`/api/research/pro/claim/${step}`, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    signal: AbortSignal.timeout(25_000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, body: await r.json().catch(() => null) };
};

/**
 * PRO bought without logging in (owner, Dec 12). The link's secret is in the #fragment: it is taken out of the address bar before any
 * sign-in form is shown and kept in an httpOnly cookie by the server (never in a URL or storage), so Clerk's sign-in or sign-up can
 * reload this page. Opening the link attaches nothing: 「このアカウントで受け取る」 does, for the signed-in account.
 */
export default function ProClaimScreen({ language, signingUp, bankPaid }: { language: "ja" | "en"; signingUp: boolean; bankPaid: boolean }) {
  const en = language === "en", c = PRO_CLAIM[language];
  const target = `/research/pro/claim${en ? "?lang=en" : ""}`, signUpTarget = `${target}${en ? "&" : "?"}signup=1`;
  const { isLoaded, isSignedIn } = useAuth(), { user } = useUser();
  const [state, setState] = useState<ClaimState>("loading");
  const [email, setEmail] = useState<string | null>(null);
  const [problem, setProblem] = useState<ReturnType<typeof claimError> | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let token: string | undefined;
    if (/^#[A-Za-z0-9_-]{43}$/.test(window.location.hash)) {
      token = window.location.hash.slice(1);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    post("link", token ? { token } : {}).then(({ body }) => { const v = claimStateOf(body); setState(v.state); setEmail(v.email); })
      .catch(() => setState("invalid"));
  }, []);
  async function claim() {
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      const { ok, body } = await post("claim", {});
      if (ok && (body?.state === "claimed" || body?.state === "already-claimed")) {
        setState("done");
        window.dispatchEvent(new Event("tech-phase:membership-changed"));
      } else setProblem(claimError(body?.error));
    } catch { setProblem("failed"); }
    finally { setBusy(false); }
  }
  const lead = state === "missing" ? (bankPaid ? c.bankPaid : c.missing) : state === "invalid" ? c.invalid : state === "expired" ? c.expired
    : state === "waiting" ? c.waiting : state === "claimed" ? c.claimed : null;
  return <main lang={language} style={{ minHeight: "100vh", background: "#0b0d12", padding: "16px 0 40px" }}>
    <div className={styles.wrap}>
      <section className={styles.card} data-pro-claim={state}>
        <p className={styles.word}><svg width="22" height="18" viewBox="0 0 26 22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 18 L2 6 L8.5 11 L13 3 L17.5 11 L24 6 L23 18 Z" /></svg>TECH PHASE PRO</p>
        <h1 className={styles.title}>{state === "done" ? c.done : c.title}</h1>
        {state === "loading" && <p className={styles.status} role="status">{c.loading}</p>}
        {lead && <p className={state === "missing" || state === "waiting" ? styles.line : styles.alert} role={state === "missing" || state === "waiting" ? undefined : "alert"}>{lead}</p>}
        {problem && <p className={styles.alert} role="alert">{c[problem]}</p>}
        {state === "done" && <><p className={styles.line}>{c.doneLine}</p><a className={styles.primary} href="/research">{c.start}</a></>}
        {state === "claimed" && <a className={styles.ghost} href="/research/account">{c.account}</a>}
        {state === "ready" && <>
          {/* Owner pack receive-1212: one centred line; the purchase address is not shown as its own box, it is in the sign-in field. */}
          <p className={`${styles.line} ${styles.intro}`}>{c.intro}</p>
          {isLoaded && (isSignedIn
            ? <><p className={styles.address}><span>{en ? "Signed in as" : "ログイン中のアカウント"}</span><b>{user?.primaryEmailAddress?.emailAddress ?? ""}</b></p>
              <button type="button" className={styles.primary} disabled={busy} onClick={() => void claim()}>{busy ? c.busy : c.confirm}</button></>
            : signingUp
              ? <div className={styles.clerk}><SignUp routing="hash" appearance={claimAppearance} forceRedirectUrl={target} signInUrl={target} initialValues={email ? { emailAddress: email } : undefined} /></div>
              : <><div className={styles.clerk}><SignIn routing="hash" appearance={claimAppearance} forceRedirectUrl={target} signUpForceRedirectUrl={target} signUpUrl={signUpTarget} initialValues={email ? { emailAddress: email } : undefined} /></div>
                <div className={styles.section}><h2>{c.noAccount}</h2><a className={styles.ghost} href={signUpTarget}>{c.signUp}</a></div></>)}
        </>}
        {(state === "missing" || state === "invalid" || state === "expired") && <Resend language={language} />}
      </section>
    </div>
  </main>;
}

/** A new link to the purchase address (lost or expired link). The answer is the same whether or not that address bought anything. */
function Resend({ language }: { language: "ja" | "en" }) {
  const c = PRO_CLAIM[language];
  const [value, setValue] = useState(""), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  async function send() {
    if (busy || !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(value.trim())) return;
    setBusy(true); setFailed(false);
    try { const { ok } = await post("resend", { email: value.trim() }); if (ok) setSent(true); else setFailed(true); }
    catch { setFailed(true); } finally { setBusy(false); }
  }
  return <div className={styles.section} data-claim-resend="">
    <h2>{c.resendTitle}</h2>
    {sent ? <p className={styles.line} role="status">{c.resent}</p> : <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <label className={styles.label}>{c.resendLabel}<input className={styles.field} type="email" inputMode="email" autoComplete="email" required maxLength={254}
        value={value} onChange={event => setValue(event.target.value)} /></label>
      <button type="submit" className={styles.ghost} disabled={busy}>{c.resend}</button>
      {failed && <p className={styles.alert} role="alert">{c.failed}</p>}
    </form>}
  </div>;
}

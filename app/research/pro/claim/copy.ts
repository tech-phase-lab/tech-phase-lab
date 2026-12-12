// PRO bought without logging in: the claim page (owner, Dec 12). Japanese is the owner's wording; English follows RESOLUTE's receive page.
export const PRO_CLAIM = {
  ja: {
    title: "Tech Phase PROを受け取る", loading: "リンクを確認しています…",
    intro: "ログインまたはアカウントを作成すると、そのアカウントにPROが付きます。",
    address: "お申し込みのメールアドレス", signIn: "ログインして受け取る", signUp: "アカウントを作って受け取る", noAccount: "アカウントをお持ちでない方",
    confirm: "このアカウントで受け取る", busy: "受け取りを確認しています…",
    done: "このアカウントにPROを付けました", doneLine: "サイトのすべてのPRO機能を使えます。", start: "PROをはじめる",
    missing: "お申し込み後にお送りしたメールのリンクから開いてください。", bankPaid: "お振り込みを確認しました。受け取り用のリンクをメールでお送りしています。",
    invalid: "リンクを確認できませんでした。メールからもう一度開くか、新しいリンクを受け取ってください。",
    expired: "リンクの期限が切れています。新しいリンクを受け取ってください。再購入はしないでください。",
    waiting: "お支払いの確認がまだ済んでいません。確認が済むと、このリンクで受け取れます。",
    claimed: "このリンクはすでに使われています。受け取ったアカウントでログインしてください。",
    subscribed: "このアカウントにはすでにPROの契約があります。再購入はせず、support@techphase.app までお問い合わせください。",
    failed: "受け取りを確認できませんでした。時間をおいて、もう一度お試しください。",
    resendTitle: "新しいリンクを受け取る", resendLabel: "お申し込みのメールアドレス", resend: "リンクを送る",
    resent: "お申し込みが確認できたメールアドレスなら、新しいリンクを送りました。届くまで数分かかることがあります。", account: "アカウント画面へ",
  },
  en: {
    title: "Activate Tech Phase PRO", loading: "Checking your link…",
    intro: "Sign in or create an account and PRO is added to that account.",
    address: "Email used for the purchase", signIn: "Sign in to activate", signUp: "Create an account to activate", noAccount: "Don’t have an account?",
    confirm: "Activate on this account", busy: "Activating…",
    done: "PRO is now on this account", doneLine: "Every PRO feature is ready.", start: "Start PRO",
    missing: "Open this page from the link in the email we sent after your purchase.", bankPaid: "We received your bank transfer. Your activation link is on its way by email.",
    invalid: "We couldn’t open this link. Open it again from the email, or get a new link.",
    expired: "This link has expired. Get a new link below. Please do not purchase again.",
    waiting: "Your payment has not been confirmed yet. Once it is, this link activates PRO.",
    claimed: "This link has already been used. Sign in with the account that received PRO.",
    subscribed: "This account already has a PRO plan. Please do not purchase again; contact support@techphase.app.",
    failed: "We couldn’t activate PRO. Please try again shortly.",
    resendTitle: "Get a new link", resendLabel: "Email used for the purchase", resend: "Send link",
    resent: "If a purchase was made with this address, a new link is on its way. It can take a few minutes.", account: "Go to your account",
  },
} as const;
export type ClaimState = "loading" | "missing" | "invalid" | "expired" | "waiting" | "claimed" | "ready" | "done";
/** The billing service's preview answer → the page state. Anything unexpected reads as an unusable link. */
export function claimStateOf(answer: unknown): { state: ClaimState; email: string | null } {
  const a = answer as { state?: unknown; email?: unknown } | null;
  const state = a && ["missing", "invalid", "expired", "waiting", "claimed", "ready"].includes(a.state as string) ? a.state as ClaimState : "invalid";
  return { state, email: state === "ready" && typeof a?.email === "string" ? a.email : null };
}
/** The claim answer's error → the message key. */
export function claimError(code: unknown): "expired" | "subscribed" | "waiting" | "invalid" | "failed" {
  return code === "claim-expired" ? "expired" : code === "already-subscribed" ? "subscribed" : code === "claim-not-paid" ? "waiting"
    : code === "invalid-claim-link" ? "invalid" : "failed";
}

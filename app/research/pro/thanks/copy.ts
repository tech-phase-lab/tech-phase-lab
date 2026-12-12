// PRO sign-up complete page copy (owner pack pro-thanks-1205). Japanese word for word; English as the pack lists it, and where the
// pack names no English, the same wording as RESOLUTE's complete page (resolute-thanks-1203).
export const PRO_THANKS = {
  ja: {
    checking: { title: "お支払いを確認しています", lines: ["数秒で終わります", "このままお待ちください"] },
    paid: { title: "ようこそ、PROへ", lines: ["今日からすべての機能を使えます", "確認メールを送りました"], button: "PROをはじめる" },
    // Bought without logging in (owner, Dec 12): PRO is added once the buyer opens the mailed link and signs in.
    guestPaid: { title: "お申し込みありがとうございます", lines: ["PROを受け取るためのリンクを", "メールでお送りしました"], button: "受け取り方を見る" },
    slow: { title: "確認に時間がかかっています", lines: ["確認が済んだらメールでお知らせします", "このページを閉じても申し込みは取り消されません"], button: "もう一度確認する" },
    failed: { title: "お支払いは行われていません", paypal: "PayPalでのお手続きを中断しました", card: "このカードは使えませんでした。PayPalでもお支払いできます。", button: "PROのページに戻る" },
    box: { plan: "プラン", paid: "お支払い", next: "次回のお支払い", method: "方法", card: "カード", paypal: "PayPal", month: "PRO 月額", year: "PRO 年額" },
  },
  en: {
    checking: { title: "Checking your payment", lines: ["This usually takes a few seconds.", "Please wait here."] },
    paid: { title: "Welcome to PRO", lines: ["You now have every PRO feature.", "We sent a confirmation email."], button: "Start PRO" },
    guestPaid: { title: "Thank you for joining PRO", lines: ["We emailed you a link", "to add PRO to your account."], button: "How to activate" },
    slow: { title: "This is taking a little longer", lines: ["We'll email you once your payment is confirmed.", "Closing this page will not cancel your subscription."], button: "Check again" },
    failed: { title: "No payment was made", paypal: "You left PayPal before finishing.", card: "This card could not be used. You can also pay with PayPal.", button: "Back to PRO" },
    box: { plan: "Plan", paid: "Paid", next: "Next payment", method: "Method", card: "Card", paypal: "PayPal", month: "Monthly PRO", year: "Yearly PRO" },
  },
} as const;

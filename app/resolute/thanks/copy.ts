// RESOLUTE purchase-complete page copy (owner pack resolute-thanks-1203, sections 3–5). Word for word.
export const THANKS = {
  ja: {
    checking: { title: "お支払いを確認しています", lines: ["数秒で終わります", "このままお待ちください"] },
    paid: { title: "ご購入ありがとうございます", line1: "今日からRESOLUTEを使えます", mailTo: (email: string) => `確認メールを ${email} に送りました`, mail: "確認メールを送りました", button: "RESOLUTEをはじめる" },
    slow: { title: "確認に時間がかかっています", lines: ["確認が済んだらメールでお知らせします", "このページを閉じても購入は取り消されません"], button: "もう一度確認する" },
    failed: { title: "お支払いは行われていません", paypal: "PayPalでのお手続きを中断しました", card: "このカードは使えませんでした。PayPalでもお支払いできます。", button: "購入画面に戻る" },
    box: { product: "商品", paid: "お支払い", method: "方法", card: "カード", paypal: "PayPal", taxIncl: "（税込）" },
    // Alerts start off (audit resolute-promise-1213 #4): the member chooses the stocks and turns them on.
    alerts: { title: "アラートが未設定です", line: "銘柄と基準価格を決めて、受け取りをオンにしてください。", button: "アラートを設定する" },
  },
  en: {
    checking: { title: "Checking your payment", lines: ["This usually takes a few seconds.", "Please wait here."] },
    paid: { title: "Thank you for your purchase", line1: "RESOLUTE is ready to use.", mailTo: (email: string) => `We sent a confirmation email to ${email}.`, mail: "We sent a confirmation email.", button: "Start RESOLUTE" },
    slow: { title: "This is taking a little longer", lines: ["We'll email you once your payment is confirmed.", "Closing this page will not cancel your purchase."], button: "Check again" },
    failed: { title: "No payment was made", paypal: "You left PayPal before finishing.", card: "This card could not be used. You can also pay with PayPal.", button: "Back to checkout" },
    box: { product: "Product", paid: "Amount", method: "Method", card: "Card", paypal: "PayPal", taxIncl: " (tax incl.)" },
    alerts: { title: "No alerts set yet", line: "Choose your stocks and reference prices, then turn alerts on.", button: "Set up alerts" },
  },
} as const;

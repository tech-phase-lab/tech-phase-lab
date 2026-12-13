# RESOLUTE 通知機能の更新：リリース前の確認（オーナー指示 2026-12-13）

いまの約束（FAQ・利用規約第21条・特商法・購入のお支払い方法シート・購入完了メール）：

- **カードで購入**：通知機能は1年ごとに**自動で更新**する。更新日は期限の日で、ROBOT PAYMENT の自動課金（年1回）で、購入時に登録したカードから更新料を課金する。更新料は 5,980円、更新の時点で Tech Phase PRO 会員なら 3,980円（円建て。英語ページのカード購入も同じ）。更新日の前日までに、アカウント画面または ROBOT PAYMENT の停止フォームで止められる。期限の30日前までにメールで知らせる。ログインなしのカード購入も同じ。
- **PayPal・銀行振込で購入**：**自動更新なし**。期限の30日前までにメールで知らせ、続けたい人だけが手続きして更新する。

## 本番の切り替え

| 変数 | サービス | 値 | 意味 |
|---|---|---|---|
| `RESOLUTE_CARD_AUTO_RENEWAL_ENABLED` | resolute-api | `true` | カードの初回購入に自動課金を付ける |
| `RESOLUTE_PAYPAL_LIVE_ENABLED` と決済サービスと同じ接続の変数（DB、Resend、Clerk） | resolute-auto-renewal | resolute-api と同じ | 更新のお知らせメールは、課金の切り替えに関係なく毎時送る（12/13 監査 #2）。この変数がないと、ジョブは `{"enabled":false}` で何もしない |
| `RESOLUTE_AUTO_RENEWAL_ENABLED` | resolute-api、resolute-auto-renewal | **`false` のまま** | PayPal の自動更新（Vault）。PayPal の承認がないのでオンにしない |
| `ROBOT_PAYMENT_STORE_ID` | resolute-auto-renewal | resolute-api と同じ店舗ID | 更新メールに ROBOT PAYMENT の停止フォームを載せるため |

- `RESOLUTE_CARD_AUTO_RENEWAL_ENABLED=true` の間、マイグレーション 041（`db/resolute/041_card_renewal.sql`）が未適用だと、RESOLUTE のカード購入は「購入の受付を停止しています」で止まる（自動更新なしでカードを売らないため）。041 を先に適用する。
- `RESOLUTE_CARD_AUTO_RENEWAL_ENABLED` をオフにすると、カード購入は1回払いに戻り、上の約束と食い違う。オフにするのは、文言を戻すときだけ。
- ROBOT PAYMENT の管理画面：自動課金結果通知URL が `https://techphase.app/api/billing/robot-payment/kickback/auto/<ROBOT_PAYMENT_KICKBACK_TOKEN>` であること（PRO と同じURL。RESOLUTE は注文番号の先頭 R で振り分ける）。

## 忘れないための仕組み
- `tests/resolute-no-auto-renewal-1213.test.mjs` が、この状態（カードは自動更新オン、PayPal はオフ）と文言を固定している。カードの初回購入のフォームから自動課金の項目が消えたとき、PayPal の自動更新の切り替えが `RESOLUTE_AUTO_RENEWAL_ENABLED` 以外になったとき、文言が変わったときに失敗する。失敗したら、まず FAQ・第21条・特商法・シート・メールを直してからテストを直す。
- 自動更新の扱いを変える日のリリースチェックリストに、この文書へのリンクを入れる。

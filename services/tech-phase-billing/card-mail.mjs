// Receipts and notices for card contracts (card-renewal.mjs step 4). The address is read from Clerk on the server at
// send time and never stored; the ledger keeps only the notice key and its state. Texts are bilingual (Japanese first)
// and are DRAFTS for the owner's / lawyer's approval (docs/PRO-CARD-COPY-PROPOSAL-2026-11-29.md); nothing is sent while
// TECH_PHASE_CARD_RENEWALS_ENABLED is off.
const JST = 9 * 3600000;
export const BILLING_URL = 'https://techphase.app/research/account/billing';
const email = s => typeof s === 'string' && s.length <= 320 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(s);
/** Verified primary address from a Clerk Backend API user object. */
export function primaryEmail(user) {
  const e = user?.email_addresses?.find(x => x.id === user.primary_email_address_id && x.verification?.status === 'verified');
  return email(e?.email_address) ? e.email_address : null;
}
const day = iso => { const d = new Date(Date.parse(iso) + JST); return { ja: `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`, en: new Date(iso).toISOString().slice(0, 10) }; };
export const price = (currency, minor) => currency === 'JPY' ? { ja: `${minor.toLocaleString('en-US')}円(税込)`, en: `¥${minor.toLocaleString('en-US')} (tax incl.)` }
  : { ja: `${(minor / 100).toFixed(2)}ドル`, en: `$${(minor / 100).toFixed(2)}` };
const BRAND = { VISA: 'Visa', MASTERCARD: 'Mastercard', AMEX: 'American Express', JCB: 'JCB', DISCOVER: 'Discover', DINERS: 'Diners Club' };
const cardName = (brand, last4) => last4 ? `${BRAND[brand] ?? brand ?? ''} ••••${last4}`.trim() : null;
/** The mail for one notice. `receipt` needs the receipt row (card-store receipt()); `upcoming` the contract price. */
export function cardMessage(kind, { receipt = null, periodEnd = null, currency = null, minor = null, brand = null, last4 = null } = {}) {
  const both = (ja, en) => `${ja}\n\n----\n\n${en}`;
  if (kind === 'receipt') {
    if (!receipt) throw Error('Receipt required');
    const p = price(receipt.currency, receipt.minor), paid = day(receipt.paid_at), from = day(receipt.period_start), to = day(receipt.period_end);
    const plan = receipt.minor === 29800 || receipt.minor === 20000 ? { ja: '年額', en: 'yearly' } : { ja: '月額', en: 'monthly' };
    const card = cardName(receipt.brand, receipt.last4);
    return { subject: 'Tech Phase PRO 領収書 / Receipt',
      text: both(`Tech Phase PRO(${plan.ja})のお支払いを受け付けました。\n\n金額: ${p.ja}\nお支払い日: ${paid.ja}\nご利用期間: ${from.ja}〜${to.ja}\n${card ? `お支払い方法: ${card}\n` : ''}受付番号: ${receipt.id}\n\nお支払いの履歴と自動更新の停止は、こちらから:\n${BILLING_URL}`,
        `We received your Tech Phase PRO (${plan.en}) payment.\n\nAmount: ${p.en}\nDate: ${paid.en}\nPeriod: ${from.en} to ${to.en}\n${card ? `Paid with: ${card}\n` : ''}Reference: ${receipt.id}\n\nPayment history and auto-renew settings:\n${BILLING_URL}?lang=en`) };
  }
  if (kind === 'upcoming') {
    const d = day(periodEnd), p = price(currency, minor), card = cardName(brand, last4);
    return { subject: 'Tech Phase PRO 更新のお知らせ / Renewal notice',
      text: both(`${d.ja}に、Tech Phase PROを1年分自動で更新します。\n更新の料金は${p.ja}で、ご登録のカード${card ? `(${card})` : ''}にてお支払いいただきます。\n停止をご希望の方は、更新日の前日までにアカウント画面からお手続きください。\n\n${BILLING_URL}`,
        `Your Tech Phase PRO renews automatically for another year on ${d.en}.\nThe renewal fee of ${p.en} will be charged to your saved card${card ? ` (${card})` : ''}.\nTo stop the renewal, please do so from your account page before that date.\n\n${BILLING_URL}?lang=en`) };
  }
  if (kind === 'failed') return { subject: 'Tech Phase PRO を更新できませんでした / Renewal failed',
    text: both(`ご登録のカードでお支払いができなかったため、Tech Phase PROの自動更新を止めました。料金は請求していません。\n続けてご利用の方は、アカウント画面から改めてお申し込みください。\n\n${BILLING_URL}`,
      `We couldn't charge your saved card, so automatic renewal of Tech Phase PRO has stopped and nothing was charged.\nTo keep using PRO, please subscribe again from your account page.\n\n${BILLING_URL}?lang=en`) };
  if (kind === 'card_expired') return { subject: 'Tech Phase PRO: カードの有効期限 / Card expired',
    text: both(`ご登録のカードの有効期限が切れているため、Tech Phase PROの自動更新を止めました。料金は請求していません。\n続けてご利用の方は、アカウント画面から改めてお申し込みください。\n\n${BILLING_URL}`,
      `Your saved card has expired, so automatic renewal of Tech Phase PRO has stopped and nothing was charged.\nTo keep using PRO, please subscribe again from your account page.\n\n${BILLING_URL}?lang=en`) };
  if (kind === 'not_saved') return { subject: 'Tech Phase PRO: 自動更新について / About auto-renew',
    text: both(`お支払いは完了し、PROをご利用いただけます。ただ、カード会社の都合でカードを保存できなかったため、この期間が終わっても自動では更新されません。\n続けてご利用の方は、期間の終わりにアカウント画面から改めてお申し込みください。\n\n${BILLING_URL}`,
      `Your payment is complete and PRO is active. Your card could not be saved, so PRO will not renew automatically when this period ends.\nTo keep using PRO, please subscribe again from your account page then.\n\n${BILLING_URL}?lang=en`) };
  throw Error('Unknown card notice');
}

/** Clerk Backend API user lookup (no SDK dependency in this service). Production Clerk key on the production service. */
export function clerkUsers(secretKey, request = fetch) {
  if (!/^sk_(live|test)_[A-Za-z0-9]{10,200}$/.test(secretKey ?? '')) throw Error('Card mail unavailable');
  return async userId => {
    if (!/^user_[A-Za-z0-9]{1,120}$/.test(userId ?? '')) return null;
    const response = await request(`https://api.clerk.com/v1/users/${userId}`, { method: 'GET', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${secretKey}` } });
    if (response.status === 404) { await response.body?.cancel(); return null; }
    if (!response.ok) { await response.body?.cancel(); throw Error('Card mail unavailable'); }
    return response.json();
  };
}
/** Resend, the same fixed API as RESOLUTE's receipts; the notice key is the idempotency key. */
export function resendMail({ apiKey, from }, request = fetch) {
  if (!/^re_[A-Za-z0-9_-]{10,200}$/.test(apiKey ?? '') || !email(from)) throw Error('Card mail unavailable');
  return async (key, to, mail) => {
    if (!/^[a-f0-9]{32}$/.test(key) || !email(to)) throw Error('Invalid card notice');
    const response = await request('https://api.resend.com/emails', { method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `tech-phase-card-${key}` },
      body: JSON.stringify({ from, to: [to], subject: mail.subject, text: mail.text, tags: [{ name: 'tech_phase_card', value: key }] }) });
    await response.body?.cancel();
    if (!response.ok) throw Error('Card mail unavailable');
  };
}
/** notify(n) for card-renewal.mjs: 'mail' when sent, 'skipped' when the member has no verified address or no longer
 * exists, throws (-> 'failed', retried) when Clerk or Resend cannot answer. */
export function cardNotifier({ cards, getUser, send }) {
  return async n => {
    const sub = await cards.subscription(n.subscription_id);
    const user = sub ? await getUser(sub.user_id) : null, to = primaryEmail(user);
    if (!to) return 'skipped';
    let message;
    if (n.kind === 'receipt') message = cardMessage('receipt', { receipt: await cards.receipt(n.order_id) });
    else { const c = await cards.contract(n.subscription_id); message = cardMessage(n.kind, { periodEnd: n.period_end, currency: sub.currency, minor: sub.minor, brand: c?.brand, last4: c?.last4 }); }
    await send(n.key, to, message);
    return 'mail';
  };
}

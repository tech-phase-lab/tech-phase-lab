// ROBOT PAYMENT (サブスクペイ) card payments, link method (リンク方式). JPY only.
// Provider-specific, pure code: no I/O, no database, no secrets. The billing service (PRO) and the RESOLUTE payment
// service use it; a byte-identical copy lives in services/resolute-api/payments/robot-payment.mjs (that image only copies
// its own folder) and tests/robot-payment.test.mjs keeps the two equal.
//
// Spec (read 2026-12-03): https://jpayment.zendesk.com/hc/ja/articles/56591569323929 (link method, automatic billing),
// 57791884894361 (link method, one-time), 201514807 (kickback source IPs), 201513497 (automatic-billing kickbacks),
// 201513647 (card change URL), 360000007922 (stop URL), https://docs.subsc-pay.jp/api/ (HTTP API).
// - The member is sent to ROBOT PAYMENT's own form (FORM_URL) by a browser form POST from our page. Card numbers never
//   touch our servers, and the form does 3-D Secure itself.
// - Results arrive as HTTP GET "kickbacks": the first payment to 決済結果通知URL, later automatic charges, retries, failures
//   and stops to 自動課金結果通知URL. A kickback counts as delivered when the first line of our answer is HTML.
// - Kickbacks carry no signature. We accept one only on the secret URL path, from ROBOT PAYMENT's published source IPs,
//   for an order code we issued, with the amount we priced. id/ps (ROBOT PAYMENT's issued ID and password) and phone are
//   dropped on parse and never stored. The e-mail (em) is kept only for a paid RESOLUTE card payment (R line): a buyer without an
//   account types it on ROBOT PAYMENT's form and it is the only address we get (owner pack resolute-paysheet-1209 §3). It is checked strictly, never logged, and dropped for PRO and every other notice.

export const FORM_URL = 'https://credit.j-payment.co.jp/link/creditcard';
/** バンクチェック (bank transfer), HTML link method: RESOLUTE and Tech Phase PRO yearly, yen only (resolute-bank-1209; PRO Dec 11). */
export const BANK_FORM_URL = 'https://credit.j-payment.co.jp/link/bankcheck';
/** Days the buyer has to pay a bank order (支払期限 exp = the order's JST date + this). Sent with every bank order. */
export const BANK_PAYMENT_DAYS = 7;
export const CARD_CHANGE_URL = 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/update';
export const STOP_URL = 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop';
/** ROBOT PAYMENT's published kickback source addresses (help article 201514807, 本番環境). */
export const KICKBACK_SOURCE_IPS = Object.freeze(['54.95.223.30', '54.168.57.171']);
/** The one line shown when a card does not go through (owner pack 2026-12-03). PayPal stays selectable. */
export const CARD_FAILED_JA = 'このカードは使えませんでした。PayPalでもお支払いできます。';
export const CARD_FAILED_EN = 'This card could not be used. You can also pay with PayPal.';
/** 特定商取引法に基づく表記, 支払方法 (ROBOT PAYMENT's requirement, owner pack §6). */
export const TOKUSHOHO_SENTENCE = 'クレジットカード決済は株式会社ROBOT PAYMENTのサービスを利用しています。';

/** Server prices (yen, tax included). The browser never sends an amount. */
export const PRO_CARD_OFFERS = Object.freeze({
  month: Object.freeze({ period: 'month', minor: 2980, actp: '4', months: 1 }),
  year: Object.freeze({ period: 'year', minor: 29800, actp: '8', months: 12 }),
});

const flag = value => value === 'true';
/** Default OFF. Everything card-related is inert unless ROBOT_PAYMENT_ENABLED is exactly "true" and a store ID is set. */
export function robotPaymentConfig(env = {}) {
  const enabled = flag(env.ROBOT_PAYMENT_ENABLED);
  const storeId = typeof env.ROBOT_PAYMENT_STORE_ID === 'string' && /^\d{6}$/.test(env.ROBOT_PAYMENT_STORE_ID) ? env.ROBOT_PAYMENT_STORE_ID : null;
  return Object.freeze({
    enabled: enabled && Boolean(storeId),
    storeId,
    // link: ROBOT PAYMENT's hosted form (12/16 launch). token: card entry inside Tech Phase (after launch; needs a static
    // outbound IP registered as 決済データ送信元IP). Both share the ledger, kickback handler and entitlement updates.
    mode: env.ROBOT_PAYMENT_MODE === 'token' ? 'token' : 'link',
    // Demo testing only: ask ROBOT PAYMENT to run the first automatic charge tomorrow (課金開始日 ac4) instead of a month later,
    // so the second charge can be watched in test mode. Never set this in production.
    testNextDay: env.ROBOT_PAYMENT_TEST_FIRST_AUTO_CHARGE === 'next-day',
    // 決済情報検索 REST API key (管理画面で発行; secret, never logged). Without it, card results come from the kickback only.
    apiKey: typeof env.ROBOT_PAYMENT_API_KEY === 'string' && /^[0-9A-Za-z_-]{8,128}$/.test(env.ROBOT_PAYMENT_API_KEY) ? env.ROBOT_PAYMENT_API_KEY : null,
    // PRO only (owner pack pro-thanks-1205): ask ROBOT PAYMENT for the result when the member comes back, instead of waiting for the
    // kickback. Off until the API key is issued after ROBOT PAYMENT's review; then ROBOT_PAYMENT_RESULT_INQUIRY=on turns it on.
    inquiry: env.ROBOT_PAYMENT_RESULT_INQUIRY === 'on',
    // "everyone" opens card checkout to all members; anything else keeps it to ROBOT_PAYMENT_TESTER_IDS (demo testing on
    // production before launch). Owner accounts are added by the web layer, which knows them.
    audience: env.ROBOT_PAYMENT_AUDIENCE === 'everyone' ? 'everyone' : 'testers',
    testers: Object.freeze((env.ROBOT_PAYMENT_TESTER_IDS ?? '').split(',').map(s => s.trim()).filter(id => /^user_[A-Za-z0-9]{1,120}$/.test(id))),
    // Only ROBOT PAYMENT's two published addresses (confirmed by ROBOT PAYMENT support for test mode too, 2026-12-03). No override.
    kickbackIps: KICKBACK_SOURCE_IPS,
    // バンクチェック: off unless ROBOT_PAYMENT_BANK_ENABLED is exactly "true" as well. Same audience as card.
    bank: enabled && Boolean(storeId) && flag(env.ROBOT_PAYMENT_BANK_ENABLED),
    // Tech Phase PRO yearly by bank transfer (owner, Dec 11) follows the same bank flag; ROBOT_PAYMENT_PRO_BANK_ENABLED=false closes
    // the PRO bank option alone (a kill switch; RESOLUTE's bank transfer is unaffected).
    proBank: enabled && Boolean(storeId) && flag(env.ROBOT_PAYMENT_BANK_ENABLED) && env.ROBOT_PAYMENT_PRO_BANK_ENABLED !== 'false',
  });
}
export function cardVisible(config, userId, extraAllowed = false) {
  if (!config?.enabled || typeof userId !== 'string') return false;
  return config.audience === 'everyone' || extraAllowed || config.testers.includes(userId);
}
/** Bank transfer is offered to exactly the members who see card checkout, and only while the bank flag is on too. */
export function bankVisible(config, userId, extraAllowed = false) {
  return Boolean(config?.bank) && cardVisible(config, userId, extraAllowed);
}
/** PRO yearly by bank transfer: the same members and flag as bankVisible, unless ROBOT_PAYMENT_PRO_BANK_ENABLED=false. */
export function proBankVisible(config, userId, extraAllowed = false) {
  return Boolean(config?.proBank) && bankVisible(config, userId, extraAllowed);
}

// Order code (店舗オーダー番号 cod): one letter for the product line and our row id without hyphens (33 ASCII
// characters, under the 50-byte limit). P = Tech Phase PRO subscription, R = RESOLUTE one-time order.
const UUID = /^([0-9a-f]{8})-([0-9a-f]{4})-(4[0-9a-f]{3})-([89ab][0-9a-f]{3})-([0-9a-f]{12})$/i;
export function orderCode(line, id) {
  const m = typeof id === 'string' && id.match(UUID);
  if (!['P', 'R'].includes(line) || !m) throw Error('INVALID_ORDER_CODE');
  return line + m.slice(1).join('').toLowerCase();
}
export function parseOrderCode(code) {
  const m = typeof code === 'string' && code.match(/^([PR])([0-9a-f]{8})([0-9a-f]{4})(4[0-9a-f]{3})([89ab][0-9a-f]{3})([0-9a-f]{12})$/);
  return m ? { line: m[1], id: m.slice(2).join('-') } : null;
}

function common(config, { code, email, language, itemName }) {
  if (!config?.enabled) throw Error('CARD_DISABLED');
  const fields = { aid: config.storeId, jb: 'CAPTURE', cod: code, inm: itemName };
  // Either e-mail or phone is required by the form; it fills the form's own field when we know it.
  if (typeof email === 'string' && /^[^\s@,]{1,64}@[^\s@,]{1,189}$/.test(email)) fields.em = email;
  if (language === 'en') fields.lang = 'en';
  return fields;
}
/** Form fields for a PRO subscription (自動課金, 商品登録なし). First charge now, then every month / every year. */
export function proFormFields(config, { id, period, email, language, now = Date.now(), startsAt = null }) {
  const offer = PRO_CARD_OFFERS[period];
  if (!offer || !Object.hasOwn(PRO_CARD_OFFERS, period)) throw Error('INVALID_PERIOD');
  const fields = common(config, { code: orderCode('P', id), email, language,
    itemName: language === 'en' ? (period === 'year' ? 'Tech Phase PRO (Yearly)' : 'Tech Phase PRO (Monthly)')
      : period === 'year' ? 'Tech Phase PRO（年額）' : 'Tech Phase PRO（月額）' });
  const auto = { actp: offer.actp, acam: String(offer.minor), actx: '0', acsf: '0' };
  const day = d => `${d.y}/${String(d.m + 1).padStart(2, '0')}/${String(d.d).padStart(2, '0')}`;
  if (config.testNextDay) auto.ac4 = day(jstDate(new Date(now + 86400000).toISOString()));
  // Coming back while a paid period still runs (owner, Dec 6): this first charge pays for the period after it, so the next automatic
  // charge (課金開始日 ac4) is one cycle after the current period's end, not one cycle from today. Nobody pays twice for the same days.
  else if (startsAt && Date.parse(startsAt) > now) { const e = jstDate(startsAt); auto.ac4 = day(jstDate(new Date(Date.UTC(e.y, e.m + offer.months, e.d, 3)).toISOString())); }
  return { action: FORM_URL, fields: { ...fields, am: String(offer.minor), tx: '0', sf: '0', ...auto } };
}
/** Form fields for one RESOLUTE purchase (都度決済, 商品登録なし). The amount comes from the server quote, yen only. */
export function oneTimeFormFields(config, { id, minor, email, language }) {
  if (!Number.isInteger(minor) || minor < 1 || minor > 9_999_999) throw Error('INVALID_AMOUNT');
  const fields = common(config, { code: orderCode('R', id), email, language, itemName: 'RESOLUTE' });
  return { action: FORM_URL, fields: { ...fields, am: String(minor), tx: '0', sf: '0' } };
}

/** 自動課金周期 1年 (actp=8): RESOLUTE bought by card renews every year (owner order Dec 13). */
export const RESOLUTE_RENEWAL_ACTP = '8';
/**
 * Form fields for a RESOLUTE first purchase by card with automatic yearly renewal (自動課金, 商品登録なし, owner order Dec 13): the
 * first year now (am), then the renewal fee (acam) once a year from 課金開始日 ac4 = renewalAt's date in Japan time. ROBOT PAYMENT keeps
 * acam as sent; changing it later is done in its admin screen (or its amount-change API, not built).
 */
export function resoluteAutoFormFields(config, { id, minor, renewalMinor, renewalAt, email, language, now = Date.now() }) {
  const first = oneTimeFormFields(config, { id, minor, email, language });
  if (!Number.isInteger(renewalMinor) || renewalMinor < 1 || renewalMinor > 9_999_999) throw Error('INVALID_AMOUNT');
  if (!Number.isFinite(Date.parse(renewalAt))) throw Error('INVALID_PERIOD');
  const d = jstDate(config.testNextDay ? new Date(now + 86400000).toISOString() : renewalAt);
  return { action: FORM_URL, fields: { ...first.fields, actp: RESOLUTE_RENEWAL_ACTP, acam: String(renewalMinor), actx: '0', acsf: '0',
    ac4: `${d.y}/${String(d.m + 1).padStart(2, '0')}/${String(d.d).padStart(2, '0')}` } };
}

/** 支払期限 (yyyymmdd) for a bank order created at `now`: the JST calendar day BANK_PAYMENT_DAYS later. */
export function bankPayBy(now = Date.now()) {
  const d = jstDate(new Date(now + BANK_PAYMENT_DAYS * 86400000).toISOString());
  return `${d.y}${String(d.m + 1).padStart(2, '0')}${String(d.d).padStart(2, '0')}`;
}
/** Form fields for one bank transfer (バンクチェック, 商品登録なし). Amount from the server quote; exp = bankPayBy(now).
 * line: 'R' (RESOLUTE, default) or 'P' (Tech Phase PRO yearly, owner Dec 11; its own kickbacks are told apart by ap=BANK/BAN_SAL). */
export function bankFormFields(config, { id, minor, now = Date.now(), line = 'R' }) {
  if (!config?.enabled || !config.bank || (line === 'P' && !config.proBank)) throw Error('BANK_DISABLED');
  if (line !== 'R' && line !== 'P') throw Error('INVALID_ORDER_CODE');
  if (!Number.isInteger(minor) || minor < 1 || minor > 9_999_999) throw Error('INVALID_AMOUNT');
  return { action: BANK_FORM_URL, fields: { aid: config.storeId, cod: orderCode(line, id), jb: 'CAPTURE', am: String(minor), tx: '0', sf: '0', exp: bankPayBy(now) } };
}
/**
 * 振込先口座情報 (bank): "[銀行コード].[銀行名].[支店コード].[支店名].[口座種別].[口座番号].[口座名義]", already URL-decoded by
 * URLSearchParams. The holder is everything after the sixth dot (a name may contain a dot). null when the value is not that shape.
 */
export function parseBankAccount(value) {
  if (typeof value !== 'string' || value.length > 400 || /[\u0000-\u001f\u007f<>]/.test(value)) return null;
  const parts = value.split('.');
  if (parts.length < 7) return null;
  const [bankCode, bankName, branchCode, branchName, type, number] = parts.map(p => p.trim()), holder = parts.slice(6).join('.').trim();
  if (!/^\d{4}$/.test(bankCode) || !/^\d{3}$/.test(branchCode) || !/^\d{1,8}$/.test(number)) return null;
  if (![bankName, branchName, type, holder].every(t => t.length >= 1 && t.length <= 80)) return null;
  return { bankCode, bankName, branchCode, branchName, type, number, holder };
}
const ymd = v => typeof v === 'string' && /^\d{8}$/.test(v) && Number.isFinite(Date.parse(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6)}T00:00:00Z`));
const digits = (v, max = 20) => typeof v === 'string' && new RegExp(`^\\d{1,${max}}$`).test(v);
/**
 * The buyer's e-mail from a kickback (em), or null. Strict: one value, 6-254 characters, plain ASCII local part and a dotted
 * domain with a letter TLD, no spaces, quotes, control characters or comment syntax. A bad value is never an error (the payment
 * itself still counts); it is simply not kept.
 */
export function kickbackEmail(params) {
  const all = params instanceof URLSearchParams ? params.getAll('em') : [];
  const v = all.length === 1 ? all[0] : null;
  if (typeof v !== 'string' || v.length < 6 || v.length > 254) return null;
  return /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(v)
    && v.split('@')[0].length <= 64 ? v : null;
}
/**
 * Strict kickback parser. kind: "payment" (決済結果通知URL: first payment / one-time) or "auto" (自動課金結果通知URL).
 * Returns only the fields we use; id, ps, pn and free-form data are dropped, and em is kept only as `email` on a paid RESOLUTE
 * card payment (see kickbackEmail). Throws INVALID_KICKBACK.
 */
export function parseKickback(kind, params) {
  if (!['payment', 'auto'].includes(kind) || !(params instanceof URLSearchParams)) throw Error('INVALID_KICKBACK');
  const one = key => { const all = params.getAll(key); if (all.length > 1) throw Error('INVALID_KICKBACK'); return all[0]; };
  const gid = one('gid'), rst = one('rst'), cod = one('cod'), acid = one('acid') || null, ec = one('ec') ?? '';
  const order = parseOrderCode(cod);
  if (!digits(gid) || !order || (acid !== null && !digits(acid)) || !/^[A-Za-z0-9]{0,20}$/.test(ec)) throw Error('INVALID_KICKBACK');
  // バンクチェック kickbacks arrive at the same 決済結果通知URL: ap=BANK when the transfer is accepted (受付: account and deadline,
  // no money yet) and ap=BAN_SAL when money arrived (入金). Neither may ever read as a card payment.
  const ap = one('ap') ?? null;
  if (kind === 'payment' && (ap === 'BANK' || ap === 'BAN_SAL')) {
    if (!['1', '2'].includes(rst) || acid !== null) throw Error('INVALID_KICKBACK');
    const amount = ['am', 'tx', 'sf', 'ta'].map(one);
    if (rst === '1' && !amount.every(v => digits(v, 9))) throw Error('INVALID_KICKBACK');
    const [am, tx, sf, ta] = amount.map(v => digits(v ?? '', 9) ? Number(v) : null);
    if (rst === '1' && am + tx + sf !== ta) throw Error('INVALID_KICKBACK');
    const exp = one('exp') ?? null, rawBank = one('bank') ?? null;
    if (exp !== null && !ymd(exp)) throw Error('INVALID_KICKBACK');
    const bank = rawBank === null ? null : parseBankAccount(rawBank);
    if (rawBank !== null && !bank) throw Error('INVALID_KICKBACK');
    if (ap === 'BANK') {
      if (rst === '1' && (!bank || !exp)) throw Error('INVALID_KICKBACK');
      return Object.freeze({ kind, method: 'bank', stage: 'accepted', gid, rst: Number(rst), order, acid: null, ec, total: ta, bank, exp });
    }
    const mf = one('mf') ?? null, nk = one('nk') ?? null, nkd = one('nkd') ?? null;
    if (rst === '1' && (!['1', '2', '3'].includes(mf) || !digits(nk, 9) || !ymd(nkd))) throw Error('INVALID_KICKBACK');
    return Object.freeze({ kind, method: 'bank', stage: 'deposit', gid, rst: Number(rst), order, acid: null, ec, total: ta, bank, exp,
      mf: mf === null ? null : Number(mf), deposited: digits(nk ?? '', 9) ? Number(nk) : null, depositedOn: ymd(nkd) ? nkd : null });
  }
  // Anything else that looks like a bank notice (another BAN… type, or bank / deposit fields) is refused, never read as a card payment.
  if ((typeof ap === 'string' && /^BAN/i.test(ap)) || ['bank', 'mf', 'nk', 'nkd'].some(key => params.has(key))) throw Error('INVALID_KICKBACK');
  if (kind === 'payment') {
    if (!['1', '2'].includes(rst)) throw Error('INVALID_KICKBACK');
    const amount = ['am', 'tx', 'sf', 'ta'].map(one);
    if (rst === '1' && !amount.every(v => digits(v, 9))) throw Error('INVALID_KICKBACK');
    const [am, tx, sf, ta] = amount.map(v => digits(v ?? '', 9) ? Number(v) : null);
    if (rst === '1' && am + tx + sf !== ta) throw Error('INVALID_KICKBACK');
    const actp = one('actp') ?? null, acam = one('acam') ?? null;
    if ((actp !== null && !/^[2-8]$/.test(actp)) || (acam !== null && !digits(acam, 9))) throw Error('INVALID_KICKBACK');
    // em: paid RESOLUTE card payments only (R line), with or without the yearly automatic billing (owner order Dec 13: a buyer
    // without an account renews by card too, and this is their only address). PRO and every other notice drop it.
    const email = order.line === 'R' && rst === '1' ? kickbackEmail(params) : null;
    return Object.freeze({ kind, gid, rst: Number(rst), order, acid, ec, total: ta, actp, acam: acam === null ? null : Number(acam), ...(email ? { email } : {}) });
  }
  if (!['1', '2', '3', '4', '5'].includes(rst) || !acid) throw Error('INVALID_KICKBACK');
  // The amount of an automatic charge (ta), when ROBOT PAYMENT sends it: RESOLUTE records the yearly renewal at the amount charged.
  const ta = one('ta');
  return Object.freeze({ kind, gid, rst: Number(rst), order, acid, ec, total: digits(ta ?? '', 9) ? Number(ta) : null });
}
/**
 * What a kickback means for us.
 * payment rst=1: first/one-time payment succeeded; rst=2: card refused (the member sees CARD_FAILED and may use PayPal).
 * auto rst=1: renewal charged; rst=3/5: charge failed, ROBOT PAYMENT retries (7 days later for monthly or longer cycles);
 * rst=2: final failure, automatic billing stopped; rst=4: automatic billing stopped (member's stop form).
 */
export function kickbackOutcome(k) {
  // Bank transfer (RESOLUTE only). 受付 is never "paid": it only gives the account and the deadline. 入金 with mf=1 (match) or
  // mf=3 (more than asked) pays; mf=2 (less than asked) does not, until a later notice reports the full total.
  if (k.method === 'bank') {
    if (k.stage === 'accepted') return k.rst === 1 ? 'bank-accepted' : 'bank-refused';
    if (k.rst !== 1) return 'bank-deposit-failed';
    return { 1: 'bank-paid', 2: 'bank-underpaid', 3: 'bank-overpaid' }[k.mf];
  }
  if (k.kind === 'payment') return k.rst === 1 ? 'paid' : 'declined';
  return { 1: 'renewed', 2: 'stopped-after-failure', 3: 'retrying', 4: 'stopped', 5: 'retrying' }[k.rst];
}
/** Idempotency key for one kickback: the same gid can come once as a payment and later as a stop notice (rst=4). */
export const noticeKey = k => k.method === 'bank'
  ? `rp:bank-${k.stage}:${k.gid}:${k.rst}${k.stage === 'deposit' ? `:${k.mf}:${k.deposited}` : ''}` : `rp:${k.kind}:${k.gid}:${k.rst}`;

/** Exact-match check of the request's source address against the configured kickback IPs. */
export function kickbackSourceAllowed(config, ip) {
  return typeof ip === 'string' && config.kickbackIps.includes(ip.trim());
}

// Period arithmetic in Japan time. ROBOT PAYMENT charges on the billing date from 05:00 JST. A paid period ends at 12:00 JST
// on the next billing date, so a member keeps PRO while that morning's charge runs. Each boundary is counted from the
// first payment's JST date (Jan 31 -> Feb 28 -> Mar 31), like the PayPal ledger.
const JST = 9 * 3600000, DAY = 86400000;
export const jstDate = iso => { const d = new Date(Date.parse(iso) + JST); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() }; };
function noonJst(anchor, months) {
  const total = anchor.m + months, y = anchor.y + Math.floor(total / 12), m = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(anchor.d, last), 3, 0, 0); // 12:00 JST
}
const WINDOW = { month: [27, 32], year: [364, 368] }; // matches the periods table check (008_yearly_plans.sql)
/**
 * The access period one payment buys. anchorIso: the first payment of this contract; paidIso: this payment.
 * End = the first anchor boundary that leaves at least the minimum window; a retried charge that lands late falls back to
 * "paid + minimum window" at 12:00 JST so the period always fits the ledger's bounds.
 */
export function cardPeriod(anchorIso, paidIso, period) {
  const offer = PRO_CARD_OFFERS[period], paid = Date.parse(paidIso), anchor = Date.parse(anchorIso);
  if (!offer || !Number.isFinite(paid) || !Number.isFinite(anchor) || anchor > paid) throw Error('INVALID_PERIOD');
  const [min, max] = WINDOW[period], a = jstDate(anchorIso);
  let end = null;
  for (let k = 1; k <= 1300; k++) {
    const boundary = noonJst(a, k * offer.months);
    if (boundary - paid < min * DAY) continue;
    end = boundary - paid < max * DAY ? boundary : null;
    break;
  }
  if (end === null) { const day = jstDate(new Date(paid + (min + 1) * DAY).toISOString()); end = Date.UTC(day.y, day.m, day.d, 3, 0, 0); }
  if (end - paid < min * DAY || end - paid >= max * DAY) throw Error('INVALID_PERIOD');
  return { periodStart: new Date(paid).toISOString(), periodEnd: new Date(end).toISOString() };
}

// ---- Server-side HTTP API (IP-restricted). ------------------------------------------------------------------------
// ROBOT PAYMENT's HTTP API (stop: acsgate.aspx; token charges: gateway_token.aspx) accepts only the one registered
// 決済データ送信元IP (ER003 otherwise). Every such call goes through robotPaymentApi() and one transport:
//   ROBOT_PAYMENT_API_TRANSPORT=direct  this process calls ROBOT PAYMENT itself. Only on the host whose static outbound IP is
//                                       registered (e.g. the Railway billing service after moving to Railway Pro).
//   ROBOT_PAYMENT_API_TRANSPORT=relay   POST the operation to ROBOT_PAYMENT_API_RELAY_URL (that Railway host), authenticated
//                                       with ROBOT_PAYMENT_API_RELAY_TOKEN. The relay runs relayOperation() with "direct".
//   unset / anything else              no API calls (12/16 link method): callers fall back to ROBOT PAYMENT's own forms.
// The Next.js app never calls these APIs.
export const API_BASE = 'https://credit.j-payment.co.jp/gateway/';
const OPS = Object.freeze({
  stop: { path: 'acsgate.aspx', check: p => Object.keys(p).length === 1 && digits(p.acid) },
  // Token method (after launch): first charge of an automatic billing with a card token. Not built yet.
  tokenCharge: { path: 'gateway_token.aspx', stub: true, check: () => true },
});
const validRelayToken = v => typeof v === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(v);
export function apiTransportConfig(env = {}) {
  const kind = env.ROBOT_PAYMENT_API_TRANSPORT;
  if (kind === 'direct') return { kind: 'direct' };
  if (kind === 'relay') {
    let url; try { url = new URL(env.ROBOT_PAYMENT_API_RELAY_URL); } catch { return { kind: 'none' }; }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.up.railway.app') || url.username || url.password || url.search || url.hash ||
        !validRelayToken(env.ROBOT_PAYMENT_API_RELAY_TOKEN)) return { kind: 'none' };
    return { kind: 'relay', url: new URL('/robot-payment/relay', url.origin).href, token: env.ROBOT_PAYMENT_API_RELAY_TOKEN };
  }
  return { kind: 'none' };
}
/** Runs one whitelisted operation against ROBOT PAYMENT from this host. The answer is "OK" or a short error code. */
export async function relayOperation(config, op, params, fetcher = fetch) {
  const spec = Object.hasOwn(OPS, op) ? OPS[op] : null;
  if (!config?.enabled || !spec || !params || typeof params !== 'object' || !spec.check(params)) throw Error('INVALID_OPERATION');
  if (spec.stub) throw Error('TOKEN_METHOD_NOT_BUILT');
  const body = new URLSearchParams({ aid: config.storeId, cmd: '1', ...params });
  const response = await fetcher(API_BASE + spec.path, { method: 'POST', body, redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000) });
  const text = (await response.text()).slice(0, 512).replace(/<[^>]*>/g, '').trim();
  if (!response.ok) throw Error('ROBOT_PAYMENT_UNAVAILABLE');
  if (text === 'OK') return 'OK';
  const code = text.match(/\b(ER\d{3}|[GS][0-9A-Z]{2,11})\b/);
  throw Error(code ? `ROBOT_PAYMENT_${code[1]}` : 'ROBOT_PAYMENT_REFUSED');
}
/** The provider API used by the ledger. available=false means: send the member to ROBOT PAYMENT's form instead. */
export function robotPaymentApi(config, env = {}, fetcher = fetch) {
  const transport = apiTransportConfig(env);
  async function call(op, params) {
    if (transport.kind === 'direct') return relayOperation(config, op, params, fetcher);
    if (transport.kind !== 'relay') throw Error('ROBOT_PAYMENT_API_UNAVAILABLE');
    const response = await fetcher(transport.url, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${transport.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ op, params }) });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.result !== 'OK') throw Error(typeof result?.error === 'string' && /^[A-Z0-9_]{3,60}$/.test(result.error) ? result.error : 'ROBOT_PAYMENT_UNAVAILABLE');
    return 'OK';
  }
  return {
    available: Boolean(config?.enabled) && transport.kind !== 'none',
    transport: transport.kind,
    /** 自動課金停止 (acsgate.aspx, cmd=1). */
    stopAutoBilling: acid => call('stop', { acid: String(acid) }),
    /** Token method stub: the interface the token flow will use. Always refuses until it is built. */
    async tokenCharge() { throw Error('TOKEN_METHOD_NOT_BUILT'); },
  };
}
/** The relay endpoint (POST /robot-payment/relay) for the static-IP host. Token-authenticated; whitelisted operations only. */
export function relayHandler(config, env = {}, fetcher = fetch) {
  return async request => {
    const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
    if (env.ROBOT_PAYMENT_RELAY_SERVER !== 'true' || !config?.enabled || !validRelayToken(env.ROBOT_PAYMENT_API_RELAY_TOKEN)) return reply({ error: 'RELAY_DISABLED' }, 503);
    if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    const { timingSafeEqual } = await import('node:crypto');
    const got = Buffer.from(request.headers.get('authorization') ?? ''), want = Buffer.from(`Bearer ${env.ROBOT_PAYMENT_API_RELAY_TOKEN}`);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return reply({ error: 'AUTH' }, 401);
    let body; try { const text = await request.text(); if (text.length > 1024) throw Error(); body = JSON.parse(text); } catch { return reply({ error: 'INPUT' }, 400); }
    try { return reply({ result: await relayOperation(config, body?.op, body?.params, fetcher) }); }
    catch (e) { const code = /^[A-Z0-9_]{3,60}$/.test(e?.message ?? '') ? e.message : 'ROBOT_PAYMENT_UNAVAILABLE'; return reply({ error: code }, code === 'INVALID_OPERATION' ? 400 : 502); }
  };
}

// ---- 決済情報検索 (REST API, https://docs.subsc-pay.jp/api/ rest-api/payment-result). Authenticated by the X-Payment-API-Key header
// issued in the admin screen; the reference names no source-IP restriction for the REST API (unlike the HTTP API's 決済データ送信元IP).
// Used on the buyer's return to confirm a card payment in seconds instead of waiting ~15 s for the kickback. Read only.
export const REST_BASE = 'https://api.j-payment.co.jp/v1.0/';
/** The payment with this 決済番号 (gid), or null when the search has no result yet. Throws ROBOT_PAYMENT_UNAVAILABLE on failure. */
export async function searchPayment(config, gid, fetcher = fetch) {
  if (!config?.enabled || !config.apiKey) throw Error('ROBOT_PAYMENT_API_UNAVAILABLE');
  if (!digits(String(gid))) throw Error('INVALID_GID');
  const call = async (path, body) => {
    const response = await fetcher(REST_BASE + path, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-Payment-API-Key': config.apiKey }, body: JSON.stringify(body) });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json || typeof json !== 'object') throw Error('ROBOT_PAYMENT_UNAVAILABLE');
    return json;
  };
  const found = await call('charges/search/order', { gid: Number(gid) });
  if (typeof found.sid !== 'string' || !found.sid || !Number(found.tcnt)) return null;
  const result = await call('charges/search', { sid: found.sid });
  const row = Array.isArray(result.dtls) ? result.dtls.find(d => String(d?.gid) === String(gid)) : null;
  if (!row) return null;
  return { gid: String(row.gid), rst: Number(row.rst), cod: typeof row.cod === 'string' ? row.cod : null, total: Number(row.ta), jb: row.jb ?? null,
    acid: row.acid && digits(String(row.acid)) ? String(row.acid) : null };
}

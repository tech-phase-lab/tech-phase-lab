/** Crypto shocks in the Shock Gauge (owner, Dec 6 01:00 mail: bitcoin fell to the low $40Ks and COIN, MSTR, MARA, RIOT and HOOD took
 * heavy damage, but the story was not even a candidate). Pure and browser-safe.
 *
 * Why it was missed: a bitcoin headline named no index, no chip word and no rostered company, so the feed screen dropped it as
 * unrelated (or as a bare price move), the wider sources ranked its teaser last, and with no measured move of its own it could never
 * get a ★. Now a bitcoin / crypto headline is market-wide news (risk-scope MACRO), a large crypto move is a must-capture topic
 * (shock-priority 'crypto'), and the day's bitcoin move (Twelve Data BTC/USD, read with the session's moves) gives the story its ★ like
 * a sector row: ★3 on a shock day, never ★4 / ★5 (those come only from the large-cap close, owner decision Dec 2). */
export const CRYPTO = /\b(?:bitcoin|BTC|cryptos?|cryptocurrenc(?:y|ies)|crypto-?currenc(?:y|ies)|ether(?:eum)?|digital assets?|stablecoins?|crypto[- ]?(?:stocks?|markets?|assets?|selloff|sell-off|rout|crash|winter))\b|ビットコイン|暗号資産|仮想通貨|イーサリアム/i;
/** The crypto-related stocks the owner named. */
export const CRYPTO_STOCKS: readonly string[] = Object.freeze(['COIN', 'MSTR', 'MARA', 'RIOT', 'HOOD']);
const CRYPTO_NAMES = /\b(?:Coinbase|MicroStrategy|Strategy Inc|MARA Holdings|Marathon Digital|Riot Platforms|Robinhood)\b|コインベース|マイクロストラテジー|ロビンフッド/gi;
/** A story about crypto: a crypto word in the headline, or two or more crypto-related companies named (or tagged). */
export function isCryptoStory(title: unknown, tickers: readonly string[] = []): boolean {
  if (typeof title !== 'string') return false;
  const t = title.normalize('NFKC');
  if (CRYPTO.test(t)) return true;
  const names = new Set((t.match(CRYPTO_NAMES) ?? []).map(x => x.toLowerCase()));
  return names.size >= 2 || (tickers ?? []).filter(x => CRYPTO_STOCKS.includes(x)).length >= 2;
}
const BIG_MOVE = /\b(?:plung\w*|crash\w*|tumbl\w*|sinks?|sank|sinking|slump\w*|slid\w*|slides?|plummet\w*|tank\w*|routs?|sell-?offs?|selloffs?|wip\w+ out|soar\w*|surg\w*|jump\w*|rall\w*|skyrocket\w*|below|under|lowest|breaks?|broke|record)\b|急落|暴落|急騰|急反発|割れ|割り込|下回|最安値|安値/i;
/** A headline about a large crypto move (a must-capture topic): a crypto story with a big-move word, a level, or a move of 5% or more. */
export function cryptoShockHeadline(title: unknown): boolean {
  if (typeof title !== 'string' || !isCryptoStory(title)) return false;
  const t = title.normalize('NFKC');
  if (BIG_MOVE.test(t)) return true;
  return (t.match(/(\d+(?:\.\d+)?)\s*%/g) ?? []).some(x => parseFloat(x) >= 5);
}
/** The owner's rule (Dec 6): bitcoin down about 7% or more on the day, or a big level break (through a round $5,000 level with a move
 * of 4% or more), is a shock; up moves count the same way. ★ like a sector row: 3 at most. */
export const CRYPTO_POLICY = Object.freeze({ shockPercent: 7, levelStep: 5000, levelMinMove: 4, notablePercent: 4, maxStars: 3 });
export type CryptoMove = { changePercent: number; close: number; previousClose: number; low?: number | null; high?: number | null };
export type CryptoDay = { btc: CryptoMove | null; stocks?: Record<string, { changePercent: number }> };
const valid = (m: CryptoMove | null | undefined): m is CryptoMove => !!m && [m.changePercent, m.close, m.previousClose].every(x => typeof x === 'number' && Number.isFinite(x)) && m.close > 0 && m.previousClose > 0;
/** Whether the day's bitcoin move is a shock, and why ('move': 7% or more; 'level': a round $5,000 level broken with 4% or more). */
export function cryptoShock(m: CryptoMove | null | undefined): { shock: boolean; reason: 'move' | 'level' | null; level?: number } {
  if (!valid(m)) return { shock: false, reason: null };
  if (Math.abs(m.changePercent) >= CRYPTO_POLICY.shockPercent) return { shock: true, reason: 'move' };
  const step = CRYPTO_POLICY.levelStep;
  if (m.changePercent <= -CRYPTO_POLICY.levelMinMove) {
    const low = Math.min(m.close, typeof m.low === 'number' && m.low > 0 ? m.low : m.close);
    const level = Math.floor(m.previousClose / step) * step;
    if (level > 0 && low < level) return { shock: true, reason: 'level', level };
  }
  if (m.changePercent >= CRYPTO_POLICY.levelMinMove) {
    const high = Math.max(m.close, typeof m.high === 'number' && m.high > 0 ? m.high : m.close);
    const level = Math.ceil(m.previousClose / step) * step;
    if (high >= level && level > m.previousClose) return { shock: true, reason: 'level', level };
  }
  return { shock: false, reason: null };
}
/** The ★ the bitcoin move gives a crypto story (null when not measured): ★3 on a shock day, ★2 at 4% or more, else ★1. */
export function cryptoStars(m: CryptoMove | null | undefined): number | null {
  if (!valid(m)) return null;
  if (cryptoShock(m).shock) return CRYPTO_POLICY.maxStars;
  return Math.abs(m.changePercent) >= CRYPTO_POLICY.notablePercent ? 2 : 1;
}
const pct = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Math.round(x * 10) / 10).toFixed(1)}%`;
/** The measured lines of the day's crypto move, as the mail and the RIZEL facts show them. */
export function cryptoLines(day: CryptoDay | null | undefined): string[] {
  if (!day || !valid(day.btc)) return [];
  const out = [`ビットコイン　${pct(day.btc.changePercent)}（1BTC＝${Math.round(day.btc.close).toLocaleString('en-US')}ドル）`];
  const stocks = Object.entries(day.stocks ?? {}).filter(([k, v]) => CRYPTO_STOCKS.includes(k) && Number.isFinite(v?.changePercent));
  if (stocks.length) out.push(`暗号資産関連株　${stocks.map(([k, v]) => `${k} ${pct(v.changePercent)}`).join('、')}`);
  return out;
}

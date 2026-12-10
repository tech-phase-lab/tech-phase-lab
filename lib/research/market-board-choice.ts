import { isBoardPeriod, type BoardPeriod } from "./market-board-periods.ts";

/** The マーケット board's last choices (tab, symbol, period, candles or line), kept by this browser. Speed, Dec 10 (owner: 「マーケットの
 * 読み込みは全く変わってない」): the choices lived in localStorage only, so the server drew ドル円's 15-minute chart, and once the page's script
 * had run the board switched to the reader's own symbol (QQQ 5分, say) and only then asked for its chart: 読み込み中 → ドル円 → QQQ 読み込み中 → QQQ.
 * The same choices now also travel in a small cookie, scoped to the page, so the server draws the reader's own symbol and period at once. */
export const MARKET_CHOICE_COOKIE = "tp-market-board";
export type MarketChoice = { category?: string; selected?: string; period?: BoardPeriod; mode?: "candles" | "line" };

const ID = /^[A-Z0-9]{1,6}(?:\/[A-Z]{3})?$/;
const CATEGORY = /^[a-z]{2,8}$/;

/** A saved choice, field by field; anything unknown or malformed is dropped (the board's own rules then decide what stands). */
export function parseMarketChoice(raw: string | null | undefined): MarketChoice | null {
  if (!raw || raw.length > 400) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { try { value = JSON.parse(decodeURIComponent(raw)); } catch { return null; } }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const saved = value as Record<string, unknown>, choice: MarketChoice = {};
  if (typeof saved.category === "string" && CATEGORY.test(saved.category)) choice.category = saved.category;
  if (typeof saved.selected === "string" && ID.test(saved.selected)) choice.selected = saved.selected;
  if (isBoardPeriod(saved.period)) choice.period = saved.period;
  if (saved.mode === "candles" || saved.mode === "line") choice.mode = saved.mode;
  return Object.keys(choice).length ? choice : null;
}

/** The cookie line the board writes when a choice changes: this page only, a year, never sent to other paths or sites. */
export function marketChoiceCookie(choice: MarketChoice): string {
  return `${MARKET_CHOICE_COOKIE}=${encodeURIComponent(JSON.stringify(choice))}; Path=/research/market; Max-Age=31536000; SameSite=Lax`;
}

import { getMembership } from "@/lib/membership/server";
import { loadReturnsFor, themePricesConfigured } from "@/lib/research/theme-prices";
import { cleanTickers, weekBounds, weekChange, weekSummary } from "@/lib/research/watchlist-week";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

/** 銘柄手帳 (the watchlist weekly review): every signed-in member, FREE or PRO, gets every stock's move (owner, Dec 2: the notebook is a FREE
 * feature, decided on Oct 26; only the ハイテク速報 inside it keeps the FREE limit, which /api/research/news and /api/research/company-wire
 * apply). Signed out, the page keeps asking to sign in for the moves (owner pack account-cancel-notebook-1202, section 3).
 * The move is the week the page shows (Monday to Friday): its last close against the close before that Monday. */
export async function GET(request: Request) {
  try {
    const member = await getMembership();
    if (member.status === "unavailable") return Response.json({ ok: false, error: "unavailable" }, { status: 503, headers });
    if (member.status !== "signed-in") return Response.json({ ok: false, error: "sign-in" }, { status: 401, headers });
    const tickers = cleanTickers(new URL(request.url).searchParams.get("tickers"));
    if (!tickers.length) return Response.json({ ok: false, error: "no-tickers" }, { status: 400, headers });
    if (!themePricesConfigured()) return Response.json({ ok: false, error: "not-connected" }, { status: 503, headers });
    const { bars } = await loadReturnsFor(tickers);
    const { monday, friday } = weekBounds(Date.now());
    const moves = tickers.map(ticker => ({ ticker, move: weekChange(bars[ticker] ?? [], monday, friday) }));
    const priced = moves.flatMap(item => item.move ? [{ ticker: item.ticker, ...item.move }] : []);
    const summary = weekSummary(priced.map(item => ({ ticker: item.ticker, returns: { "1w": item.change } })), tickers);
    // The closes the moves run between: the latest base and end any stock used (a stock with a gap keeps its own).
    const from = priced.map(item => item.base).sort().at(-1) ?? null, asOf = priced.map(item => item.end).sort().at(-1) ?? null;
    return Response.json({ ok: true, from, asOf, ...summary }, { headers });
  } catch { return Response.json({ ok: false, error: "unavailable" }, { status: 503, headers }); }
}

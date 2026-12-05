import { validSyncToken } from "@/lib/membership/sync-auth";
import { warmMinute } from "@/lib/research/comparison-warm";
import { leveragedAnomalyReport, refreshBoardSnapshot, refreshLeveragedSnapshot, refreshMonitoredFacts } from "@/lib/research/market-data";
import { refreshFocusSnapshot } from "@/lib/research/search-focus-server";
import { refreshThemeGroups } from "@/lib/research/theme-prices";
import { refreshShareBoardSnapshot } from "@/lib/research/share-board-server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const THEME_CREDITS_PER_MINUTE = 80;

/** The comparison's background job: one minute's share of the daily provider refresh (lib/research/comparison-warm.ts). Called once a minute by
 * the Railway monitor (COMPARISON_WARM_URL) or a Vercel Cron, with `Authorization: Bearer <COMPARISON_WARM_SECRET or CRON_SECRET>`.
 * The same minute first refreshes the マーケット「レバETF」 snapshot and the snapshot of the other tabs' cards and first charts
 * (lib/research/market-data.ts refreshLeveragedSnapshot, refreshBoardSnapshot), and the 銘柄検索「今日の注目」 snapshot
 * (lib/research/search-focus-server.ts refreshFocusSnapshot: daily bars once per settled session, at most 24 a minute; during the regular
 * session live quotes, at most 20 a minute).
 * The answer carries tickers and credit counts only, never data or keys, plus `leveragedAlerts`: the レバETF funds whose day change is beyond
 * ±100% (fund, stock, the provider's change and the adjusted one), for the monitor's operator alert (owner, Dec 3). */
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!validSyncToken(auth, process.env.COMPARISON_WARM_SECRET) && !validSyncToken(auth, process.env.CRON_SECRET)) return Response.json({ ok: false }, { status: 401, headers });
  // First the マーケット「レバETF」 snapshot (owner, Nov 25: the whole list at once for every member; ~45 credits a trading minute, never more
  // than 48), then the comparison with what is left of the minute. A failure here never stops the comparison.
  const lev = await refreshLeveragedSnapshot().catch(() => ({ spent: 0, read: 0, failed: -1 }));
  console.info(`leveraged snapshot spent=${lev.spent} read=${lev.read} failed=${lev.failed}`);
  const leveragedAlerts = await leveragedAnomalyReport().catch(() => []);
  if (leveragedAlerts.length) console.warn(`leveraged change beyond 100% ${leveragedAlerts.map(a => `${a.etf}:${a.kind}:${a.raw}:${a.adjusted ?? "-"}`).join(",")}`);
  // Owner, Nov 25: every マーケット tab at once. ~12 credits a minute while U.S. stocks trade (~8 otherwise), never more than 25, on the warm
  // tier (it yields to the member reserve); a copy members already read this minute costs nothing.
  const board = await refreshBoardSnapshot().catch(() => ({ spent: 0, read: 0, failed: -1 }));
  console.info(`board snapshot spent=${board.spent} read=${board.read} failed=${board.failed}`);
  // シェアボード (owner packs share-board-1201 and -5-1201): each tile's 5-minute series every 5 minutes while its market trades, and the eleven
  // quotes no other snapshot carries every 2 minutes during the regular session (~14 credits a minute then, ~1.4 outside it, never more than 16 a
  // minute, warm tier); nothing is read again while a market is closed. Visitors only read the snapshot (lib/research/share-board-server.ts).
  const share = await refreshShareBoardSnapshot().catch(() => ({ spent: 0, read: 0, failed: -1 }));
  if (share.spent || share.read || share.failed) console.info(`share board snapshot spent=${share.spent} read=${share.read} failed=${share.failed}`);
  // Owner, Nov 26: 銘柄検索「今日の注目」 and the theme rows' day change. Each stock's daily bars once per settled session (~90 credits a
  // trading day, at most 24 a minute, warm tier), through the same shared bar copies members' reads use. Owner, Nov 27: during the U.S.
  // regular session also each candidate's live quote about every 5 minutes (~17 credits a minute, never more than 20, warm tier).
  const focus = await refreshFocusSnapshot().catch(() => ({ spent: 0, read: 0, copies: 0, failed: -1, quoted: 0 }));
  if (focus.spent || focus.copies || focus.failed || focus.quoted) console.info(`search focus snapshot spent=${focus.spent} read=${focus.read} copies=${focus.copies} quoted=${focus.quoted} failed=${focus.failed}`);
  // 監視22銘柄's quote cards (production, Nov 26: eight of them showed — for EPS, market cap and dividend yield): the statistics of at most
  // one company without a current copy (none when the comparison's daily copy is stored) and one earnings list, warm tier; members only read.
  const facts = await refreshMonitoredFacts().catch(() => ({ spent: 0, read: 0, failed: -1 }));
  if (facts.spent || facts.read || facts.failed) console.info(`monitored facts spent=${facts.spent} read=${facts.read} failed=${facts.failed}`);
  // Launch load (Dec 16): テーマランキング's genres are read here, not by visitors (lib/research/theme-prices.ts refreshThemeGroups): genres
  // without a copy first, then the one no longer current, at most THEME_CREDITS_PER_MINUTE credits (one per stock, warm tier). All
  // seven genres (~230 credits) are current again within about three minutes of a lost cache; while stocks trade each is read every
  // ten minutes (~23 credits a minute on average), otherwise every hour.
  const themes = await refreshThemeGroups(THEME_CREDITS_PER_MINUTE).catch(() => ({ spent: 0, refreshed: [] as string[], failed: ["error"] }));
  if (themes.spent) console.info(`theme groups spent=${themes.spent} refreshed=${themes.refreshed.join(",") || "-"} failed=${themes.failed.join(",") || "-"}`);
  try {
    const report = await warmMinute(Date.now(), lev.spent + board.spent + focus.spent + facts.spent + themes.spent + share.spent);
    console.info(`comparison warm ${report.minute} spent=${report.spent} filings=${report.filings ?? 0} tickers=${report.tickers.join(",")} skipped=${report.skipped.join(",") || "-"}`);
    return Response.json({ ok: true, ...report, leveraged: lev, leveragedAlerts, board, share, focus, facts, themes: { spent: themes.spent, refreshed: themes.refreshed.length, failed: themes.failed.length } }, { headers });
  } catch (error) {
    console.warn(`comparison warm failed: ${error instanceof Error ? error.message : "error"}`);
    return Response.json({ ok: false }, { status: 503, headers });
  }
}

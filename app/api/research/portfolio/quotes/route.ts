import { auth } from "@clerk/nextjs/server";
import { getMembership } from "@/lib/membership/server";
import { proPageAllowed } from "@/lib/membership/pro-access";
import { loadQuotes, quotesConfigured, TICKER_PATTERN } from "@/lib/portfolio/quotes";
import { providerTickers } from "@/lib/portfolio/symbols";
import { providerSymbol } from "@/lib/research/provider-symbol";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });

/** Latest closes for the tickers the reader holds, plus USD/JPY. Signed-in only (the data costs credits). */
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return json({ error: "sign-in" }, 401);
  // PRO members only (the owner counts as PRO): the reading costs money and the feature is part of PRO.
  if (!proPageAllowed(await getMembership())) return json({ error: "pro-only" }, 403);
  if (!quotesConfigured()) return json({ error: "not-configured" }, 503);
  const tickers = (new URL(request.url).searchParams.get("tickers") ?? "").split(",").map(t => t.trim().toUpperCase()).filter(Boolean);
  if (!tickers.length || tickers.length > 60 || tickers.some(t => !TICKER_PATTERN.test(t))) return json({ error: "invalid-input" }, 400);
  // A lot typed in from the stock search carries the SEC's share-class dash (BRK-B): the provider is asked BRK.B, the answer keyed as held.
  const { asked, back } = providerTickers(tickers);
  try {
    const answer = await loadQuotes(asked);
    return json({ ...answer, quotes: back(answer.quotes), stale: tickers.filter(t => answer.stale.includes(providerSymbol(t))) });
  } catch { return json({ error: "unavailable" }, 503); }
}

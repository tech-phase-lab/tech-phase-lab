import { auth } from "@clerk/nextjs/server";
import { getMembership } from "@/lib/membership/server";
import { proPageAllowed } from "@/lib/membership/pro-access";
import { loadUsdJpyHistory, quotesConfigured } from "@/lib/portfolio/quotes";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });

/** USD/JPY daily closes for the portfolio's yen gain (the rate of each purchase day). The whole shared series goes to the browser, which
 * picks the days itself: the purchase days stay on the device like the rest of the holdings. PRO (or either owner account) only. */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return json({ error: "sign-in" }, 401);
  if (!proPageAllowed(await getMembership())) return json({ error: "pro-only" }, 403);
  if (!quotesConfigured()) return json({ error: "not-configured" }, 503);
  try {
    const history = await loadUsdJpyHistory();
    return history ? json(history) : json({ error: "unavailable" }, 503);
  } catch { return json({ error: "unavailable" }, 503); }
}

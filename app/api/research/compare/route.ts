import { getMembership } from "@/lib/membership/server";
import { buildComparison, comparisonAccess, comparisonExpiresAt, validateComparisonTickers } from "@/lib/research/comparison";
import { loadComparisonFinancials, resolveComparisonCompany } from "@/lib/research/comparison-server";
import { applyValueCheck } from "@/lib/research/comparison-value";
import { loadValueSnapshot, requestValueFigures } from "@/lib/research/value-check-server";
import { after } from "next/server";
import { buildReviewedTrial } from "@/lib/research/comparison-trial";
import { enforcementEventsPublic, visibleRiskEvents } from "@/lib/research/comparison-events";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export async function GET(request: Request) {
  const started = performance.now();
  try {
    const member = await getMembership();
    const signedIn = performance.now();
    const access = comparisonAccess(member);
    if (access !== 200) return Response.json({ ok: false, error: access === 401 ? "sign-in" : access === 403 ? "pro-required" : "unavailable" }, { status: access, headers });
    const raw = new URL(request.url).searchParams.get("tickers") || "";
    const tickers = raw.length <= 60 ? validateComparisonTickers(raw.split(","), raw.split(",")) : null;
    if (!tickers || tickers.some(ticker => !/^[A-Z0-9.\-]{1,15}$/.test(ticker))) return Response.json({ ok: false, error: "select-two-or-three" }, { status: 400, headers });
    const trial = new URL(request.url).searchParams.get("trial");
    if (trial) {
      const result = trial === "mu-sndk-20261004" ? buildReviewedTrial(tickers) : null;
      if (!result) return Response.json({ok:false,error:"unknown-trial"},{status:400,headers});
      return Response.json({ok:true,result,validUntil:comparisonExpiresAt(member)},{headers});
    }
    const selected = await Promise.all(tickers.map(resolveComparisonCompany));
    if (selected.some(c => !c)) return Response.json({ ok: false, error: "unknown-company" }, { status: 400, headers });
    // Each company's time is measured on its own (they load in parallel), for the log line and the Server-Timing header below.
    const each: number[] = [];
    // Valuation: Treasure Hunt's shared copy of its daily list (one copy for every member, value-check-server.ts), read beside the companies.
    // Without it every company's valuation is 未取得 and the overall verdict uses the remaining factors.
    const values = loadValueSnapshot().catch(() => null);
    // SEC / DOJ events (owner pack fix-1213 §5-3): the operator accounts only, until COMPARISON_ENFORCEMENT_EVENTS makes them public.
    const operator = member.status === "signed-in" && member.ownerAccount === true;
    const enforcementShown = operator || enforcementEventsPublic();
    const companies = applyValueCheck(await Promise.all(selected.map(async (company, i) => {
      const t = performance.now();
      try {
        const figures = await loadComparisonFinancials(company!.ticker);
        return { ...company!, ...figures, riskEvents: visibleRiskEvents(figures.riskEvents, enforcementShown) };
      } finally { each[i] = Math.round(performance.now() - t); }
    })), await values);
    // A company without a figure yet goes first in the monitor's background work, after this answer is sent (no provider call).
    const missing = companies.filter(c => !c.valueCheck && !c.referenceEvaluation).map(c => c.ticker);
    if (missing.length) { try { after(() => requestValueFigures(missing)); } catch { /* outside a request */ } }
    // The entitlement may expire while upstream data is being fetched.
    if (comparisonAccess(member) !== 200) return Response.json({ ok: false, error: "pro-required" }, { status: 403, headers });
    const total = Math.round(performance.now() - started), auth = Math.round(signedIn - started);
    // Speed (owner, Nov 18: about 20 seconds): where the time goes, per company, in the log (tickers and milliseconds only).
    console.info(`comparison timing total=${total}ms auth=${auth}ms ${tickers.map((t, i) => `${t}=${each[i]}ms`).join(" ")}`);
    return Response.json({ ok: true, result: { ...buildComparison(companies), enforcementEvents: enforcementShown }, validUntil: comparisonExpiresAt(member) },
      { headers: { ...headers, "Server-Timing": [`auth;dur=${auth}`, ...tickers.map((t, i) => `c${i + 1};desc="${t}";dur=${each[i]}`), `total;dur=${total}`].join(", ") } });
  } catch { return Response.json({ ok: false, error: "unavailable" }, { status: 503, headers }); }
}

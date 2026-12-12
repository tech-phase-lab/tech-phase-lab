import { auth } from "@clerk/nextjs/server";
import { liveGateway } from "@/services/tech-phase-billing/live-transport.mjs";
import { liveOrigin } from "@/services/tech-phase-billing/live-http.mjs";
import { claimToken } from "@/lib/membership/pro-guest";
import { forgetClaimToken, keepClaimToken, readClaimToken } from "@/lib/membership/pro-guest-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const reply = (body: object, status = 200) => Response.json(body, { status, headers });
/** One billing call through the live gateway (service token), with no identity or the signed-in member. */
async function billing(action: string, body: object, userId: string | null) {
  const origin = liveOrigin(process.env);
  const request = new Request(`${origin}/api/research/billing/live/${action}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  return liveGateway({ env: process.env, identity: async () => userId })(request, action);
}
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > 1024) return null;
  try { const value = JSON.parse(text || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : null; } catch { return null; }
}
/**
 * The claim page of PRO bought without logging in (owner, Dec 12; /research/pro/claim):
 *   link    { token? }  keeps the link from the e-mail in an httpOnly cookie (it never goes in a URL or storage) and reads it: the address
 *                       to prefill sign-up and whether it can be claimed now. Opening the link alone attaches nothing.
 *   claim   {}          signed in: attaches the paid PRO to this account (billing service, one transaction); the cookie is then removed.
 *   resend  { email }   a new link to the address the purchase was made with; the same answer whether or not it bought anything.
 */
export async function POST(request: Request, context: { params: Promise<{ step: string }> }) {
  const step = (await context.params).step;
  try {
    const url = new URL(request.url);
    if (url.search || request.headers.get("origin") !== url.origin) return reply({ error: "origin" }, 403);
    const body = await readJson(request);
    if (!body) return reply({ error: "input" }, 400);
    if (step === "link") {
      if (Object.keys(body).some(k => k !== "token")) return reply({ error: "input" }, 400);
      const given = body.token === undefined ? null : claimToken(body.token);
      if (body.token !== undefined && !given) return reply({ state: "invalid" });
      if (given) await keepClaimToken(given);
      const token = given ?? await readClaimToken();
      if (!token) return reply({ state: "missing" });
      const answer = await billing("guest-claim-preview", { token }, null);
      return reply(await answer.json(), answer.status);
    }
    if (step === "claim") {
      if (Object.keys(body).length) return reply({ error: "input" }, 400);
      const userId = (await auth()).userId;
      if (!userId) return reply({ error: "sign-in" }, 401);
      const token = await readClaimToken();
      if (!token) return reply({ error: "invalid-claim-link" }, 400);
      const answer = await billing("guest-claim", { token }, userId);
      const result = await answer.json() as { state?: string; error?: string };
      if (answer.ok && (result.state === "claimed" || result.state === "already-claimed")) await forgetClaimToken();
      return reply(result, answer.status);
    }
    if (step === "resend") {
      if (Object.keys(body).length !== 1 || typeof body.email !== "string" || body.email.length > 254) return reply({ error: "input" }, 400);
      const answer = await billing("guest-resend", { email: body.email }, null);
      return reply(answer.ok ? { ok: true } : await answer.json(), answer.status);
    }
    return reply({ error: "not-found" }, 404);
  } catch { return reply({ error: "billing-unavailable" }, 503); }
}

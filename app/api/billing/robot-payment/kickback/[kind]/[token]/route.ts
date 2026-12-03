import { kickbackRoute } from "@/lib/membership/card-kickback-route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Same as ../route.ts, with the optional ROBOT_PAYMENT_KICKBACK_TOKEN as the last path segment.
export async function GET(request: Request, context: { params: Promise<{ kind: string; token: string }> }) {
  const { kind, token } = await context.params;
  return kickbackRoute(request, kind, token);
}

import { kickbackRoute } from "@/lib/membership/card-kickback-route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 決済結果通知URL: https://techphase.app/api/billing/robot-payment/kickback/payment
// 自動課金結果通知URL: https://techphase.app/api/billing/robot-payment/kickback/auto
export async function GET(request: Request, context: { params: Promise<{ kind: string }> }) {
  return kickbackRoute(request, (await context.params).kind, null);
}

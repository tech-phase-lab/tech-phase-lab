import { buyerListResponse } from "@/lib/membership/buyer-list-route";
import { validSyncToken } from "@/lib/membership/sync-auth";
export const dynamic = "force-dynamic";
/** The owner's 「Tech Phase PRO 購入者」 sheet tab (scripts/membership/google-sheets.gs). MEMBER_SHEET_SYNC_TOKEN only. */
export async function GET(request: Request) {
  if (!validSyncToken(request.headers.get("authorization"), process.env.MEMBER_SHEET_SYNC_TOKEN)) return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "private, no-store" } });
  return buyerListResponse(request, "pro");
}

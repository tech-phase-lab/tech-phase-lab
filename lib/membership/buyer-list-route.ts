import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { fetchProBuyerList } from "@/services/tech-phase-billing/live-transport.mjs";
import { buyerList, buyerRows, completeList, fetchResoluteBuyerList, memberDirectory, memberIds, type ServiceRow } from "./buyer-list";
import { validSyncToken } from "./sync-auth";

/** GET handler shared by /api/research/member/buyers/{pro,resolute}. MEMBER_SHEET_SYNC_TOKEN only; 503 unless the whole list came. */
export async function buyerListResponse(request: Request, list: "pro" | "resolute"): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  if (!validSyncToken(request.headers.get("authorization"), process.env.MEMBER_SHEET_SYNC_TOKEN)) return new Response("Unauthorized", { status: 401, headers });
  try {
    const rows: ServiceRow[] = list === "pro" ? completeList(await fetchProBuyerList(process.env)) : await fetchResoluteBuyerList(process.env);
    const client = await clerkClient();
    const directory = await memberDirectory(client.users, memberIds(rows));
    return Response.json(buyerList(buyerRows(rows, directory, list)), { headers });
  } catch {
    return new Response("Buyer list unavailable", { status: 503, headers });
  }
}

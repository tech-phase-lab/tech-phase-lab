import { isOwnerAccount } from "./entitlements.ts";

/**
 * Buyer lists for the owner's private Google spreadsheet (owner, Dec 10; scripts/membership/google-sheets.gs):
 *   「Tech Phase PRO 購入者」 ← GET /api/research/member/buyers/pro       (billing service, services/tech-phase-billing/buyer-list.mjs)
 *   「RESOLUTE 購入者」       ← GET /api/research/member/buyers/resolute  (resolute-api, services/resolute-api/buyer-list.mjs)
 * Both are protected by MEMBER_SHEET_SYNC_TOKEN (the same token as the member sync). The services send members by Clerk user id
 * only; e-mail and name (Clerk first/last name) are added here from the production Clerk instance. Guests have no name; a guest
 * card buyer's e-mail is the one typed on ROBOT PAYMENT's form. The owner accounts are labelled 運営 (their own test purchases).
 * Only the fields below reach the sheet: never card data or provider ids.
 */
export type ServiceRow = {
  orderId?: unknown; memberId?: unknown; email?: unknown; purchasedAt?: unknown; plan?: unknown; method?: unknown;
  status?: unknown; accessUntil?: unknown; autoRenewal?: unknown;
};
export type Directory = Map<string, { email: string; name: string }>;
export type BuyerRow = {
  id: string; purchasedAt: string | null; plan: string; method: string; email: string; name: string; status: string;
  kind: "運営" | "会員" | "ゲスト" | "会員（退会済み）"; memberId: string; accessUntil: string | null; autoRenewal: string;
};
export type BuyerList = { version: 1; complete: true; total: number; generatedAt: string; rows: BuyerRow[] };

const MEMBER = /^user_[A-Za-z0-9]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = (value: unknown, max = 120) => typeof value === "string" ? value.slice(0, max) : "";
const time = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

/** A service answer is used only when it is the complete list (the sheet then replaces its tab; a partial list never does). */
export function completeList(body: unknown): ServiceRow[] {
  const list = body as { version?: unknown; complete?: unknown; total?: unknown; rows?: unknown } | null;
  if (!list || list.version !== 1 || list.complete !== true || !Array.isArray(list.rows) || list.rows.length !== list.total) throw new Error("Incomplete buyer list");
  return list.rows as ServiceRow[];
}

export function memberIds(rows: ServiceRow[]): string[] {
  return [...new Set(rows.map(row => row.memberId).filter((id): id is string => typeof id === "string" && MEMBER.test(id)))];
}

export function buyerRows(rows: ServiceRow[], directory: Directory, prefix: "pro" | "resolute"): BuyerRow[] {
  return rows.map((row, index) => {
    const memberId = typeof row.memberId === "string" && MEMBER.test(row.memberId) ? row.memberId : "";
    const member = memberId ? directory.get(memberId) : undefined;
    const kind: BuyerRow["kind"] = !memberId ? "ゲスト" : isOwnerAccount(memberId) ? "運営" : member ? "会員" : "会員（退会済み）";
    const orderId = typeof row.orderId === "string" && UUID.test(row.orderId) ? row.orderId : "";
    return {
      // PRO: one contract per row, several per member over time, so the row number keeps the id unique.
      id: orderId ? `${prefix}:${orderId}` : `${prefix}:${memberId || "guest"}:${index + 1}`,
      purchasedAt: time(row.purchasedAt),
      plan: text(row.plan),
      method: text(row.method, 20),
      // Members: Clerk's primary address. Guests: the address they typed on the card form (bank / PayPal guests have none here).
      email: memberId ? member?.email ?? "" : text(row.email, 254),
      name: memberId ? member?.name ?? "" : "",
      status: text(row.status),
      kind,
      memberId,
      accessUntil: time(row.accessUntil),
      autoRenewal: text(row.autoRenewal, 40),
    };
  });
}

export function buyerList(rows: BuyerRow[], now = Date.now()): BuyerList {
  return { version: 1, complete: true, total: rows.length, generatedAt: new Date(now).toISOString(), rows };
}

type ClerkUsers = {
  getUserList(params: { userId: string[]; limit: number }): Promise<{ data: Array<{
    id: string; firstName: string | null; lastName: string | null; primaryEmailAddressId: string | null;
    emailAddresses: Array<{ id: string; emailAddress: string }>;
  }> }>;
};
/** E-mail and name for the given members, 100 per Clerk call. A member Clerk no longer has is simply absent (deleted account). */
export async function memberDirectory(users: ClerkUsers, ids: string[]): Promise<Directory> {
  const directory: Directory = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const page = await users.getUserList({ userId: ids.slice(i, i + 100), limit: 100 });
    for (const user of page.data) {
      const email = user.emailAddresses.find(item => item.id === user.primaryEmailAddressId)?.emailAddress ?? "";
      directory.set(user.id, { email, name: [user.firstName, user.lastName].filter(Boolean).join(" ") });
    }
  }
  return directory;
}

/** RESOLUTE: the list from resolute-api (RESOLUTE_API_URL) with its own token RESOLUTE_BUYER_LIST_TOKEN. */
export async function fetchResoluteBuyerList(env: Record<string, string | undefined>, fetcher: typeof fetch = fetch): Promise<ServiceRow[]> {
  const base = env.RESOLUTE_API_URL, token = env.RESOLUTE_BUYER_LIST_TOKEN;
  if (!base || !token || token.length < 43) throw new Error("RESOLUTE buyer list unavailable");
  const url = new URL("/internal/v1/buyers", base);
  if (url.protocol !== "https:") throw new Error("RESOLUTE buyer list unavailable");
  const response = await fetcher(url, { method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${token}` } });
  if (response.status !== 200) throw new Error("RESOLUTE buyer list unavailable");
  return completeList(await response.json());
}

import { RESOLUTE_PRODUCT_ID, type EntitlementView } from "./entitlements.ts";

const statuses = new Set(["missing", "scheduled", "active", "expired", "revoked"]);
function validDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}
function validView(value: unknown, kind: "use" | "alerts"): value is EntitlementView {
  if (!value || typeof value !== "object") return false;
  const v = value as EntitlementView;
  if (!statuses.has(v.status)) return false;
  if (v.status === "missing") return v.startsAt === null && v.expiresAt === null;
  return validDate(v.startsAt) && (kind === "use" ? v.expiresAt === null
    : validDate(v.expiresAt) && Date.parse(v.expiresAt) > Date.parse(v.startsAt));
}
export function validateSnapshot(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("Invalid entitlement response");
  const v = value as { productId: string; asOf: string; use: EntitlementView;
    alerts: EntitlementView; canUseTools: boolean; canReceiveNotifications: boolean; accessBasis?:unknown };
  if(v.accessBasis === 'owner') {
    if(v.productId!==RESOLUTE_PRODUCT_ID||!validDate(v.asOf)||v.canUseTools!==true||v.canReceiveNotifications!==true||
      ![v.use,v.alerts].every(view=>view?.status==='owner'&&view.startsAt===null&&view.expiresAt===null))
      throw new Error('Invalid owner access response');
    return {productId:v.productId,asOf:v.asOf,accessBasis:'owner' as const,
      use:{status:'owner' as const,startsAt:null,expiresAt:null},alerts:{status:'owner' as const,startsAt:null,expiresAt:null},
      canUseTools:true,canReceiveNotifications:true};
  }
  // HQ audit account (owner, Nov 30): a member's active use and alert rights, with no purchase dates (owner-access.ts).
  if(v.accessBasis === 'hq_audit') {
    if(v.productId!==RESOLUTE_PRODUCT_ID||!validDate(v.asOf)||v.canUseTools!==true||v.canReceiveNotifications!==true||
      ![v.use,v.alerts].every(view=>view?.status==='active'&&view.startsAt===null&&view.expiresAt===null))
      throw new Error('Invalid HQ audit access response');
    return {productId:v.productId,asOf:v.asOf,accessBasis:'hq_audit' as const,
      use:{status:'active' as const,startsAt:null,expiresAt:null},alerts:{status:'active' as const,startsAt:null,expiresAt:null},
      canUseTools:true,canReceiveNotifications:true};
  }
  if(v.accessBasis!==undefined)throw new Error('Invalid access basis');
  if (v.productId !== RESOLUTE_PRODUCT_ID || !validDate(v.asOf) ||
      !validView(v.use, "use") || !validView(v.alerts, "alerts") ||
      v.canUseTools !== (v.use.status === "active") ||
      v.canReceiveNotifications !== (v.use.status === "active" && v.alerts.status === "active")) {
    throw new Error("Invalid entitlement response");
  }
  return { productId: v.productId, asOf: v.asOf, use: {
    status: v.use.status, startsAt: v.use.startsAt, expiresAt: v.use.expiresAt }, alerts: {
    status: v.alerts.status, startsAt: v.alerts.startsAt, expiresAt: v.alerts.expiresAt },
    canUseTools: v.canUseTools, canReceiveNotifications: v.canReceiveNotifications };
}
export class ResoluteRateLimited extends Error {}
/** Authentication passed upstream, but the owner session did not satisfy its MFA gate. */
export class ResoluteOwnerMfaRequired extends Error {}

export async function fetchResoluteEntitlements(token: string, base: string | undefined,
  secret: string | undefined, request: typeof fetch = fetch) {
  if (!base || !secret || secret.length < 43 || !token || token.length > 16384) {
    throw new Error("RESOLUTE connection unavailable");
  }
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.pathname !== "/" || !url.hostname.endsWith(".up.railway.app")) {
    throw new Error("Invalid RESOLUTE endpoint");
  }
  url.pathname = "/internal/v1/entitlements";
  const deadline = Date.now() + 20000;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await request(url, { method: "GET", cache: "no-store", redirect: "error",
        headers: { Authorization: `Bearer ${token}`, "X-Resolute-Service-Token": secret,
          Accept: "application/json" },
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
    } catch {
      if (attempt === 0 && Date.now() < deadline) continue;
      throw new Error("RESOLUTE connection unavailable");
    }
    if (res.status === 403) { await res.body?.cancel(); throw new ResoluteOwnerMfaRequired(); }
    if (res.status === 429) { await res.body?.cancel(); throw new ResoluteRateLimited(); }
    if ((res.status === 502 || res.status === 503) && attempt === 0 && Date.now() < deadline) {
      await res.body?.cancel(); continue;
    }
    if (!res.ok || !res.headers.get("content-type")?.startsWith("application/json")) {
      await res.body?.cancel(); throw new Error("RESOLUTE connection unavailable");
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("Missing entitlement response");
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 8192) throw new Error("Oversize entitlement response");
        chunks.push(value);
      }
    } catch { await reader.cancel(); throw new Error("Invalid entitlement response"); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return validateSnapshot(JSON.parse(new TextDecoder().decode(bytes)));
  }
  throw new Error("RESOLUTE connection unavailable");
}

import "server-only";
// Production wiring for self-service deletion (lib/account/self-deletion.ts): the existing billing service calls, the
// existing RESOLUTE automatic-renewal path, the research monitor, Clerk and the confirmation mail.
import { auth, clerkClient } from "@clerk/nextjs/server";
import { liveTransportConfig } from "@/services/tech-phase-billing/live-transport.mjs";
import { bounded } from "@/services/tech-phase-billing/transport.mjs";
import { readDeletionCheck } from "./deletion";
import { monitorConfigured, requestMonitorErasure } from "./member-erasure";
import { deletionMailConfig, sendDeletionMail } from "./deletion-mail";
import type { DeletionPorts, RenewalState } from "./self-deletion";

const RENEWAL_STATES = new Set(["active", "stopped", "failed", "ended", "review"]);

async function readJson(response: Response, limit: number) {
  if (!response.headers.get("content-type")?.startsWith("application/json")) { await response.body?.cancel(); return null; }
  try { return JSON.parse((await bounded(response.body, limit, "UPSTREAM_BODY_LIMIT"))?.toString("utf8") || "null"); } catch { return null; }
}

function billing(userId: string) {
  const config = liveTransportConfig(process.env);
  const headers = { Authorization: `Bearer ${config.token}`, "X-Tech-Phase-User": userId, Origin: config.origin };
  return { url: (action: string) => `${config.url}/live/${action}`, headers };
}

/** The RESOLUTE API's live-payments auto-renewal endpoint, called the same way app/api/resolute/live-payments does. */
async function resolute(method: "GET" | "POST", body?: unknown) {
  const base = process.env.RESOLUTE_API_URL, secret = process.env.RESOLUTE_API_SERVICE_TOKEN;
  if (!base || !secret || secret.length < 43) throw Error("unavailable");
  const url = new URL(base);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".up.railway.app") || url.port || url.username ||
      url.password || url.pathname !== "/" || url.search || url.hash) throw Error("unavailable");
  url.pathname = "/internal/v1/live-payments/auto-renewal";
  const token = await (await auth()).getToken();
  if (!token) throw Error("unavailable");
  return fetch(url, { method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${token}`, "X-Resolute-Service-Token": secret, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

export function deletionPorts(userId: string): DeletionPorts {
  const env = process.env as Record<string, string | undefined>;
  const mail = deletionMailConfig(env);
  return {
    env,
    contract: () => readDeletionCheck(userId),
    async proSubscription() {
      const live = billing(userId);
      const response = await fetch(live.url("status"), { headers: live.headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(25000) });
      const value = response.ok ? await readJson(response, 16384) : (await response.body?.cancel(), null);
      const sub = value?.subscription;
      return sub && typeof sub.id === "string" && typeof sub.state === "string" ? { id: sub.id, state: sub.state } : null;
    },
    async cancelPro(id) {
      const live = billing(userId);
      const response = await fetch(live.url("cancel"), { method: "POST", headers: { ...live.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ id }), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(55000) });
      const value = await readJson(response, 4096);
      return response.ok && value?.status === "cancelled";
    },
    async resoluteRenewal(): Promise<RenewalState> {
      try {
        const response = await resolute("GET");
        const value = await readJson(response, 4096);
        // No renewal feature on the RESOLUTE side means there is no plan that could charge.
        if (response.status === 404 && value?.error === "AUTO_RENEWAL_UNAVAILABLE") return "none";
        if (!response.ok || !value || value.sandbox !== false) return "unverified";
        if (value.state === null || value.state === undefined) return "none";
        return RENEWAL_STATES.has(value.state) ? value.state : "unverified";
      } catch { return "unverified"; }
    },
    async stopResoluteRenewal() {
      const response = await resolute("POST", { enabled: false });
      const value = await readJson(response, 4096);
      return response.ok && value?.enabled === false;
    },
    eraseMonitor: () => requestMonitorErasure(env, userId, fetch, "self-service"),
    monitorConfigured: () => monitorConfigured(env),
    async primaryEmail() {
      const user = await (await clerkClient()).users.getUser(userId);
      const primary = user.emailAddresses.find(e => e.id === user.primaryEmailAddressId && e.verification?.status === "verified");
      return primary?.emailAddress ?? null;
    },
    async deleteIdentity() {
      try { await (await clerkClient()).users.deleteUser(userId); return "deleted"; }
      catch (error) {
        // A repeated request after a deletion that already went through.
        if ((error as { status?: unknown })?.status === 404) return "already-deleted";
        throw error;
      }
    },
    sendConfirmation: mail ? (to: string) => sendDeletionMail(mail, to) : null,
    log: line => console.info(JSON.stringify(line)),
  };
}

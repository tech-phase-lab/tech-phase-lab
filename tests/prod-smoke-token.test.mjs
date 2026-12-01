// Dec 2: scripts/prod-smoke.mjs renewed the member's Clerk session token once, at the start. The token lasts 60 s, so the RESOLUTE checks
// at the end of the list (about a minute later) were sent with an expired token and failed (entitlements 503, risk and notification
// settings 401) while a member's page, which renews the token about every 50 s, succeeded. The smoke now renews before a request when
// the token is older than 40 s. No network: Clerk is a stub.
import assert from "node:assert/strict";
import test from "node:test";
import { memberCookies, TOKEN_RENEW_AFTER_MS } from "../scripts/prod-smoke.mjs";

const jwtWithSid = sid => `x.${Buffer.from(JSON.stringify({ sid })).toString("base64url")}.y`;
const state = {
  cookies: [
    { name: "__client", domain: ".clerk.techphase.app", value: "client-cookie" },
    { name: "__session", domain: "techphase.app", value: jwtWithSid("sess_1") },
    { name: "__client_uat", domain: "techphase.app", value: "1700000000" },
    { name: "__session", domain: "other.example", value: "not-sent" },
  ],
};

function clerk() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ jwt: `jwt-${calls.length}` }) };
  };
  return { calls, fetchImpl };
}

test("a member request renews the session token once it is older than 40 seconds", async () => {
  const { calls, fetchImpl } = clerk();
  let clock = 1_000_000;
  const cookie = memberCookies(state, { base: "https://techphase.app", fetchImpl, now: () => clock });
  assert.equal(TOKEN_RENEW_AFTER_MS, 40_000);
  assert.equal(await cookie(), "__session=jwt-1; __client_uat=1700000000");
  clock += 39_000;
  assert.equal(await cookie(), "__session=jwt-1; __client_uat=1700000000"); // still fresh: no new request to Clerk
  assert.equal(calls.length, 1);
  clock += 2_000; // 41 s: the RESOLUTE checks at the end of the list get a new token
  assert.equal(await cookie(), "__session=jwt-2; __client_uat=1700000000");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://clerk.techphase.app/v1/client/sessions/sess_1/tokens");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Cookie, "__client=client-cookie");
});

test("a state without a Clerk sign-in is refused before any request", () => {
  const { calls, fetchImpl } = clerk();
  assert.throws(() => memberCookies({ cookies: [] }, { fetchImpl }), /no Clerk sign-in/);
  assert.equal(calls.length, 0);
});

test("a refused renewal is reported without the token", async () => {
  const cookie = memberCookies(state, { base: "https://techphase.app", fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
  await assert.rejects(cookie(), /Clerk did not renew the session \(HTTP 401\)/);
});

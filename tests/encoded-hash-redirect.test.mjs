import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodedHashRedirect } from "../lib/research/encoded-hash-redirect.ts";

// Owner, Dec 15: after signing in, `/research%23research-main` (an encoded `#`) showed the 404 screen.
test("an encoded hash in the path goes to the decoded address", () => {
  assert.equal(encodedHashRedirect("/research%23research-main"), "/research#research-main");
  assert.equal(encodedHashRedirect("/research%23tech-phase-pro"), "/research#tech-phase-pro");
  assert.equal(encodedHashRedirect("/research/account%23/sso-callback"), "/research/account#/sso-callback");
  assert.equal(encodedHashRedirect("/research%2323"), "/research#23");
  assert.equal(encodedHashRedirect("/research%23"), "/research");
  assert.equal(encodedHashRedirect("/research/watchlist%23a", "?x=1"), "/research/watchlist?x=1#a");
  assert.equal(encodedHashRedirect("%23top"), "/#top");
});

test("ordinary paths, and paths that would leave the site, are left alone", () => {
  for (const path of ["/research", "/research/account", "/research/companies/NVDA", "/resolute/wall"]) assert.equal(encodedHashRedirect(path), null);
  assert.equal(encodedHashRedirect("//evil.example%23x"), null);
});

test("the proxy runs the redirect first and its matcher covers encoded-hash paths", () => {
  const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /const decoded = encodedHashRedirect\(request\.nextUrl\.pathname, request\.nextUrl\.search\);\n\s+if \(decoded\) return NextResponse\.redirect\(new URL\(decoded, request\.url\), 308\);/);
  assert.ok(proxy.indexOf("encodedHashRedirect(request") < proxy.indexOf('pathname === "/research/pro"'));
  assert.match(proxy, /matcher: \["\/\(\.\*%23\.\*\)"/);
});

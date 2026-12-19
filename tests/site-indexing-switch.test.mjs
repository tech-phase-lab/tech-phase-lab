// Launch indexing switch (owner order, Dec 11): SITE_INDEXING=public makes the public pages indexable; unset keeps today exactly.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  PRIVATE_NOINDEX_WHEN_ON_PATHS, PUBLIC_INDEXABLE_PATHS, apiNoindexHeaders, privatePageRobots, publicPageRobots, robotsDisallow, siteIndexingOn,
} from "../lib/site-indexing.ts";

const require = createRequire(import.meta.url);
const { resolveRobots: resolveMetaRobots } = require("next/dist/lib/metadata/resolvers/resolve-basics.js");
const { resolveRobots: robotsTxt } = require("next/dist/build/webpack/loaders/metadata/resolve-route-data.js");

const OFF = [{}, { SITE_INDEXING: "" }, { SITE_INDEXING: "off" }, { SITE_INDEXING: "PUBLIC " }, { SITE_INDEXING: "1" }, { SITE_INDEXING: "true" }];
const ON = { SITE_INDEXING: "public" };
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** robots.txt as production serves it before the launch (checked on techphase.app/robots.txt, Dec 11). */
const ROBOTS_TXT_TODAY = "User-Agent: *\nAllow: /\nDisallow: /api/\nDisallow: /research/review\nDisallow: /research/editorial\nDisallow: /research/questions\nDisallow: /research/intake\n\n";
const robotsFile = env => robotsTxt({ rules: { userAgent: "*", allow: "/", disallow: robotsDisallow(env) } });

/** URL path -> app file, for the route files (page/layout) whose robots metadata the switch decides. */
const PUBLIC_FILES = {
  "/research": "app/research/page.tsx",
  "/resolute/lp": "app/resolute/lp/page.tsx",
  "/resolute/lp/en": "app/resolute/lp/en/page.tsx",
  "/research/stocks": "app/research/stocks/page.tsx",
  "/research/quote/[ticker]": "app/research/quote/[ticker]/page.tsx",
  "/research/calendar": "app/research/calendar/page.tsx",
  "/research/capital-map": "app/research/capital-map/page.tsx",
  "/terms": "app/terms/page.tsx",
  "/privacy": "app/privacy/page.tsx",
  "/commerce": "app/commerce/page.tsx",
};
const PRIVATE_FILES = {
  "/research/account": "app/research/account/page.tsx",
  "/research/account/billing": "app/research/account/billing/page.tsx",
  "/research/account/cancel": "app/research/account/cancel/page.tsx",
  "/research/account/delivery": "app/research/account/delivery/page.tsx",
  "/research/account/members": "app/research/account/members/page.tsx",
  "/research/account/security": "app/research/account/security/page.tsx",
  "/research/account/sign-up": "app/research/account/sign-up/page.tsx",
  "/research/notifications": "app/research/notifications/layout.tsx",
  "/research/compare": "app/research/compare/page.tsx",
  "/research/themes": "app/research/themes/page.tsx",
};

function routeFiles(dir = "app") {
  const out = [];
  for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    const rel = join(dir, name);
    if (rel === join("app", "api")) continue;
    if (statSync(new URL(`../${rel}`, import.meta.url)).isDirectory()) out.push(...routeFiles(rel));
    else if (/^(page|layout)\.tsx$/.test(name)) out.push(rel);
  }
  return out;
}

test("only SITE_INDEXING=public turns the switch on", () => {
  for (const env of OFF) assert.equal(siteIndexingOn(env), false, JSON.stringify(env));
  assert.equal(siteIndexingOn(ON), true);
});

test("switch off: robots.txt is byte-for-byte today's file, no API header is added, private pages get nothing added", () => {
  for (const env of OFF) {
    assert.equal(robotsFile(env), ROBOTS_TXT_TODAY);
    assert.deepEqual(apiNoindexHeaders(env), []);
    assert.deepEqual(privatePageRobots(env), {});
  }
});

test("switch off: public pages render exactly today's <meta name=\"robots\" content=\"noindex, nofollow\">", () => {
  for (const env of OFF) {
    assert.deepEqual(publicPageRobots(env), { index: false, follow: false });
    assert.deepEqual(resolveMetaRobots(publicPageRobots(env)), resolveMetaRobots({ index: false, follow: false }));
    assert.equal(resolveMetaRobots(publicPageRobots(env)).basic, "noindex, nofollow");
  }
});

test("switch on: public pages index, follow; private pages noindex, nofollow; APIs X-Robots-Tag noindex", () => {
  assert.equal(resolveMetaRobots(publicPageRobots(ON)).basic, "index, follow");
  assert.equal(resolveMetaRobots(privatePageRobots(ON).robots).basic, "noindex, nofollow");
  assert.deepEqual(apiNoindexHeaders(ON), [{ source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }]);
});

test("switch on: robots.txt allows / and disallows the APIs, operator, member and post-purchase screens, never a public page", () => {
  const text = robotsFile(ON);
  assert.equal(text, [
    "User-Agent: *", "Allow: /",
    ...["/api/", "/research/review", "/research/editorial", "/research/questions", "/research/intake", "/research/inbox-key", "/research/write",
      "/research/account", "/research/pro/thanks", "/research/watchlist", "/research/portfolio", "/research/notebook", "/research/notifications",
      "/resolute/news/owner", "/resolute/rizel-admin", "/resolute/review", "/resolute/notification-preview", "/resolute/recovery-check",
      "/resolute/ai-check", "/resolute/thanks", "/resolute/receive", "/resolute/bank", "/resolute/checkout", "/resolute/settings"].map(p => `Disallow: ${p}`),
    "", ""].join("\n"));
  const disallow = robotsDisallow(ON);
  for (const path of PUBLIC_INDEXABLE_PATHS) {
    const url = path.replace("[ticker]", "NVDA");
    assert.ok(!disallow.some(rule => url.startsWith(rule)), `${url} must stay crawlable`);
  }
  for (const url of ["/research/news", "/research/notes", "/research/market", "/research/faq"]) assert.ok(!disallow.some(rule => url.startsWith(rule)), url);
});

test("app/robots.ts reads the switch and adds no sitemap", () => {
  const source = read("app/robots.ts");
  assert.match(source, /disallow: robotsDisallow\(\),/);
  assert.match(source, /allow: "\/"/);
  assert.doesNotMatch(source, /^\s*sitemap:/m);
  assert.match(read("next.config.ts"), /\.\.\.apiNoindexHeaders\(\)/);
});

test("exactly the classified public pages use publicPageRobots and the classified private pages privatePageRobots", () => {
  assert.deepEqual(Object.keys(PUBLIC_FILES), [...PUBLIC_INDEXABLE_PATHS]);
  assert.deepEqual(Object.keys(PRIVATE_FILES), [...PRIVATE_NOINDEX_WHEN_ON_PATHS]);
  const pub = new Set(Object.values(PUBLIC_FILES));
  const priv = new Set(Object.values(PRIVATE_FILES));
  for (const file of routeFiles()) {
    const source = read(file);
    if (pub.has(file)) {
      assert.match(source, /robots: publicPageRobots\(\)/, file);
      assert.doesNotMatch(source, /index: ?false/, file);
    } else assert.doesNotMatch(source, /publicPageRobots/, file);
    if (priv.has(file)) assert.match(source, /\.\.\.privatePageRobots\(\)/, file);
    else assert.doesNotMatch(source, /privatePageRobots/, file);
  }
  for (const file of [...pub, ...priv]) assert.ok(routeFiles().includes(file), file);
});

test("every other page that was noindex keeps its literal noindex in both states (member, PRO, operator, post-purchase)", () => {
  const stillNoindex = [
    "app/research/watchlist/page.tsx", "app/research/portfolio/page.tsx", "app/research/notebook/page.tsx", "app/research/pro/thanks/page.tsx",
    "app/research/review/page.tsx", "app/research/editorial/page.tsx", "app/research/questions/page.tsx", "app/research/intake/page.tsx",
    "app/research/inbox-key/page.tsx", "app/research/write/page.tsx", "app/research/companies/page.tsx", "app/research/companies/[ticker]/page.tsx",
    "app/research/themes/[id]/page.tsx", "app/research/treasure-hunt/page.tsx", "app/research/whales/page.tsx", "app/research/radar/page.tsx",
    "app/research/weekly/page.tsx", "app/research/qa/page.tsx", "app/research/qa/answered/page.tsx", "app/research/capital-map/sample/page.tsx",
    "app/resolute/(entry)/page.tsx", "app/resolute/news/owner/page.tsx", "app/resolute/rizel-admin/page.tsx", "app/resolute/thanks/page.tsx",
    "app/resolute/receive/page.tsx", "app/resolute/bank/page.tsx", "app/resolute/checkout/page.tsx", "app/resolute/checkout/setup/page.tsx",
    "app/resolute/settings/page.tsx", "app/resolute/review/page.tsx", "app/resolute/news/page.tsx",
  ];
  for (const file of stillNoindex) assert.match(read(file), /robots: ?\{ ?index: ?false, ?follow: ?false ?\}/, file);
});

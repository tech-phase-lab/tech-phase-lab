// Owner, Dec 8: pages that 「無駄に2,3回切り替わりながら立ち上がる」. What the server already knows from cookies (a visitor with no session,
// or this device's remembered PRO/owner display) draws the first HTML in its final form instead of 「会員情報を確認中…」 first; the home
// screen keeps its own start-up; PRO data still comes only from the APIs, which verify membership themselves.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const first = require("../lib/research/member-first-paint.ts");
const later = Date.now() + 3_600_000;
const jar = entries => Object.entries(entries).map(([name, value]) => ({ name, value }));

test("a browser with no session cookie at all is a visitor; any session cookie leaves the page to the client check", () => {
  assert.deepEqual(first.firstMemberView([]), { kind: "visitor" });
  assert.deepEqual(first.firstMemberView(jar({ __client_uat: "0", "tp-lang": "ja" })), { kind: "visitor" });
  assert.equal(first.firstMemberView(jar({ __client_uat: "1765000000" })), null);
  assert.equal(first.firstMemberView(jar({ __client_uat_AbC: "1765000000" })), null);
  assert.equal(first.firstMemberView(jar({ __session: "token" })), null);
  assert.equal(first.firstMemberView(jar({ __session_x1: "token", __client_uat: "0" })), null);
});

test("only an unexpired PRO or owner-account hint is remembered, with the same encoding the pre-paint script writes", () => {
  const pro = { plan: "pro", owner: false, ownerMode: false, ownerAccount: false, accessExpiresAt: later };
  assert.equal(first.encodeMemberHint(pro), `pro.0.0.0.${later}`);
  assert.deepEqual(first.firstMemberView(jar({ "tp-member-hint": first.encodeMemberHint(pro), __client_uat: "1765000000" })), { kind: "remembered", display: pro });
  // The owner account keeps every feature even while its plan reads FREE (owner, Nov 13).
  const owner = { plan: "free", owner: true, ownerMode: true, ownerAccount: true, accessExpiresAt: later };
  assert.deepEqual(first.decodeMemberHint(first.encodeMemberHint(owner)), owner);
  assert.equal(first.decodeMemberHint(`pro.0.0.0.${Date.now() - 1}`), null);
  assert.equal(first.decodeMemberHint(`free.0.0.0.${later}`), null);
  assert.equal(first.decodeMemberHint("pro.0.0.0.abc"), null);
  assert.equal(first.decodeMemberHint(undefined), null);
  // An expired or FREE hint is not a member: with no session the browser is a visitor.
  assert.deepEqual(first.firstMemberView(jar({ "tp-member-hint": `free.0.0.0.${later}` })), { kind: "visitor" });
});

test("the pre-paint hint script mirrors a valid hint into the cookie and clears a stale one", async () => {
  const { memberHintBoot } = await import("../lib/research/member-hint-boot.ts");
  const run = (hint, cookie = "") => {
    const written = [];
    const document = { documentElement: { dataset: {} }, get cookie() { return cookie; }, set cookie(value) { written.push(value); } };
    new Function("localStorage", "document", "location", memberHintBoot)({ getItem: () => hint === undefined ? null : JSON.stringify(hint) }, document, { protocol: "https:" });
    return { written, mark: document.documentElement.dataset.memberHint };
  };
  const pro = run({ plan: "pro", owner: false, ownerMode: false, ownerAccount: false, accessExpiresAt: later });
  assert.equal(pro.mark, "pro");
  assert.equal(pro.written.length, 1);
  assert.match(pro.written[0], new RegExp(`^tp-member-hint=pro\\.0\\.0\\.0\\.${later}; Max-Age=\\d+; Path=/; SameSite=Lax; Secure$`));
  const value = pro.written[0].slice("tp-member-hint=".length, pro.written[0].indexOf(";"));
  assert.equal(first.decodeMemberHint(value)?.plan, "pro");
  const owner = run({ plan: "free", ownerAccount: true, owner: true, ownerMode: false, accessExpiresAt: later });
  assert.equal(owner.mark, "owner");
  assert.match(owner.written[0], /^tp-member-hint=free\.1\.0\.1\./);
  assert.deepEqual(run(undefined).written, []);
  assert.deepEqual(run(undefined, "tp-member-hint=pro.0.0.0.1").written, ["tp-member-hint=; Max-Age=0; Path=/; SameSite=Lax; Secure"]);
});

function loadProvider(pathname) {
  const out = ts.transpileModule(read("app/research/member-display-provider.tsx"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id === "next/navigation" ? { usePathname: () => pathname }
    : id === "./identity-provider" ? { useIdentityRefresh: () => async () => {} }
    : id === "@/lib/research/member-recovery" ? { recoverMember: async () => { throw Error("not called on the server"); } }
    : id === "@/lib/research/member-first-paint" ? first : require(id), mod, mod.exports);
  return mod.exports;
}
function firstPaint(pathname, opening) {
  const provider = loadProvider(pathname);
  const Probe = () => JSON.stringify({ plan: provider.useMemberDisplay(), settled: provider.useMemberSettled(), owner: provider.useOwnerAccount() });
  return JSON.parse(renderToStaticMarkup(createElement(provider.MemberDisplayProvider, { first: opening }, createElement(Probe))).replaceAll("&quot;", "\""));
}

test("the first HTML of a page is drawn signed out for a visitor and as the remembered member, never as FREE for a session", () => {
  assert.deepEqual(firstPaint("/research/themes", { kind: "visitor" }), { plan: null, settled: true, owner: false });
  assert.deepEqual(firstPaint("/research/themes", { kind: "remembered", display: { plan: "pro", owner: false, ownerMode: false, ownerAccount: false, accessExpiresAt: later } }), { plan: "pro", settled: true, owner: false });
  // A session the server cannot verify: unsettled until the client check answers, as before (owner, Oct 10).
  assert.deepEqual(firstPaint("/research/themes", null), { plan: null, settled: false, owner: false });
  assert.deepEqual(firstPaint("/research/themes", undefined), { plan: null, settled: false, owner: false });
});

test("the owner account is drawn with every feature from the first HTML when this device remembers it", () => {
  const owner = { plan: "free", owner: true, ownerMode: false, ownerAccount: true, accessExpiresAt: later };
  assert.deepEqual(firstPaint("/research/compare", { kind: "remembered", display: owner }), { plan: "free", settled: true, owner: true });
});

test("the home screen keeps its own start-up (owner, Dec 8)", () => {
  assert.deepEqual(firstPaint("/research", { kind: "visitor" }), { plan: null, settled: false, owner: false });
  assert.deepEqual(firstPaint("/research", { kind: "remembered", display: { plan: "pro", owner: false, ownerMode: false, ownerAccount: false, accessExpiresAt: later } }), { plan: null, settled: false, owner: false });
  const identity = read("app/research/identity-provider.tsx");
  // The watchlist is drawn signed out from the first HTML too (startup-followup, Dec 9); only the home screen waits for the SDK.
  assert.match(identity, /const \[knownVisitor\] = useState\(\(\) => visitor && pathname !== "\/research"\);/);
  assert.match(identity, /isLoaded \? isSignedIn === true : visitor \? false : null/);
});

test("the research shell and the news first paint read the same cookie verdict", () => {
  const layout = read("app/research/layout.tsx");
  assert.match(layout, /const first = firstMemberView\(cookieStore\.getAll\(\)\);/);
  assert.match(layout, /<ResearchIdentityProvider enabled=\{membershipConfigured\(\)\} visitor=\{first\?\.kind === "visitor"\}><MemberDisplayProvider first=\{first\}>/);
  assert.match(read("lib/research/news-first-paint.ts"), /firstMemberView\(\(await cookies\(\)\)\.getAll\(\)\)\?\.kind === "visitor"/);
  // Clearing the hint (sign-out, a check that finds the reader is not PRO) clears the cookie too.
  assert.match(read("app/research/member-display-provider.tsx"), /writeMemberHintCookie\(hint && \(hint\.plan === "pro" \|\| hint\.ownerAccount === true\)/);
});

test("RESOLUTE: a visitor's tool pages open on the sign-in card and /resolute on the landing page in the first HTML", () => {
  const pages = ["(entry)/page", "tax/page", "morning/page", "thermometer/page", "news/page", "diagnosis/page", "alerts/page", "notebook/page", "simulation/page", "tonight/page", "wall/page"];
  for (const page of pages) assert.match(read(`app/resolute/${page}.tsx`), /import ResoluteIdentity from ["']\.\.?\/server-identity["'];/, page);
  assert.match(read("app/resolute/server-identity.tsx"), /const visitor = !hasSessionCookie\(\(await cookies\(\)\)\.getAll\(\)\);/);
  assert.match(read("app/resolute/identity.tsx"), /<SignedOutProvider value=\{isLoaded \? !sessionId : visitor\}>/);
  const shell = read("app/resolute/tool-shell.tsx");
  assert.match(shell, /recall\("entitlement"\)\?"allowed":signedOut && !reviewing\?"signed-out":"loading"/);
  assert.match(shell, /const checking=!shown && \(access==="loading" \|\| \(!identityReady && access!=="signed-out"\)\);/);
  // The purchase check itself is unchanged: the entitlement API still decides, and a 401 is final only with no session.
  assert.match(shell, /if\(r\.status===401\) \{if\(signedOut \|\| !retryLater\(\)\) \{forget\(\);setAccess\("signed-out"\);\}return;\}/);
  const gate = read("app/resolute/entry-gate.tsx");
  assert.match(gate, /const serverSnapshot = useCallback\(\(\) => visitor \? visitorSnapshot : "", \[visitor\]\);/);
  assert.match(gate, /\{visitor && <script dangerouslySetInnerHTML=\{\{ __html: ownedGuardScript\(BAR_STATE_KEY\) \}\} \/>\}\{landing\}/);
  assert.match(read("app/resolute/(entry)/page.tsx"), /const visitor = !userId && !hasSessionCookie\(\(await cookies\(\)\)\.getAll\(\)\);/);
});

test("RESOLUTE entry: the visitor snapshot is what an empty device reads, and it decides the landing page", async () => {
  const gate = read("app/resolute/entry-gate.tsx");
  assert.match(gate, /export const visitorSnapshot = "\|0\|\|0";/);
  // snapshot(): bar state | signed in | first visit | owner hint, all empty on a device that never used RESOLUTE.
  assert.match(gate, /return `\$\{localStorage\.getItem\(BAR_STATE_KEY\) \?\? ""\}\|\$\{signedInFromCookies\(document\.cookie\) \? "1" : "0"\}\|\$\{localStorage\.getItem\(FIRST_VISIT_KEY\) \?\? ""\}\|\$\{ownerHintNow\(\)\}`;/);
  const { entryDecision } = await import("../lib/resolute/landing-gate.ts");
  const [state, signed, , owner] = "|0||0".split("|");
  assert.equal(entryDecision(state || null, signed === "1", undefined, owner === "1"), "landing");
});

test("relationship map: a lock on screen stays while the map is asked again (no lock → outline → lock)", () => {
  assert.match(read("app/research/stocks/gated-chain-map.tsx"), /setState\(current => current\.kind === "ready" \|\| current\.kind === "locked" \? current : \{ kind: "loading" \}\);/);
});

test("マーケット: the first paint knows the session from the server's time, so the cards do not grow afterwards", () => {
  const out = ts.transpileModule(read("app/research/price/use-minute.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(require, mod, mod.exports);
  const Probe = ({ at }) => `${mod.exports.useMinute(at)}|${mod.exports.useSecond(at)}|${mod.exports.useMinute()}`;
  assert.equal(renderToStaticMarkup(createElement(Probe, { at: 1765000000000 })), "1765000000000|1765000000000|null");
  assert.match(read("app/research/market/page.tsx"), /initialNow=\{requestTime\(\)\}/);
  assert.match(read("app/research/market/screen.tsx"), /<MarketBoard initialSnapshot=\{initialSnapshot\} initialNow=\{initialNow\} initialChoice=\{initialChoice\} initialChart=\{initialChart\} \/>/);
  const board = read("app/research/price/market-board.tsx");
  assert.match(board, /const now = useMinute\(initialNow\);/);
  assert.match(board, /<StatusClock ja=\{ja\} fetchedAt=\{board\.at\} initialNow=\{initialNow\} \/>/);
});

test("membership display changes are transitions, so an answer that lands while the page hydrates never brings back the loading mark", () => {
  const source = read("app/research/member-display-provider.tsx");
  assert.match(source, /const later = <T,>\(set: \(value: T\) => void\) => \(value: T\) => startTransition\(\(\) => set\(value\)\);/);
  assert.match(source, /const setPlan = later\(setPlanNow\), setOwner = later\(setOwnerNow\), setOwnerMode = later\(setOwnerModeNow\), setOwnerAccount = later\(setOwnerAccountNow\);/);
  assert.match(source, /const setSettled = later\(setSettledNow\), setPaymentNotice = later\(setPaymentNoticeNow\);/);
  // Nothing sets the display directly (outside a transition).
  assert.match(source, /const setVerified = later\(setVerifiedNow\);/);
  assert.equal(source.match(/set(Plan|Owner|OwnerMode|OwnerAccount|Settled|PaymentNotice|Verified)Now\(/g)?.length ?? 0, 0);
});

test("lists: a visitor known from the first HTML is not shown an empty list before this device's lists are read", () => {
  const lists = read("app/research/watchlist/use-favorite-lists.ts");
  assert.match(lists, /const raw = useSyncExternalStore\(subscribe, snapshot, \(\) => ""\);/);
  assert.match(lists, /return \{ \.\.\.state, update, error, read: raw !== "" \};/);
  assert.match(lists, /const displayed = status === "guest" && !local\.read \? null : favoriteDisplayDocument\(cloud, status, local\) \?\? earlyLists;/);
});

test("stock page: the first paint has its final tabs and market state", async () => {
  const page = read("app/research/quote/[ticker]/page.tsx");
  assert.match(page, /mapInCompany=\{mapInCompanyFor\(ticker\)\} initialNow=\{requestTime\(\)\}/);
  const detail = read("app/research/price/quote-detail.tsx");
  assert.match(detail, /const mapInCompany = profile === null \? expectedMapInCompany : !!\(profile\.network && profile\.introduction\);/);
  assert.match(detail, /const now = useMinute\(initialNow\);/);
  // The page's lookup by ticker agrees with the profile route's own lookup by CIK for every introduced company.
  const { companyIntroductions, companyIntroductionFor } = await import("../lib/research/company-introductions.ts");
  for (const item of companyIntroductions) for (const ticker of item.tickers) assert.equal(companyIntroductionFor({ cik: item.cik, ticker }), item, ticker);
});

test("注目トピック: the page in its loading state while the server reads the first list, and no empty line before both feeds answer", () => {
  const loading = read("app/research/loading.tsx");
  // ハイテク速報's own screen shows this loader until its list is ready, so it must never be drawn from here (it would draw itself again).
  assert.doesNotMatch(loading, /<NewsScreen|"\.\/news\/screen"/);
  assert.match(loading, /if \(pathname === "\/research\/general-news"\) return <GeneralNewsScreen \/>;/);
  assert.match(read("app/research/news/topics-list.tsx"), /: !data \|\| !wireReady\n\s+\? <div className=\{styles\.placeholder\}/);
});

test("the header logo is in the stylesheet on every page but the home screen", () => {
  assert.match(read("app/research/site-header.tsx"), /\$\{home \? "" : ` \$\{styles\.markInline\}`\}/);
  const css = read("app/research/site-header.module.css");
  const svg = decodeURIComponent(/\.mark\.markInline \{ background-image:url\("data:image\/svg\+xml,([^"]+)"\); \}/.exec(css)[1]).replaceAll("'", "\"");
  assert.equal(svg, read("public/brand/tech-phase-mark.svg").trim());
});

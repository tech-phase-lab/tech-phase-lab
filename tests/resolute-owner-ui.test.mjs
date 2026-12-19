import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("RESOLUTE tells the owner when two-step verification is missing in this sign-in", async () => {
  const shell = await read("../app/resolute/tool-shell.tsx");
  assert.match(shell, /r\.status===403/);
  assert.match(shell, /OWNER_MFA_REQUIRED/);
  assert.match(shell, /access==="mfa"/);
  assert.match(shell, /2段階認証のコード入力が必要です/);
  assert.match(shell, /\/research\/account\/security/);
  // A 403 must never be treated as a granted or purchased state.
  assert.doesNotMatch(shell, /r\.status===403[^}]*setAccess\("allowed"\)/);
});

test("switching the owner view forgets the remembered RESOLUTE answer and asks again", async () => {
  const view = await read("../app/research/account/account-view.tsx");
  assert.match(view, /removeItem\("tech-phase:resolute-bar-state:v1"\)/);
  assert.match(view, /dispatchEvent\(new Event\("tech-phase:resolute-bar"\)\)/);
});

test("the owner opens the RESOLUTE home directly, without the first-time quiz", async () => {
  const gate = await read("../app/resolute/entry-gate.tsx");
  assert.match(gate, /accessBasis === "owner" && body\.canUseTools === true/);
  assert.match(gate, /FIRST_VISIT_KEY, "1"/);
});

test("RESOLUTE tool pages and both landing pages open at the very top", async () => {
  const hook = await read("../app/resolute/use-open-at-top.ts");
  assert.match(hook, /scrollRestoration="manual"/);
  assert.match(hook, /window\.scrollTo\(0,0\)/);
  assert.match(await read("../app/resolute/tool-shell.tsx"), /useOpenAtTop\(\)/);
  assert.match(await read("../app/resolute/lp/landing.tsx"), /<OpenAtTop \/>/);
  assert.match(await read("../app/resolute/lp/landing-en.tsx"), /<OpenAtTop \/>/);
});

test("the RESOLUTE bar is drawn inside the bottom menu's fixed dock, 8px above it, with no viewport math (Safari, Nov 17)", async () => {
  const bar = await read("../app/research/resolute-bar.tsx");
  // Portalled into the dock's slot instead of being a second fixed element lifted by measuring the menu.
  assert.match(bar, /import \{ createPortal \} from "react-dom";/);
  // The slot is followed through the store the menu registers it in (never looked up once; Nov 18 cold-start fix).
  assert.match(bar, /useSyncExternalStore\(subscribeResoluteSlot, resoluteSlot, noResoluteSlot\)/);
  assert.doesNotMatch(bar, /querySelector<HTMLElement>\("\[data-resolute-slot\]"\)/);
  assert.match(bar, /return createPortal\(<aside ref=\{bar\}/);
  assert.match(bar, /<\/aside>, host\);/);
  assert.match(bar, /if \(!shown \|\| !host\) return null;/);
  assert.doesNotMatch(bar, /visualViewport|setLift|bottom: lift/);
  // The notch is still cut around the Search button and measured again when the dock changes size or the page returns.
  assert.match(bar, /\[data-tab\] \[data-orb\]/);
  assert.match(bar, /addEventListener\("pageshow", place\)/);
  assert.match(bar, /ResizeObserver/);
  assert.match(bar, /\[60, 250, 700, 1500, 3000\]/);
  // "×" still hides it for seven days.
  assert.match(bar, /localStorage\.setItem\(BAR_DISMISS_KEY, String\(Date\.now\(\)\)\)/);

  const nav = await read("../app/research/bottom-nav.tsx");
  const dock = nav.indexOf("styles.dock"), slot = nav.indexOf('<div ref={registerResoluteSlot} data-resolute-slot="" className={styles.slot} />'), menu = nav.indexOf("<nav ref={bar}");
  assert.ok(dock > 0 && slot > dock && menu > slot, "the slot is inside the dock, before the menu");

  const css = await read("../app/research/resolute-bar.module.css");
  assert.match(css, /\.bar \{ position:absolute; z-index:0; left:var\(--resolute-left,0px\); right:var\(--resolute-right,0px\); bottom:calc\(100% \+ 8px\);/);
  assert.doesNotMatch(css, /position:fixed/);
  const navCss = await read("../app/research/bottom-nav.module.css");
  assert.match(navCss, /\.slot \{ display:contents; \}/);
  assert.match(navCss, /\.browser \{ --resolute-left:max\(12px, env\(safe-area-inset-left\)\); --resolute-right:max\(12px, env\(safe-area-inset-right\)\); \}/);
  // Room under the page for the bar, so the last rows are never hidden behind it.
  assert.match(await read("../app/research/research.module.css"), /:global\(html\[data-resolute-bar\]\) \.app \{ padding-bottom:calc\(158px \+ env\(safe-area-inset-bottom\)\); \}/);
});

test("the owner can open the security page to set up two-step verification when it is not on", async () => {
  const view = await read("../app/research/account/account-view.tsx");
  assert.match(view, /owner && twoFactor === true \? row\(I\.shield/);
  assert.match(view, /row\(I\.shield, t\("2段階認証", "Two-step verification"\), \{ href: "\/research\/account\/security", value: twoValue \}\)/);
});

test("every Clerk screen shares one appearance with readable inputs and one-line buttons", async () => {
  const look = await read("../lib/clerk-appearance.ts");
  assert.match(look, /otpCodeFieldInput: \{ color: text/);
  assert.match(look, /formFieldInput: \{ color: text/);
  assert.match(look, /whiteSpace: "nowrap"/);
  assert.match(look, /profileSection__danger: \{ display: "none" \}/);
  assert.match(look, /navbar: \{ "& h1": \{ whiteSpace: "nowrap" \} \}/, "the account screen's side title stays one word on one line");
  assert.match(await read("../app/research/identity-provider.tsx"), /appearance=\{clerkAppearance\}/);
  for (const path of ["../app/resolute/(entry)/page.tsx", "../app/resolute/checkout/page.tsx", "../app/resolute/settings/page.tsx"]) {
    assert.match(await read(path), /<ClerkProvider appearance=\{clerkAppearance\}/, path);
  }
});

test("members without two-step verification are invited to turn it on, and can close the invitation", async () => {
  const view = await read("../app/research/account/account-view.tsx");
  assert.match(view, /!owner && twoFactor === false && nudge === "shown"/);
  assert.match(view, /href="\/research\/account\/security"/);
  assert.match(view, /tech-phase:two-step-nudge-until/);
  assert.match(view, /14 \* 86_400_000/);
});

test("the security page sits inside the site frame with a proper heading and back button", async () => {
  const screen = await read("../app/research/account/security/screen.tsx");
  assert.match(screen, /<ResearchToolShell/);
  assert.match(screen, /title=\{ja \? "セキュリティ"/);
  assert.match(screen, /href="\/research\/account"/);
  assert.match(screen, /<UserProfile routing="hash" \/>/);
});

test("after the sign-in code the screen waits without an empty framed card", async () => {
  const screen = await read("../app/research/account/screen.tsx");
  assert.match(screen, /const waiting = /);
  assert.match(screen, /\{waiting \? <div className=\{styles\.placeholder\}/);
  assert.match(screen, /<section className=\{styles\.card\}>/);
  const css = await read("../app/research/account/styles.module.css");
  assert.doesNotMatch(css, /\.placeholder\{[^}]*(border|background)/);
});

test("RESOLUTE pages start below the in-app view's floating buttons on iPhone", async () => {
  const hook = await read("../app/resolute/use-open-at-top.ts");
  assert.match(hook, /safe-area-inset-top/);
  assert.match(hook, /dataset\.overlayBar=standalone/);
  assert.match(hook, /standalone/);
  assert.match(await read("../app/resolute/diagnosis.module.css"), /html\[data-overlay-bar="1"\]\) \.homeWrap/);
  assert.match(await read("../app/resolute/lp/lp.module.css"), /html\[data-overlay-bar="1"\]\) \.lp/);
});

test("RESOLUTE has its own home-screen app: manifest, icons, scope and a hint to add it", async () => {
  const manifest = JSON.parse(await read("../public/resolute.webmanifest"));
  assert.equal(manifest.name, "RESOLUTE");
  assert.equal(manifest.start_url, "/resolute");
  // Owner, Nov 17: scope "/" so RESOLUTE ⇄ Tech Phase links stay inside the installed app (no address bar).
  assert.equal(manifest.scope, "/"); assert.equal(manifest.id, "/resolute"); assert.equal(manifest.start_url, "/resolute");
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons) assert.ok((await readFile(new URL(`../public${icon.src}`, import.meta.url))).length > 1000, icon.src);
  const layout = await read("../app/resolute/layout.tsx");
  assert.match(layout, /manifest: "\/resolute\.webmanifest"/);
  assert.match(layout, /appleWebApp: \{ capable: true, title: "RESOLUTE" \}/);
  assert.match(layout, /resolute-180\.png/);
  const tech = await read("../app/manifest.ts");
  assert.match(tech, /id: "\/research"/, "the Tech Phase app keeps its own identity"); assert.match(tech, /scope: "\/"/, "both apps cover the whole site (owner, Nov 17)");
  assert.match(await read("../app/resolute/add-to-home-steps.tsx"), /ホーム画面に追加/);
  assert.match(await read("../app/resolute/tool-shell.tsx"), /<AddToHomeCard en=\{en\} \/>/);
  // Owner, Nov 25: the five steps are no longer on the sales page; they stay in settings (below).
  assert.doesNotMatch(await read("../app/resolute/lp/landing.tsx"), /AddToHomeSteps|ホーム画面に置いて/);
});

test("while access is being checked RESOLUTE shows its logo and 確認中…, never an empty framed card", async () => {
  const shell = await read("../app/resolute/tool-shell.tsx");
  assert.match(shell, /className=\{styles\.loadingBrand\}/);
  assert.match(shell, /確認中…/);
  assert.doesNotMatch(shell, /利用権を確認しています…["']\)? *:/ , "the checking message no longer sits in the card");
});

test("the RESOLUTE menu always offers the way back to Tech Phase", async () => {
  // Owner, Nov 26 §1: 「‹ Tech Phase」 left the bar; the menu's top card is the way back: green, with the Tech Phase logo and
  // 「ニュース・株価・リサーチ」 / "News · Prices · Research".
  const shell = await read("../app/resolute/tool-shell.tsx");
  assert.match(shell, /className=\{h\.tpCard\}><Image src="\/start\/logo\.png"[^>]*\/>[\s\S]*?\{en\?"Back to Tech Phase":"Tech Phaseへ戻る"\}[\s\S]*?\{en\?"News · Prices · Research":"ニュース・株価・リサーチ"\}/);
  assert.doesNotMatch(shell, /h\.tpBack/, "the top bar has only the menu and JA/EN");
  assert.doesNotMatch(shell, /マーケット・銘柄検索・速報/);
  const css = await read("../app/resolute/tool-shell.module.css");
  assert.match(css.match(/\.tpCard \{([^}]*)\}/)[1], /border: 1px solid #3fbf8a;[^;]*; background: linear-gradient\(180deg, #12362c, #0f2a24\)/);
  // The PC menu keeps its 「Tech Phaseへ」.
  assert.match(shell, /\{en\?"Tech Phase":"Tech Phaseへ"\}/);
  assert.match(await read("../lib/resolute/tech-phase-back.ts"), /TECH_PHASE_HOME = "\/research"/);
});

test("RESOLUTE can measure the top inset (viewport-fit=cover), asks again quietly before showing a sign-in message, and explains adding to the home screen in settings (Nov 1)", async () => {
  assert.match(await read("../app/resolute/layout.tsx"), /viewportFit: "cover"/);
  const shell = await read("../app/resolute/tool-shell.tsx");
  assert.match(shell, /const retryLater=/);
  assert.match(shell, /r\.status===401\) \{if\(signedOut \|\| !retryLater\(\)\) \{forget\(\);setAccess\("signed-out"\);\}/);
  assert.match(shell, /\/resolute\/settings#home-screen/);
  const settings = await read("../app/resolute/settings/screen.tsx");
  assert.match(settings, /id="home-screen"/);
  assert.match(settings, /<AddToHomeSteps/);
});

test("RESOLUTE header and menu are the same on every page, with no bottom bar (Nov 1 design)", async () => {
  const shell = await read("../app/resolute/tool-shell.tsx");
  assert.doesNotMatch(shell, /<footer/, "the bottom band and its small links are gone");
  assert.match(shell, /<header className=\{`\$\{h\.bar\}/);
  // Owner, Nov 26 §1: 「☰ メニュー」 on the left, JA/EN on the right; purchase pages show the logo and JA/EN only.
  assert.match(shell, /<div className=\{h\.left\}>/);
  assert.match(shell, /if\(variant==="purchase"\) return <header className=\{`\$\{h\.bar\} \$\{h\.purchase\}`\}>/);
  assert.match(shell, /menuOpen\?\(en\?"Close":"閉じる"\)/);
  const steps = shell.slice(shell.indexOf("const STEPS"), shell.indexOf("const TOOLS"));
  assert.deepEqual([...steps.matchAll(/"(\/resolute\/[a-z]+)","([^"]+)"/g)].map(m => [m[1], m[2]]), [["/resolute/diagnosis","投資ルール診断"],["/resolute/simulation","シミュレーション"],["/resolute/alerts","終値アラート"],["/resolute/morning","翌朝のひとこと"],["/resolute/thermometer","相場の温度計"],["/resolute/tax","税金の目安"]]);
  const tools = shell.slice(shell.indexOf("const TOOLS"), shell.indexOf("export default function ToolShell"));
  assert.deepEqual([...tools.matchAll(/\["(\/resolute\/[a-z]+)","([^"]+)"/g)].map(m => [m[1], m[2]]), [["/resolute/notebook","マイルール"],["/resolute/wall","ルールのお守り"],["/resolute/tonight","今夜のひと息"],["/resolute/news","衝撃度チェッカー"]]);
  const css = await read("../app/resolute/tool-shell.module.css");
  assert.match(css, /height: 38px/);
  assert.match(css, /\.step\[aria-current="page"\]/);
  assert.match(await read("../app/resolute/diagnosis.module.css"), /env\(safe-area-inset-top, 0px\) \+ 56px/);
});

test("RESOLUTE book turns the page being left, and its values never break mid-word (owner, Nov 25)", async () => {
  const book = await read("../app/resolute/notebook/book.tsx");
  // Backward from the first white page shows that white page turning away to reveal the cover, not cover over cover.
  assert.match(book, /styles\.leafBack\}`\} aria-hidden="true">\{page\(turn\.from\)\}/);
  assert.match(book, /<div className=\{styles\.bookStill\}>\{page\(visible\)\}<\/div>/);
  const css = await read("../app/resolute/diagnosis.module.css");
  assert.match(css, /\.leafBack\{transform-origin:right center;/);
  assert.match(css, /@keyframes leafBack\{0%\{transform:rotateY\(0\)[^]*100%\{transform:rotateY\(165deg\)/);
  // 「まだ決めていない」 stays on one line: values are kept whole and take the full row when half the page is too narrow.
  assert.match(css, /\.chapterMetrics dd\{[^}]*overflow-wrap:normal;word-break:keep-all;line-break:strict\}/);
  assert.match(css, /\.chapterMetrics>div\{flex:1 1 40%\}/);
  assert.doesNotMatch(css, /\.chapterMetrics[^{]*\{[^}]*(text-overflow:ellipsis|overflow-wrap:anywhere)/);
});

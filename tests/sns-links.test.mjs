import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SNS_ORDER, SNS_URLS, snsLabel, snsLinks } from "../lib/research/sns-links.ts";

// Owner pack sns-links-1201 (JA YouTube corrected by the owner to @techphase_rizel).
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("SNS links: one constant, the owner's URLs per language", () => {
  assert.deepEqual(SNS_URLS.ja, {
    x: "https://x.com/techphase_rizel",
    youtube: "https://www.youtube.com/@techphase_rizel",
    instagram: "https://www.instagram.com/techphase.rizel/",
    tiktok: "https://www.tiktok.com/@rizel.techphase",
  });
  assert.deepEqual(SNS_URLS.en, {
    x: "https://x.com/rizel_techphase",
    youtube: "https://www.youtube.com/@rizel_techphase_en",
    instagram: "https://www.instagram.com/rizel.techphase.en/",
    tiktok: "https://www.tiktok.com/@rizel.us",
  });
  // The English X account exists now (owner, Dec 1); the placeholder note is gone.
  assert.doesNotMatch(read("lib/research/sns-links.ts"), /英語版X作成後に差し替え/);
  // No other file hard-codes the accounts.
  for (const file of ["app/research/sns-links.tsx", "app/research/site-header.tsx", "app/research/home-sidebar.tsx", "app/research/research-dashboard.tsx"]) {
    assert.doesNotMatch(read(file), /x\.com\/|youtube\.com\/|instagram\.com\/|tiktok\.com\//, file);
  }
  for (const lang of ["ja", "en"]) assert.deepEqual(snsLinks(lang).map(link => link.href), SNS_ORDER.map(key => SNS_URLS[lang][key]));
});

test("SNS links: X, YouTube, Instagram, TikTok in that order", () => {
  assert.deepEqual([...SNS_ORDER], ["x", "youtube", "instagram", "tiktok"]);
  for (const lang of ["ja", "en"]) assert.deepEqual(snsLinks(lang).map(link => link.key), ["x", "youtube", "instagram", "tiktok"]);
});

test("SNS links: screen-reader labels in both languages", () => {
  assert.deepEqual(snsLinks("ja").map(link => link.label), ["リゼルのX", "リゼルのYouTube", "リゼルのInstagram", "リゼルのTikTok"]);
  assert.deepEqual(snsLinks("en").map(link => link.label), ["RIZEL on X", "RIZEL on YouTube", "RIZEL on Instagram", "RIZEL on TikTok"]);
  assert.equal(snsLabel("tiktok", "ja"), "リゼルのTikTok");
  assert.match(read("app/research/sns-links.tsx"), /aria-label=\{link\.label\}/);
});

test("SNS links open in a new tab with noopener noreferrer", () => {
  const component = read("app/research/sns-links.tsx");
  assert.match(component, /<a key=\{link\.key\}[^>]*href=\{link\.href\} target="_blank" rel="noopener noreferrer"/);
  // Logos: inline, hidden from screen readers (the link carries the label), the same in FREE and PRO (no gold).
  assert.equal((component.match(/<svg viewBox="0 0 24 24" aria-hidden="true"/g) ?? []).length, 4);
  const css = read("app/research/sns-links.module.css");
  assert.match(css, /border-radius:50%; border:1px solid rgba\(255,255,255,\.14\)/);
  assert.match(css, /\.button\[data-sns="x"\], \.button\[data-sns="tiktok"\] \{ background:#000; \}/);
  assert.match(css, /\.button\[data-sns="youtube"\] \{ background:#fff; \}/);
  assert.match(css, /radial-gradient\(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%\)/);
  assert.doesNotMatch(css, /gold|#d4b25e|#b8975a/i);
});

test("FREE menu: Account is the last My workspace row, shaped like the others, and gone from the bottom link row", () => {
  const menu = read("app/research/site-header.tsx");
  const free = menu.slice(menu.indexOf("</div> : <>"), menu.indexOf("</>}", menu.indexOf("</div> : <>")));
  const rows = ["/research/watchlist", "/research/notebook", "/research#saved", "/research/account"].map(href => free.indexOf(`item("${href}"`));
  assert.ok(rows.every((at, i) => at > 0 && (i === 0 || at > rows[i - 1])), "Account follows Research notes");
  assert.match(free, /item\("\/research\/account", "account", ja \? "アカウント" : "Account"\)/);
  const foot = menu.slice(menu.indexOf("className={styles.footLinks}"), menu.indexOf("</div>", menu.indexOf("className={styles.footLinks}")));
  assert.doesNotMatch(foot, /research\/account|アカウント/);
  assert.deepEqual([...foot.matchAll(/<Link href="([^"]+)"/g)].map(m => m[1]), ["/research/learn", "/research/faq"]);
});

test("the SNS row is in all four places, with the pack's sizes", () => {
  const menu = read("app/research/site-header.tsx");
  const footAt = menu.indexOf("className={styles.footLinks}");
  const snsAt = menu.indexOf('<SnsLinks lang={ja ? "ja" : "en"} className={styles.menuSns} />');
  // Phone menu (FREE and PRO share it): under the guide links, the last thing in the sheet.
  assert.ok(snsAt > footAt && menu.indexOf("</nav>", snsAt) - snsAt < 80, "menu row under the links, last in the menu");
  assert.doesNotMatch(menu.slice(footAt - 400, snsAt), /member \?|!member/);
  assert.match(read("app/research/site-header.module.css"), /\.sheet \.menuSns \{ --sns-size:30px; --sns-gap:12px; margin-top:8px; \}/);
  // PC left menu: under SOURCE FIRST, left aligned.
  const sidebar = read("app/research/home-sidebar.tsx");
  assert.match(sidebar, /<b>SOURCE FIRST<\/b><p>\{t\("数字には、必ず根拠を。", "Every number, with its source\."\)\}<\/p><SnsLinks lang=\{ja \? "ja" : "en"\} className=\{styles\.sns\} \/>/);
  assert.match(read("app/research/home-sidebar.module.css"), /\.source \.sns\{--sns-size:32px;--sns-gap:10px;justify-content:flex-start;margin-top:14px\}/);
  // Home footer (phone and PC): between the brand line and the legal links.
  const dashboard = read("app/research/research-dashboard.tsx");
  assert.match(dashboard, /一歩先へ。", "Read the shifts\. Think ahead\."\)\}<\/p><SnsLinks lang=\{lang\} className=\{styles\.footerSns\} \/><nav className=\{styles\.legalLinks\}/);
  const css = read("app/research/research.module.css");
  assert.match(css, /\.footer \.footerSns \{ flex-basis:100%; --sns-size:38px; --sns-gap:14px; margin-top:18px; \}/);
  assert.match(css, /\.footer \.footerSns \+ \.legalLinks \{ flex-basis:100%; margin-top:16px; \}/);
});

test("the bright YouTube and Instagram circles are drawn slightly smaller than X and TikTok (owner, Dec 2)", () => {
  const css = readFileSync(new URL("../app/research/sns-links.module.css", import.meta.url), "utf8");
  assert.match(css, /\.button\[data-sns="youtube"\], \.button\[data-sns="instagram"\] \{ transform:scale\(\.88\); \}/);
});

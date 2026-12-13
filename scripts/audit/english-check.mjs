#!/usr/bin/env node
// Read-only production check (owner, Dec 12): an English page never shows Japanese. Each page is opened in headless Chrome (no sign-in,
// nothing is written) and the Japanese found in its visible text, alt / title / aria-label / placeholder, <title>, description and share
// tags is listed. Exit code 1 when anything is found.
//   node --experimental-strip-types scripts/audit/english-check.mjs              (every page in ENGLISH_CHECK_PATHS)
//   node --experimental-strip-types scripts/audit/english-check.mjs /research/faq (just these)
//   BASE=https://<preview host> CHROME=/path/to/chrome ...                         (another host or browser)
import { execFileSync } from "node:child_process";
import { JAPANESE_TEXT as JP } from "../../lib/english-meta.ts";
/** Allowed on an English page: the language picker's own name for Japanese. */
const ALLOWED = new Set(["日本語"]);
export function japaneseIn(html) {
  const found = [];
  const body = html.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const decode = s => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ");
  for (const m of body.matchAll(/<title>([^<]*)<\/title>/gi)) if (JP.test(m[1])) found.push({ where: "title", text: decode(m[1]) });
  for (const m of body.matchAll(/<meta\b[^>]*>/gi)) {
    const name = /(?:name|property)="([^"]+)"/i.exec(m[0])?.[1] ?? "", content = /content="([^"]*)"/i.exec(m[0])?.[1] ?? "";
    if (/^(description|og:|twitter:)/i.test(name) && JP.test(content)) found.push({ where: `meta ${name}`, text: decode(content) });
  }
  for (const m of body.matchAll(/\s(alt|title|aria-label|placeholder)="([^"]*)"/gi)) if (JP.test(m[2])) found.push({ where: m[1], text: decode(m[2]) });
  const text = decode(body.replace(/<head\b[\s\S]*?<\/head>/i, "").replace(/<[^>]+>/g, "\n"));
  for (const line of text.split("\n").map(l => l.trim()).filter(Boolean)) if (JP.test(line) && !ALLOWED.has(line)) found.push({ where: "text", text: line.slice(0, 160) });
  return found;
}
/** The public and member pages checked every day (signed out: member pages show their sign-in or sample state). */
export const ENGLISH_CHECK_PATHS = ["/research", "/research/stocks", "/research/stocks?q=NVDA&stock=NVDA%3A1045810%3ANasdaq", "/research/companies/AMD",
  "/research/companies/NVDA", "/research/calendar", "/research/watchlist", "/research/notebook", "/research/news", "/research/general-news",
  "/research/price-targets", "/research/market", "/research/share-board", "/research/capital-map", "/research/radar", "/research/themes",
  "/research/compare", "/research/treasure-hunt", "/research/whales", "/research/weekly", "/research/portfolio", "/research/notifications",
  "/research/columns", "/research/notes", "/research/qa", "/research/faq", "/research/learn", "/research/pro", "/research/pro-experience",
  "/research/pro-experience/relation-map", "/research/pro-experience/theme-ranking", "/research/pro-experience/treasure-hunt",
  "/research/pro-experience/whale-tracks", "/research/pro-experience/compare", "/research/pro-experience/watch-22",
  "/research/pro-experience/rizels-desk", "/research/pro-experience/financial-radar", "/research/pro-experience/us-portfolio",
  "/research/pro-experience/phone-alerts", "/research/account", "/terms", "/privacy", "/commerce", "/resolute", "/resolute/lp/en",
  "/resolute/news", "/resolute/alerts", "/resolute/morning", "/resolute/tonight", "/resolute/notebook", "/resolute/settings", "/resolute/checkout"];
export function render(url, chrome = process.env.CHROME || "google-chrome") {
  return execFileSync(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--lang=en-US", "--virtual-time-budget=20000", "--dump-dom", url],
    { encoding: "utf8", maxBuffer: 64 << 20, timeout: 90_000, stdio: ["ignore", "pipe", "ignore"] });
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const base = process.env.BASE || "https://techphase.app";
  const paths = (process.argv.slice(2).length ? process.argv.slice(2) : ENGLISH_CHECK_PATHS).map(path => path.includes("lang=en") || path.startsWith("/resolute/lp/en") ? path : `${path}${path.includes("?") ? "&" : "?"}lang=en`);
  let total = 0;
  for (const path of paths) {
    let found;
    try { found = japaneseIn(render(base + path)); } catch (e) { console.log(`${path}\tERROR\t${e.message.split("\n")[0]}`); continue; }
    total += found.length;
    console.log(`${path}\t${found.length}`);
    for (const f of found.slice(0, 40)) console.log(`  [${f.where}] ${f.text}`);
  }
  console.log(`TOTAL\t${total}`);
  process.exitCode = total ? 1 : 0;
}

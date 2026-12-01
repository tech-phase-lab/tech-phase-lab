// /start follow buttons point at the official accounts (owner, Dec 1); none is left as "#".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("../public/start/index.html", import.meta.url), "utf8");

test("/start: X, Instagram and YouTube buttons link to the official accounts in a new tab", () => {
  for (const [label, url] of [
    ["Xをフォロー", "https://x.com/techphase_rizel"],
    ["Instagramをフォロー", "https://www.instagram.com/techphase.rizel"],
    ["YouTubeに登録", "https://www.youtube.com/@techphase_rizel"],
  ]) {
    assert.ok(html.includes(`href="${url}" target="_blank" rel="noopener noreferrer" aria-label="${label}"`), label);
  }
  assert.ok(!html.includes('href="#"'));
});

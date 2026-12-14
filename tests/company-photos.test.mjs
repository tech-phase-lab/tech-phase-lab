import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { companyPhotos } from "../lib/research/company-photos.ts";

const ALLOWED_LICENSE = /^(CC0|Public domain|CC BY(-SA)? \d\.\d)$/;
const publicDir = fileURLToPath(new URL("../public", import.meta.url));
const entries = Object.entries(companyPhotos);

test("company photo library has entries keyed by upper-case ticker", () => {
  assert.ok(entries.length >= 40, `expected at least 40 photos, got ${entries.length}`);
  for (const [ticker, photo] of entries) {
    assert.match(ticker, /^[A-Z]{1,5}$/);
    assert.equal(photo.url, `/company-photos/${ticker.toLowerCase()}.webp`);
  }
});

test("every company photo has an allowed free license and a Commons source", () => {
  for (const [ticker, photo] of entries) {
    assert.match(photo.license, ALLOWED_LICENSE, `${ticker}: license ${photo.license}`);
    if (photo.license !== "Public domain") {
      assert.match(photo.licenseUrl, /^https?:\/\/creativecommons\.org\//, `${ticker}: license URL`);
    }
    const source = new URL(photo.source);
    assert.equal(source.hostname, "commons.wikimedia.org", `${ticker}: source host`);
    assert.match(source.pathname, /^\/wiki\/File:/, `${ticker}: source path`);
    assert.ok(photo.credit.trim().length > 0, `${ticker}: credit`);
    assert.doesNotMatch(photo.credit, /<[^>]+>/, `${ticker}: credit must be plain text`);
    assert.ok(photo.caption.ja.trim().length > 0, `${ticker}: ja caption`);
    assert.ok(photo.caption.en.trim().length > 0, `${ticker}: en caption`);
  }
});

test("every company photo file exists under public/ and is smaller than 200 KB", () => {
  for (const [ticker, photo] of entries) {
    const file = `${publicDir}${photo.url}`;
    assert.ok(existsSync(file), `${ticker}: missing ${file}`);
    const { size } = statSync(file);
    assert.ok(size > 0 && size < 200 * 1024, `${ticker}: ${size} bytes`);
  }
});

test("captions are one line without brackets at 360px (owner, Dec 13: 「ブロードコムの社屋（英ケンブリッジ・サイエンスパーク）」 wrapped to a lone character)", () => {
  // Measured at 360px (one photo, 276px wide, 13px): 21 full-width characters fit; half-width characters count about 0.6.
  for (const [ticker, photo] of entries) {
    const width = [...photo.caption.ja].reduce((sum, char) => sum + (char.codePointAt(0) > 0x2e7f ? 1 : 0.6), 0);
    assert.doesNotMatch(photo.caption.ja + photo.caption.en, /[()（）]/, `${ticker}: no brackets`);
    assert.ok(width <= 21, `${ticker}: ja caption too long for one line (${width})`);
    assert.ok(photo.caption.en.length <= 42, `${ticker}: en caption too long for one line`);
  }
  assert.equal(companyPhotos.AVGO.caption.ja, "ブロードコムの英ケンブリッジ拠点");
});

test("the photo credit sits at the right end of the ticker row, and only a credit too long for it gets its own line", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../app/research/weekly/issues.module.css", import.meta.url), "utf8");
  assert.match(css, /\.photos figcaption\{display:flex;flex-wrap:wrap;align-items:baseline;/);
  assert.match(css, /\.photos figcaption b\{order:0;font-size:16px;/);
  assert.match(css, /\.photos figcaption small\{order:1;margin-left:auto;min-width:0;text-align:right;font-size:10\.5px;/);
  assert.match(css, /\.photos figcaption span\{order:2;flex:1 0 100%;font-size:13px;/);
  // No lone 「す。」: the takeaways and a wrapped caption flow and keep only their last four characters together (owner, Dec 14: the phrase-
  // only wrapping broke lines early; never the balance/pretty/auto-phrase wrapping the owner removed, pack pc-home-wrap-1204).
  const view = readFileSync(new URL("../app/research/weekly/issues.tsx", import.meta.url), "utf8");
  assert.match(view, /<p>\{format === plain \? flowing\(item\.text\) : format\(item\.text\)\}<\/p>/);
  assert.match(view, /<span>\{ja \? flowing\(photo\.caption\.ja\) : photo\.caption\.en\}<\/span>/);
});

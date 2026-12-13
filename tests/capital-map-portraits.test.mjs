import test from "node:test";
import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { capitalProfiles } from "../lib/research/capital-map-profiles.ts";

test("capital map portraits are small local files, with their credit and licence kept", async () => {
  const withPortrait = Object.entries(capitalProfiles).filter(([, profile]) => profile.portrait);
  assert.ok(withPortrait.length >= 7);
  for (const [key, profile] of withPortrait) {
    const { url, credit, license, source } = profile.portrait;
    assert.match(url, /^\/capital-map\/[a-z]+\.webp$/, key);
    // Shown at 64 px: a few kilobytes, not the full-size photograph.
    const { size } = await stat(new URL(`../public${url}`, import.meta.url));
    assert.ok(size > 1000 && size < 40_000, `${key}: ${size} bytes`);
    // A Commons photo keeps its licence; a photo the owner supplied (Nov 14) says so and links the company page it belongs to.
    if (credit === "運営者提供") assert.ok(profile.portrait.sourceLabel && /^https:\/\//.test(source), key);
    else assert.ok(credit && license && /^https:\/\/commons\.wikimedia\.org\//.test(source), key);
  }
});

test("every company and fund manager portfolio has a leader profile, and a portrait unless no free photo was found", async () => {
  const files = ["capital-map-disclosures.json", "capital-map-corporate.json", "capital-map-additional-corporate.json", "capital-map-additional-managers.json"];
  const portfolios = (await Promise.all(files.map(async file => (await import(`../lib/research/${file}`, { with: { type: "json" } })).default))).flat();
  // Checked 2026-12-13: Wikimedia Commons has no freely licensed photo of these leaders.
  const withoutFreePhoto = new Set(["viking", "merck", "regeneron"]);
  const leaders = portfolios.filter(item => item.kind === "corporate" || item.kind === "manager").map(item => item.id.split("-")[0]);
  assert.ok(leaders.length >= 25);
  for (const key of leaders) {
    const profile = capitalProfiles[key];
    assert.ok(profile, `${key}: profile`);
    assert.equal(Boolean(profile.portrait), !withoutFreePhoto.has(key), `${key}: portrait`);
  }
});

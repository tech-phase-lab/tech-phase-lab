import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Dec 9: lib/research/flash-period.ts started importing scripts/research/fiscal_year_ends.json, and every service image that copies
// lib/research/ failed to build (resolute-api's build-time checks import it). Each such image must copy every JSON that lib/research imports.
const root = new URL("../", import.meta.url);
const read = p => readFileSync(new URL(p, root), "utf8");
test("service images that copy lib/research also copy the scripts/research JSON files it imports", () => {
  const needed = new Set();
  for (const f of readdirSync(new URL("lib/research/", root)).filter(n => /\.tsx?$/.test(n)))
    for (const m of read(`lib/research/${f}`).matchAll(/from ["']\.\.\/\.\.\/(scripts\/research\/[\w.-]+\.json)["']/g)) needed.add(m[1]);
  assert.ok(needed.has("scripts/research/fiscal_year_ends.json"));
  const images = readdirSync(new URL("services/", root)).map(d => `services/${d}/Dockerfile`).filter(p => { try { return /^COPY lib\/research\/ /m.test(read(p)); } catch { return false; } });
  assert.ok(images.includes("services/resolute-api/Dockerfile"));
  for (const p of images) for (const file of needed) assert.ok(read(p).includes(file) || /^COPY scripts\/research scripts\/research$/m.test(read(p)), `${p} must COPY ${file}`);
});

// Dec 14 (owner): リサーチノート showed 「同期できませんでした」 for about 20 seconds before anything, and 銘柄手帳 said there was no news for
// CRDO and CRWV although ハイテク速報 listed it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSavedView, serializeSavedView } from "../lib/research/saved-view-cache.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const doc = { saved: ["ir-result-6758"], notebooks: {}, stamps: { "ir-result-6758": ["important"] } };

test("the last notes are kept only for the same sign-in, and never for a signed-out browser", () => {
  const raw = serializeSavedView("uat:1765700000", doc);
  assert.deepEqual(parseSavedView(raw, "uat:1765700000"), doc);
  assert.equal(parseSavedView(raw, "uat:1765799999"), null, "another sign-in on this browser sees nothing");
  assert.equal(parseSavedView(raw, "out"), null);
  assert.equal(parseSavedView(raw, null), null);
  assert.equal(parseSavedView("{", "uat:1765700000"), null);
  assert.equal(parseSavedView(JSON.stringify({ owner: "uat:1", document: { saved: "x" } }), "uat:1"), null, "an invalid document is dropped");
});

test("リサーチノート shows the kept notes at once, read-only, and fails fast while the monitor restarts", () => {
  const hook = read("../app/research/use-saved-research.ts");
  assert.match(hook, /const displayed = cloud\?\.document \?\? \(status === 'guest' \? local : kept \?\? emptySavedDocument\(\)\);/);
  assert.match(hook, /ready: !!cloud \|\| status === 'guest' \|\| !!kept,/);
  // Editing still needs the account copy.
  assert.match(hook, /editable: status === 'guest' \|\| !!cloud && status !== 'conflict'/);
  assert.match(hook, /if \(signedIn === false\) \{ localStorage\.removeItem\(savedViewKey\); return; \}/, "signing out removes the copy");
  assert.match(hook, /const READ_TIMEOUT_MS = 9_000;/);
  assert.doesNotMatch(hook, /timeout\(12000\)/);
  assert.match(hook, /setInterval\(\(\) => \{ if \(document\.visibilityState === 'visible'\) void sync\.current\?\.retry\(\); \}, ERROR_RETRY_MS\)/);
  const route = read("../app/api/research/saved/route.ts");
  assert.match(route, /AbortSignal\.timeout\(6000\)/, "the server answers before the browser gives up");
});

test("銘柄手帳 reads again when a full viewer was answered as FREE (sign-in not yet renewed)", () => {
  const data = read("../app/research/notebook/notebook-data.ts");
  assert.match(data, /return \{ body: await response\.json\(\), access: servedAccess\(response\.headers\) \};/);
  assert.match(data, /export function notebookSources\(fresh = false\)/);
  assert.match(data, /if \(!fresh && sources && Date\.now\(\) - sources\.at < REUSE_MS\) return sources\.promise;/);
  const hook = read("../app/research/notebook/use-full-answer-reread.ts");
  assert.match(hook, /if \(!fullViewer \|\| !settled \|\| !freeAnswers \|\| rereads\.current >= FULL_REREAD_LIMIT\) return;/);
  assert.match(hook, /await renewIdentityWhenReady\(\(\) => identity\.current, AbortSignal\.timeout\(8_000\)\)/);
  assert.match(hook, /const result = await notebookSources\(true\);/);
  const book = read("../app/research/notebook/stock-notebook.tsx");
  assert.match(book, /if \(servedFree\(result\)\) setFreeAnswers\(count => count \+ 1\);/);
  assert.match(book, /useFullAnswerReread\(freeAnswers, result => \{/);
});

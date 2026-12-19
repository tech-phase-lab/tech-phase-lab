import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Owner, Dec 19: after reloading Tech Phase, tapping RESOLUTE did nothing for seconds (the /resolute render waited on resolute-api).
test("/resolute answers a tap at once with the home's own loader, and only /resolute gets it", () => {
  assert.ok(existsSync(new URL("../app/resolute/(entry)/page.tsx", import.meta.url)));
  assert.ok(!existsSync(new URL("../app/resolute/page.tsx", import.meta.url)), "the page lives in the (entry) group so the loader covers it alone");
  assert.ok(!existsSync(new URL("../app/resolute/loading.tsx", import.meta.url)), "no loader for every RESOLUTE page");
  const loading = read("app/resolute/(entry)/loading.tsx");
  assert.match(loading, /<LoadingWordmark \/>/);
  assert.match(loading, /"Checking…" : "確認中…"/);
  assert.match(loading, /styles\.loadingBrand/);
  // A direct load's first HTML stays the plain dark screen (never the loader before a visitor's landing page).
  assert.match(loading, /useSyncExternalStore\(noop, onDevice, onServer\)/);
  assert.match(loading, /background: "#070b14"/);
  assert.match(read("app/resolute/entry-gate.tsx"), /background: "#070b14"/);
});

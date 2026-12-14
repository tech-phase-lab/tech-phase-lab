import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dayLabel } from "../lib/research/news-day.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

// Start-up speed and single-paint fixes (Dec 9). Each page shows its final content in its first paint, or appears a moment later already final.

test("注目トピック: 今日 / 昨日 are judged when the cards are shown, not at the hour a kept view was saved", () => {
  // A view kept before midnight (Dec 8, 23:40 JST) of a story from Dec 9: judged at the saved hour it read 「12月9日」, then turned into 「今日」.
  const savedAt = Date.parse("2026-12-08T14:40:00Z"), shownAt = Date.parse("2026-12-09T14:30:00Z");
  assert.equal(dayLabel("2026-12-09", savedAt, true), "12月9日");
  assert.equal(dayLabel("2026-12-09", shownAt, true), "今日");
  const panel = read("../app/research/news/general-news-panel.tsx"), list = read("../app/research/news/topics-list.tsx");
  assert.match(panel, /setReceivedAt\(old => old \?\? new Date\(kept\.at\)\.toISOString\(\)\); setKeptShownAt\(Date\.now\(\)\);/);
  assert.match(panel, /dayNow=\{Math\.max\(keptShownAt \?\? 0, Date\.parse\(receivedAt \?\? wireAt \?\? ""\) \|\| 0\) \|\| openedAt\}/);
  assert.match(list, /const now = dayNow \?\? \(receivedAt \? Date\.parse\(receivedAt\) : 0\);/);
});

test("RIZEL'S DESK: the membership check and the posts read run side by side; the face and the owner's editor load during the wait", () => {
  const route = read("../app/api/research/posts/route.ts");
  assert.match(route, /const \[member, response\] = await Promise\.all\(\[checking, fetch\(url/);
  assert.match(route, /checking\.catch\(\(\) => \{/, "a configuration error found first leaves no unhandled rejection");
  assert.ok(route.indexOf("const allowed = pro && member.accessExpiresAt! > Date.now();") > route.indexOf("await response.text()"), "expiry still rechecked after the upstream read");
  const loading = read("../app/research/notes/loading.tsx");
  assert.match(loading, /preload\(getImageProps\(\{ src: "\/rizel-avatar\.webp"/);
  assert.match(loading, /if \(ownerMode \|\| ownerDevice\(\)\) preloadDeskEditor\(\);/);
  assert.match(read("../app/research/columns/columns.tsx"), /width=\{46\} height=\{46\} unoptimized preload \/>/);
  const editor = read("../app/research/desk/text-editor.tsx");
  assert.match(editor, /const \[Ready\] = useState\(loadedDeskEditor\);/, "the choice is made once per form, never swapped");
  assert.match(read("../app/research/desk/editor-preload.ts"), /import\("\.\/rich-editor"\)/);
});

test("銘柄手帳: this week's prices start from the lists this device last showed for the same sign-in, never shown from that copy", () => {
  const screen = read("../app/research/notebook/screen.tsx");
  assert.match(screen, /kept\.owner === hint && kept\.lists \? allTickers\(kept\.lists\.lists\)\.slice\(0, WEEK_TICKER_LIMIT\)\.join\(","\) : ""/);
  assert.match(screen, /useEffect\(\(\) => \{ if \(guess && !ready\) void notebookWeek\(guess\); \}, \[guess, ready\]\);/);
  assert.match(screen, /const everything = allTickers\(filled\);/, "the guess and the page read the stocks the same way");
});

test("リサーチノート: a browser whose sign-in cookie says signed in starts the saved-research read early; signed out it never asks", () => {
  const hook = read("../app/research/use-saved-research.ts");
  assert.match(hook, /if \(!hint \|\| hint === 'out'\) return;/);
  // Dec 14: only a stale sign-in's 401 is asked again at once; a monitor that did not answer is retried by the error timer.
  assert.match(hook, /return started \? started\.then\(reply => reply\.status === 401 \? request\(\) : reply\) : request\(init\);/);
  assert.match(hook, /const started = init \? null : takeEarlyRead\(\);/, "only a read is taken over, never a write");
});

test("スマホ通知: the settings are drawn once, final: from this device's last view at once, otherwise when the check answers", () => {
  const settings = read("../app/research/notification-settings.tsx"), view = read("../app/research/notification-page-view.tsx");
  assert.match(settings, /const pending = \(!inBrowser && !serverDevice\) \|\| \(!settledView && !waited\);/);
  assert.match(settings, /localStorage\.setItem\(VIEW_KEY, JSON\.stringify\(\{ prefs, access \}\)\)/);
  assert.match(settings, /pending=\{pending\} prefs=\{prefs \?\? keptPrefs\}/);
  assert.match(view, /style=\{p\.pending \? \{ visibility: "hidden" \} : undefined\}/, "hidden, not removed: the layout keeps its place");
});

test("資本マップ: the chosen manager's face is preloaded with the page; the others are warmed once the page is idle", () => {
  const screen = read("../app/research/capital-map/screen.tsx");
  assert.match(screen, /<Image unoptimized preload src=\{profile\.portrait\.url\}/);
  assert.match(screen, /requestIdleCallback\(warm, \{ timeout: 2_000 \}\)/);
});

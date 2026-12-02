import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

// Owner, Dec 2: 銘柄手帳 has no phone notification. The 「銘柄手帳のまとめ」 push is gone from the settings, the route, the sender and
// the monitor loop; the stored weekly_notebook column is left on the devices and nothing reads it.
test("no 「銘柄手帳のまとめ」 switch on the notification screen, the PRO tour or the notebook page", () => {
  const view = read("../app/research/notification-page-view.tsx");
  assert.doesNotMatch(view, /銘柄手帳のまとめ|Stock Notebook recap|weeklyNotebook/);
  assert.doesNotMatch(read("../app/research/notification-settings.tsx"), /weeklyNotebook|notebook-weekly-push/);
  assert.doesNotMatch(read("../app/research/pro-experience/phone-alerts-side.tsx"), /ja: "銘柄手帳/);
  for (const file of ["screen.tsx", "empty-notebook.tsx"]) assert.doesNotMatch(read(`../app/research/notebook/${file}`), /SundayNotice|スマホへ通知|weekly recap/, file);
});

test("the route no longer forwards the switch, and the monitor neither sends nor stores it", () => {
  assert.doesNotMatch(read("../app/api/research/notifications/route.ts"), /weeklyNotebook/);
  const push = read("../scripts/research/web_push.py");
  assert.doesNotMatch(push, /def deliver_weekly\(|def notebook_week_key\(|weekly_notebook=\?|weekly_notebook=excluded/);
  assert.match(push, /ADD COLUMN weekly_notebook/, "the stored column stays");
  assert.doesNotMatch(read("../scripts/research/service.py"), /deliver_weekly\(db\)/);
});

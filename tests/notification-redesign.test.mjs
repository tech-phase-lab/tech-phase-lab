import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("the notification screen follows the Nov 4 design: on/off list up top, details in one card at the bottom", () => {
  const view = read("../app/research/notification-page-view.tsx");
  for (const text of ["目標株価の変更", "決算の速報", "監視株ニュース", "経済指標", "週刊PRO", "ひとりごと", "リゼルに聞く", "詳しい設定", "決算の対象", "経済指標の種類", "おやすみモード", "運営者だけ", "オンにする"])
    assert.ok(view.includes(text), text);
  assert.ok(!view.includes("NEW"), "no NEW mark");
  assert.doesNotMatch(view, /t\("銘柄のニュース"/, "renamed to 監視株ニュース");
  assert.match(view, /weeklyIssue: false, rizelAnswer: false, quiet: \{ on: true, start: 23, end: 7 \}/);
  assert.match(read("../app/research/notifications/notifications-view.tsx"), /詳しい設定 ↓/);
});

test("the ten indicators all start on for a new device (owner, Nov 29), and every one has a result reader (jobless claims since Nov 21)", () => {
  const view = read("../app/research/notification-page-view.tsx");
  assert.match(view, /const defaultKinds = indicators\.map\(k => k\.key\);/);
  for (const key of ["jobs", "cpi", "ppi", "pce", "fomc", "adp", "ism", "gdp", "retail", "claims"]) assert.ok(view.includes(`key: "${key}"`), key);
  assert.equal((view.match(/ready: false/g) ?? []).length, 0);
  assert.match(view, /key: "claims"[^\n]*ready: true/);
});

test("the monitor sends the new notices, and the site gives the monitor the question key", () => {
  const service = read("../scripts/research/service.py");
  for (const call of ["deliver_weekly_issues(db, weekly_issue_list)", "deliver_answers(db, answered)", "deliver_economic(db, economic)"]) assert.ok(service.includes(`web_push.${call}`), call);
  assert.match(read("../app/api/research/notifications/route.ts"), /questionOwner: createHmac\("sha256", process\.env\.RESEARCH_MONITOR_TOKEN/);
  const python = read("../scripts/research/web_push.py");
  assert.match(python, /def in_quiet_hours/);
  assert.match(python, /'quiet_on', 'INTEGER NOT NULL DEFAULT 1'/);
});

test("notifications page: the title reads 「スマホ通知」 with the PRO tag beside it, not on the small NOTIFICATIONS line (owner, Nov 17)", () => {
  // The client part moved to notifications-view.tsx (owner pack account-bottom-1203); the PRO tag shows for PRO members (and the owner) only.
  const page = read("../app/research/notifications/notifications-view.tsx");
  assert.match(page, /<div className=\{styles\.titleRow\}><h1 className=\{styles\.title\}>\{ja \? "スマホ通知" : "Mobile notifications"\}<\/h1>\{pro && <ProTag \/>\}<\/div>/);
  assert.doesNotMatch(page, /スマホ通知設定/);
  assert.doesNotMatch(page, /<span>NOTIFICATIONS<\/span><b>PRO<\/b>/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const { cardBadge, formatNumber, barHeights, scheduleDate, scheduleDay, easternDate, groupNotes, arrangeDrafts, moveWidths, signedPercent, jstStamp } = await import("../lib/research/weekly-format.ts");
const { isOwnerAccount, OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } = await import("../lib/membership/entitlements.ts");
const card = over => ({ label: "a", value: null, outlook: null, previous: null, unit: "", outlookUnit: "", range: "", delta: null, ...over });

test("the badge is percent for amounts and points for percentages, and absent when nothing compares", () => {
  assert.deepEqual(cardBadge(card({ value: 542.29, outlook: 615, unit: "億ドル" })), { text: "+13.4%", tone: "up", caption: "見通し" });
  assert.equal(cardBadge(card({ value: 12.5, outlook: 11.75, unit: "%" })).text, "−0.75pt");
  assert.equal(cardBadge(card({ value: 10, previous: 8, unit: "" })).caption, "前回比");
  assert.equal(cardBadge(card({ outlook: 5 })), null);
  assert.equal(cardBadge(card({ value: 0, outlook: 5 })), null);
  assert.equal(cardBadge(card({ value: 5, outlook: 5 })).tone, "flat");
});
test("numbers, bars and dates format without surprises", () => {
  assert.equal(formatNumber(1234567.5), "1,234,567.5");
  assert.equal(formatNumber(542.29), "542.29");
  assert.deepEqual(barHeights([542.29, 615]), [88, 100]);
  assert.deepEqual(barHeights([0, 0]), [0, 0]);
  assert.deepEqual(scheduleDate("2026-10-02"), { month: "OCT", day: "2", weekday: "金" });
});
test("English schedule dates are the U.S. Eastern date of the event; Japanese keeps the Japan date (owner, Dec 12: P03)", () => {
  const broadcom = { date: "2026-12-10", name: "Broadcom earnings (after U.S. market close)", comment: "", at: "2026-12-09T21:00:00Z" };
  assert.equal(scheduleDay(broadcom, "ja"), "2026-12-10");
  assert.equal(scheduleDay(broadcom, "en"), "2026-12-09");
  assert.deepEqual(scheduleDate(scheduleDay(broadcom, "en"), "en"), { month: "DEC", day: "9", weekday: "Wed" });
  assert.equal(scheduleDay({ date: "2026-12-10", at: "2026-12-10T13:30:00Z" }, "en"), "2026-12-10", "CPI at 08:30 New York");
  assert.equal(easternDate("2026-07-01T03:30:00Z"), "2026-06-30", "summer time: UTC−4");
  assert.equal(scheduleDay({ date: "2026-12-10" }, "en"), "2026-12-10", "an item without its moment keeps its date");
  assert.equal(scheduleDay({ date: "2026-12-10", at: "nonsense" }, "en"), "2026-12-10");
  assert.match(read("app/research/weekly/issues.tsx"), /scheduleDate\(scheduleDay\(item, ja \? "ja" : "en"\), ja \? "ja" : "en"\)/);
});
test("the weekly route is PRO-only for reading, owner-only for drafts and actions, and never marks a person's edit as automatic", () => {
  const route = read("app/api/research/weekly-issues/route.ts");
  assert.match(route, /pro-required/); assert.match(route, /owner-required/);
  assert.match(route, /auto: false/);
  assert.match(route, /RESEARCH_EDITOR_TOKEN/);
  assert.match(read("proxy.ts"), /\/api\/research\/weekly-issues/);
});
test("the screen has the past-issues list, no source list (owner, Dec 14), and an off-by-default auto switch", () => {
  const screen = read("app/research/weekly/issues.tsx");
  for (const text of ["これまでの号", "さらに前の号を見る", "最新", "今週のひとこと", "確認なしで自動公開"]) assert.ok(screen.includes(text), text);
  assert.ok(!screen.includes("styles.sources") && !screen.includes('"出典"'), "no 出典 fold under the issue");
  assert.equal((screen.match(/<details/g) ?? []).length, 4, "the owner's draft, its closed review memo fold, the closed old-drafts fold and the closed archive");
  assert.ok(!screen.includes("毎週木曜"));
});
test("a past issue is two rows: number, date and 最新 above, the short title on one line below (owner, Dec 6)", () => {
  const screen = read("app/research/weekly/issues.tsx"), css = read("app/research/weekly/issues.module.css");
  assert.match(css, /\.past li button\{display:grid;grid-template-columns:auto auto 1fr auto;grid-template-areas:"number date \. latest" "title title title title";/);
  assert.match(css, /\.past li b\{grid-area:number;font-size:14px;font-weight:700;color:#e7c982\}/);
  assert.match(css, /\.past li span\{grid-area:date;font:12px ui-monospace,monospace;color:#8a8f9a\}/);
  assert.match(css, /\.past li em\{grid-area:title;font-style:normal;font-size:13\.5px;min-width:0;white-space:nowrap;overflow:hidden;color:#e8e6e0\}/);
  assert.match(css, /\.past li i\{grid-area:latest;justify-self:end;/);
  assert.match(css, /\.past li button\[aria-current=true\]\{border-color:#8f7851\}/, "the open issue keeps its gold frame");
  // 最新 only on the latest issue; a title that would not fit one line is replaced by the number and date, never wrapped or cut with "…".
  assert.match(screen, /\{item\.number === latest && <i>\{ja \? "最新" : "Latest"\}<\/i>\}/);
  assert.match(screen, /fallback=\{`\$\{ja \? `第\$\{item\.number\}号` : `Issue \$\{item\.number\}`\} · \$\{shortDate\(item\.date\)\}`\}/);
  assert.match(screen, /element\.scrollWidth > element\.clientWidth \+ 1\) setTooLong\(text\)/);
  assert.doesNotMatch(screen.slice(screen.indexOf("function ListTitle"), screen.indexOf("/** The issue as an English reader")), /…|\.\.\./);
  // Picking an issue still opens it.
  assert.match(screen, /onClick=\{\(\) => \{ setNumber\(item\.number\); setPreview\(null\); setPick\(false\); \}\}/);
});
test("the weekly-draft notice setting is the owner's alone", () => {
  assert.match(read("app/research/notification-page-view.tsx"), /p\.owner && <>/);
  assert.match(read("app/api/research/notifications/route.ts"), /weeklyDraft === true \&\& !member\.isAdmin/);
});

test("the owner can turn the weekly auto-draft on and try one now (Nov 4)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  for (const text of ["毎週土曜に下書きを自動で作る", "今すぐ下書きを作る", "generateEnabled", "generateHour", "AIの設定がまだ終わっていません"]) assert.ok(screen.includes(text), text);
  assert.match(read("app/api/research/weekly-issues/route.ts"), /generate: "\/admin\/weekly\/generate"/);
  assert.ok(!/checked=\{generateEnabled \?\? true\}/.test(screen), "off unless the owner turns it on");
});

test("the weekly title stays on one line and the issue carries gold-brown frames, a rule after each heading and coloured outlooks (Nov 4)", () => {
  assert.match(read("app/research/weekly/issues.tsx"), /<ResearchToolShell desk compactTitle /);
  assert.match(read("app/research/research-tool-shell.tsx"), /compactTitle \? styles\.compactTitle/);
  assert.match(read("app/research/research-tools.module.css"), /\.desk h1\.compactTitle\{[^}]*white-space:nowrap/);
  const css = read("app/research/weekly/issues.module.css");
  for (const text of ["border:1px solid #4a3d20", ".part h3::after", ".val_up", ".val_down"]) assert.ok(css.includes(text), text);
  assert.ok(!/\.part\{[^}]*#2a3140/.test(css), "no blue-grey frame on a part");
});

test("the owner's review memo is grouped apart from the body, with a one-line count first (Nov 12)", () => {
  const memo = groupNotes([
    "【定型文】見出しは、AIの文が事実確認に通らなかったため、定型文にしています。〔changed-negation〕",
    "【要確認】「雇用統計は強め」は、数字が資料と合わないため載せていません。〔unsupported-number〕",
    "【取得なし】今週の決算が、集まっていません。",
    "【AI省略】AIが載せなかった話題: QCOM",
  ]);
  assert.deepEqual(memo.groups.map(g => g.kind), ["attention", "substituted", "missing", "omitted"]);
  assert.equal(memo.summary, "要対応 2件(確認メモ 計4件)");
  assert.deepEqual(memo.substituted, { headline: true, lead: false });
  assert.equal(memo.groups[1].lines[0].code, "changed-negation");
  assert.ok(!memo.groups[1].lines[0].text.includes("changed-negation"), "the code is kept apart from the sentence");
  assert.equal(groupNotes([]).summary, "確認メモはありません。");
  assert.equal(groupNotes(["【取得なし】x"]).summary, "確認メモ 1件(要対応はありません)");
  // Drafts saved before the tags still sort sensibly.
  const old = groupNotes(["見出しはAIの文が確認に通らなかったため、定型文にしています（changed-negation）", "ここは取れませんでした: numbers", "数字が食い違った: 雇用統計は強め", "QCOMの決算数値は、論点を絞るため掲載を見送りました。"]);
  assert.deepEqual(old.counts, { attention: 1, substituted: 1, missing: 1, omitted: 1, verified: 0 });
  assert.equal(old.groups[1].lines[0].code, "changed-negation");
});
test("the computed market figures are listed in the memo with their source and are not counted as to-do (Nov 21)", () => {
  const memo = groupNotes(["【検証】QQQ 週間-10.5% = 2026-11-20終値 608.45 ÷ 2026-11-13終値 679.89 − 1。出典: Twelve Data の日足終値", "【取得なし】x"]);
  assert.deepEqual(memo.groups.map(g => g.kind), ["missing", "verified"]);
  assert.equal(memo.groups[1].title, "検証用の数字(出典と計算)");
  assert.equal(memo.summary, "確認メモ 2件(要対応はありません)");
});
test("the draft shows the memo apart from the issue and the issue groups its parts by section (Nov 12)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  for (const text of ["groupNotes(value.notes)", "確認メモ(", "読者には見えません", "要対応", "SECTION_TITLES", "定型文: "]) assert.ok(screen.includes(text), text);
  const view = screen.slice(screen.indexOf("export function IssueView"), screen.indexOf("const send"));
  assert.ok(!view.includes("notes"), "the reader's view never touches the owner's notes");
  assert.ok(screen.indexOf("<IssueView issue={value} />") < screen.indexOf("styles.memo}"), "the memo comes after the issue");
});

test("the issue draws its diagrams from checked data: takeaway icon cards, result/forecast/previous bars, a day strip (Nov 13)", () => {
  const screen = read("app/research/weekly/issues.tsx"), css = read("app/research/weekly/issues.module.css");
  for (const text of ["function Takeaways", "function Compare", "styles.strip", "KindIcon", "part.compare", "part.items"]) assert.ok(screen.includes(text), text);
  for (const text of [".takeaways", ".compare", ".cmpMain", ".strip"]) assert.ok(css.includes(text), text);
  assert.ok(!/https?:\/\/[^"']*(tradingview|chart)/i.test(screen), "no external chart service");
  assert.ok(screen.includes("items.map(item => item.text).join") || screen.includes("part.items.map(item => item.text)"), "edited takeaway text falls back to plain lines");
});

test("the owner's drafts: the newest per date stays a card, older or superseded ones fold away (Nov 15)", () => {
  const d = (id, date, createdAt) => ({ id, date, createdAt });
  const drafts = [d("a", "2026-11-14", "2026-11-14T01:00:00.000Z"), d("b", "2026-11-14", "2026-11-14T03:00:00.000Z"), d("c", "2026-11-14", "2026-11-14T02:00:00.000Z"),
    d("e", "2026-11-21", "2026-11-21T00:00:00.000Z"), d("f", "2026-11-07", "2026-11-07T00:00:00.000Z"), d("g", "2026-10-31", "2026-10-31T00:00:00.000Z")];
  const { current, older } = arrangeDrafts(drafts, "2026-11-07");
  assert.deepEqual(current.map(x => x.id), ["e", "b"], "one card per date, newest date first, the latest-made draft of that date");
  assert.deepEqual(older.map(x => x.id), ["c", "a", "f", "g"], "superseded drafts and drafts on or before the latest published issue are folded");
  assert.deepEqual(arrangeDrafts(drafts, null).current.map(x => x.id), ["e", "b", "f", "g"]);
  assert.deepEqual(arrangeDrafts([], null), { current: [], older: [] });
});

test("the owner reads the issue on top and manages drafts below; readers see no draft (Nov 15)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  for (const text of ["過去の下書き（{older.length}件）", "確認待ちの下書き", "毎週土曜に下書きを自動で作る", "arrangeDrafts(drafts, latestPublished, publishedAt)", "上で読者の見え方を確認", "読者にはまだ見えません", "削除"]) assert.ok(screen.includes(text), text);
  const panel = screen.slice(screen.indexOf("function OwnerPanel"), screen.indexOf("export default function WeeklyIssues"));
  assert.ok(panel.indexOf("確認待ちの下書き") < panel.indexOf("過去の下書き") && panel.indexOf("過去の下書き") < panel.indexOf("毎週土曜に下書きを自動で作る"), "cards, then the fold, then the settings");
  assert.match(panel, /<details className=\{styles\.oldDrafts\}>/, "the old drafts fold is closed by default");
  assert.match(screen, /window\.confirm\(`\$\{shortDate\(draft\.date\)\}の古い下書き/, "deleting an old draft asks first");
  const page = screen.slice(screen.indexOf("export default function WeeklyIssues"));
  assert.ok(page.indexOf("<IssueView issue={reviewing}") < page.indexOf("<OwnerPanel"), "the issue comes before the management area");
  assert.match(page, /const reviewing = ownerView && owner \?/, "a draft is shown on top only in the owner's view");
  assert.match(page, /const ownerView = ownerMode \|\| \(!settled && initialOwner !== undefined\);/, "the server's owner check decides only until the membership display starts");
  assert.match(page, /\{ownerView && owner && <OwnerPanel/);
  const css = read("app/research/weekly/issues.module.css");
  for (const rule of [".oldDrafts li{display:flex;flex-wrap:wrap", ".previewBar{display:flex;flex-wrap:wrap", "min-width:0"]) assert.ok(css.includes(rule), rule);
});

test("both owner accounts keep full access to the weekly issue and its drafts (Nov 15)", () => {
  assert.ok(isOwnerAccount(OWNER_ACCOUNT_ID) && isOwnerAccount(PRODUCTION_OWNER_ACCOUNT_ID));
  assert.ok(!isOwnerAccount("user_someone_else"));
  const route = read("app/api/research/weekly-issues/route.ts");
  assert.match(route, /member\.plan !== "pro" && !member\.isAdmin/, "the owner reads every issue whatever the plan");
  assert.match(route, /if \(!member\.isAdmin\) return reply\(403, \{ ok: false, error: "owner-required" \}\)/, "drafts are the owner's alone");
  const server = read("lib/membership/server.ts");
  assert.match(server, /isOwnerAccount\(userId\) && isAdmin/, "owner mode comes from the owner account ids");
  assert.match(server, /ownerMode \? "pro"/, "an owner account in owner mode reads as PRO");
});

test("making another draft by hand asks first; nothing else asks the AI again (Nov 15; Dec 19: just 「新しく下書きを作りますか?」)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  const make = screen.slice(screen.indexOf("const makeNow"), screen.indexOf("const toggle = async"));
  assert.match(make, /window\.confirm\("新しく下書きを作りますか\?"\)\) return;\s*setBusy\(true\)/, "one short question before the request");
  assert.equal((screen.match(/send\("generate"/g) ?? []).length, 1, "only the owner's button asks for a new draft");
});
test("「今すぐ下書きを作る」 asks once only (owner, Dec 19: 「新しく作る⇒確認⇒確認⇒確認ってアホなん？」)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  const make = screen.slice(screen.indexOf("const makeNow"), screen.indexOf("const makeAnyway"));
  assert.equal((make.match(/window\.confirm\(/g) ?? []).length, 1, "one question");
  assert.match(make, /await request\(true\)/, "sent with confirm, so the 「すでにあります」 step and its second question never come");
});

test("prices keep two decimals and the week's moves are drawn around zero (owner, Nov 21)", () => {
  assert.equal(formatNumber(79.3, 2), "79.30");
  assert.equal(formatNumber(58951.5, 2), "58,951.50");
  assert.equal(formatNumber(79.3), "79.3", "cards without digits are unchanged");
  assert.deepEqual(moveWidths([-10.5, -21, 4.2, 0]), [50, 100, 20, 0]);
  assert.equal(signedPercent(-10.5), "−10.5%");
  assert.equal(signedPercent(3), "+3.0%");
  const screen = read("app/research/weekly/issues.tsx");
  for (const text of ['part.type === "moves"', "<svg", "formatNumber(card.value, card.digits)", "aria-label"]) assert.ok(screen.includes(text), text);
});

test("one published issue per week: publishing asks before replacing, the archive restores and deletes (owner, Nov 29)", async () => {
  const screen = read("app/research/weekly/issues.tsx");
  const once = screen.slice(screen.indexOf("async function publishOnce"), screen.indexOf("async function publishDraft"));
  assert.match(once, /error !== "weekly-week-published"\) return first;/, "an ordinary publish goes through unchanged");
  assert.match(once, /window\.confirm\("この週の号は、すでに公開されています。[^"]*アーカイブに残り[^"]*"\)/, "replacing is the owner's explicit choice");
  assert.match(once, /send\("publish", \{ id, replace: true \}\)/);
  assert.match(screen, /await publishOnce\(value\.id\)/, "the draft card's 公開 uses the same check");
  assert.match(screen, /return saved\.ok \? publishOnce\(value\.id\) : saved;/, "and so does the 公開 above the issue");
  const panel = screen.slice(screen.indexOf("function OwnerPanel"), screen.indexOf("export default function WeeklyIssues"));
  assert.ok(panel.indexOf("過去の下書き") < panel.indexOf("アーカイブ（{archive.length}件）") && panel.indexOf("アーカイブ（") < panel.indexOf("毎週土曜に下書きを自動で作る"));
  const line = screen.slice(screen.indexOf("function OldDraft"), screen.indexOf("function OwnerPanel"));
  for (const text of ['send("restore", { id: draft.id })', "この版に戻す", "見る", "削除"]) assert.ok(line.includes(text), text);
  const route = read("app/api/research/weekly-issues/route.ts");
  assert.match(route, /restore: "\/admin\/weekly\/restore"/);
  const { ownerState } = await import("../app/research/weekly/owner-state.ts");
  assert.deepEqual(ownerState({ drafts: [], settings: {} }).archive, [], "an older monitor without an archive still loads");
  assert.deepEqual(ownerState({ drafts: [], archive: [{ id: "x" }], settings: {} }).archive, [{ id: "x" }]);
});

test("「今すぐ作る」 has an optional 「直してほしいところ」 line, and the draft shows what was asked (owner, Nov 29)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  const make = screen.slice(screen.indexOf("function GenerateNow"), screen.indexOf("function OldDraft"));
  assert.match(make, /<span>直してほしいところ（空欄でもOK）<\/span><input type="text" value=\{ask\} maxLength=\{200\}/);
  assert.match(make, /const \[ask, setAsk\] = useState\(""\);/, "empty by default");
  assert.match(make, /\.\.\.\(note \? \{ request: note \} : \{\}\)/, "sent only when filled, with both the first and the confirmed press");
  assert.match(screen, /\{value\.request && <p className=\{styles\.askLine\}>この下書きを作るときの依頼: \{value\.request\}<\/p>\}/);
  const css = read("app/research/weekly/issues.module.css");
  assert.ok(css.includes(".ask input{min-height:44px;width:100%;box-sizing:border-box") && css.includes("font-size:16px"), "fits a phone and does not zoom on focus");
});

test("the photo pair stands in one column on phones at the same text sizes, and the takeaways carry the week's breadth (owner, Dec 19)", () => {
  const css = read("app/research/weekly/issues.module.css");
  const phone = css.slice(css.indexOf("「写真2枚のところ、スマホだと2行になってる」"));
  assert.match(phone, /@media \(max-width:600px\)\{\s*\.photos\{grid-template-columns:minmax\(0,1fr\);gap:16px\}\s*\.photos img\{aspect-ratio:16\/9\}\s*\}/);
  assert.ok(!/@media \(max-width:600px\)\{\s*\.photos[^}]*font-size/.test(phone), "no smaller text to make it fit");
  assert.ok(css.includes(".photos figcaption small{order:1;margin-left:auto;min-width:0;text-align:right;font-size:10.5px"), "the credit keeps its size");
  const screen = read("app/research/weekly/issues.tsx");
  const takeaways = screen.slice(screen.indexOf("function BreadthBar"), screen.indexOf("/** Result / forecast / previous"));
  assert.match(takeaways, /Tech Phase が追う\$\{value\.watched \?\? value\.total\}銘柄の今週/, "the owner's 22, not only those counted");
  assert.match(takeaways, /は米国の終値がないため、\$\{value\.total\}銘柄で数えています/, "what is counted, said under the bar");
  assert.match(takeaways, /part\.breadth && part\.breadth\.total > 0 \? <BreadthBar/);
  assert.ok(takeaways.includes("</ol>{breadth}</>") && takeaways.includes("</p>{breadth}</>"), "shown under the cards and under edited lines alike");
  for (const name of [".breadth{", ".breadthBar{", ".breadthUp{", ".breadthDown{"]) assert.ok(css.includes(name), name);
});

test("a draft remade for the published week is to review, times in Japan time (owner, Dec 19)", () => {
  const drafts = [{ id: "old", date: "2026-12-19", createdAt: "2026-12-19T00:10:00Z" }, { id: "new", date: "2026-12-19", createdAt: "2026-12-19T06:44:00Z" }];
  const { current, older } = arrangeDrafts(drafts, "2026-12-19", "2026-12-19T01:00:00Z");
  assert.deepEqual(current.map(d => d.id), ["new"], "made after the published issue: to review");
  assert.deepEqual(older.map(d => d.id), ["old"]);
  assert.deepEqual(arrangeDrafts(drafts, "2026-12-19").current, [], "without the publish time, as before");
  assert.equal(jstStamp("2026-12-19T06:44:00Z"), "12/19 15:44");
  assert.equal(jstStamp("2026-12-31T16:05:00Z"), "1/1 01:05");
  const screen = read("app/research/weekly/issues.tsx");
  assert.ok(!screen.includes('createdAt.slice(5, 16)'), "no UTC clock shown");
  assert.ok(screen.includes("下書きができました"), "says when the draft is ready");
});

test("the published issue can be opened as a draft and each takeaway card edited (owner, Dec 19)", () => {
  const screen = read("app/research/weekly/issues.tsx");
  assert.ok(screen.includes("この号を下書きにして直す"), "a button on the published issue");
  assert.match(screen, /send\("draft", \{ id: null, date: shown\.date, headline: shown\.headline, lead: shown\.lead, parts: shown\.parts, sources: shown\.sources/, "a new draft with the same content");
  assert.ok(screen.includes("このカードを外す"), "a card can be removed");
  assert.match(screen, /body: items\.map\(p => `・\$\{p\.text\}`\)\.join\("\\n"\)/, "the body follows the cards, so they stay cards");
});

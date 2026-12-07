// Owner's pack login-check-market-1130 (Nov 30): the signed-in ✓ on the header, the note right after signing in, and the market's
// closed-day band with a countdown to the next pre-market.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { claimSignedInNote, SIGNED_IN_NOTE_KEY, SIGNED_IN_NOTE_MS, SIGNED_IN_NOTE_TEXT } from "../lib/research/signed-in-note.ts";
import { closedDayClose, closedDayCloseLabel, nextPreMarketOpen, preMarketCountdown, preMarketCountdownLead } from "../lib/research/us-market-session.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const fn = (src, name) => { const at = src.indexOf(`function ${name}(`); assert.ok(at >= 0, name); const end = src.indexOf("\n}\n", at); return src.slice(at, end); };

test("header ✓: never a name or an e-mail address, on the phone or the PC", () => {
  const header = read("app/research/site-header.tsx");
  for (const word of ["useInitial", "useUser", "fullName", "firstName", "username", "emailAddress", "MenuInitial", "AccountInitial"]) assert.ok(!header.includes(word), word);
  const check = fn(header, "MenuCheck"), account = fn(header, "AccountMark"), note = fn(header, "SignedInNote");
  for (const part of [check, account, note]) assert.doesNotMatch(part, /\buser\b|email|e-mail|initial|fullName/i);
  assert.match(check, /<span className=\{styles\.menuCheck\} data-gold=\{gold \|\| undefined\} data-signed-mark="phone" aria-hidden="true"><CheckMark \/><\/span>/);
  assert.match(header, /\{signedIn === true && <MenuCheck gold=\{member\} \/>\}/);
  // PC: a person mark in the round icon, mint for FREE and gold for PRO; the owner counts as PRO here (operator access).
  assert.match(account, /<circle cx="12" cy="9" r="4" \/><path d="M4\.5 20a7\.5 7\.5 0 0 1 15 0" \/>/);
  assert.match(header, /const member = ownerAccount \|\| plan === "pro";/);
  assert.match(header, /<SignInEntry ja=\{ja\} gold=\{member\} \/>/);
  const css = read("app/research/site-header.module.css");
  // Same place, size and colours as the initial it replaces: 18px, mint for FREE, gold for PRO with a dark ✓.
  assert.match(css, /\.menuCheck \{ position:absolute; right:-5px; bottom:-4px; display:grid; place-items:center; width:18px; height:18px; border-radius:50%; background:#2fbf8f; color:#fff;/);
  assert.match(css, /\.menuCheck\[data-gold\] \{ background:linear-gradient\(135deg,#f3d98b,#c9a14e\); color:#1a1305; \}/);
  assert.match(css, /\.menuCheck svg, \.noteCheck svg \{ width:11px; height:11px; fill:none; stroke:currentColor; stroke-width:3\.6;/);
  assert.match(css, /\.accountIcon\[data-gold\] \{[^}]*color:var\(--gold\); \}/);
});

function memoryStorage() {
  const map = new Map();
  return { getItem: key => map.has(key) ? map.get(key) : null, setItem: (key, value) => { map.set(key, String(value)); }, map };
}

test("signed-in note: shown once per device, never again; blocked storage shows nothing", () => {
  const storage = memoryStorage();
  assert.equal(claimSignedInNote(storage), true);
  assert.ok(storage.map.has(SIGNED_IN_NOTE_KEY));
  assert.equal(claimSignedInNote(storage), false);
  assert.equal(claimSignedInNote(storage), false);
  assert.equal(claimSignedInNote(null), false);
  assert.equal(claimSignedInNote({ getItem: () => { throw new Error("blocked"); }, setItem: () => {} }), false);
  assert.equal(claimSignedInNote({ getItem: () => null, setItem: () => { throw new Error("quota"); } }), false);
});

test("signed-in note: the owner's words in Japanese and English, about 4 seconds, any tap closes it, FREE and PRO styles", () => {
  assert.deepEqual(SIGNED_IN_NOTE_TEXT.ja, { title: "ログインしました", before: "右上の", after: "がログイン中の印です" });
  assert.equal(`${SIGNED_IN_NOTE_TEXT.en.before}✓${SIGNED_IN_NOTE_TEXT.en.after}`, "The ✓ at the top right means you're signed in");
  assert.equal(SIGNED_IN_NOTE_TEXT.en.title, "Signed in");
  assert.equal(SIGNED_IN_NOTE_MS, 4000);
  const header = read("app/research/site-header.tsx"), note = fn(header, "SignedInNote");
  assert.match(header, /\{signedIn === true && settled && <SignedInNote ja=\{ja\} gold=\{member\} \/>\}/);
  assert.match(note, /if \(!claimSignedInNote\(storage\)\)/);
  assert.match(note, /signedNoteUntil = Date\.now\(\) \+ SIGNED_IN_NOTE_MS;/);
  assert.match(note, /timer = setTimeout\(leave, signedNoteUntil - Date\.now\(\)\);/);
  assert.match(note, /window\.addEventListener\("pointerdown", leave, \{ capture: true, once: true \}\)/);
  assert.match(note, /querySelectorAll<HTMLElement>\("\[data-signed-mark\]"\)/);
  const css = read("app/research/site-header.module.css");
  assert.match(css, /\.signedNote \{ position:fixed;[^}]*background:#10202c; border:1px solid rgba\(63,220,176,\.42\);/);
  assert.match(css, /\.signedNote\[data-gold\] \{ background:#241d10; border-color:rgba\(217,180,106,\.62\); \}/);
  assert.match(css, /\.noteCheck \{[^}]*width:13px; height:13px;[^}]*background:#2fbf8f; color:#fff; \}/);
});

const at = iso => new Date(iso);
const left = (iso, ja = true) => preMarketCountdown(nextPreMarketOpen(at(iso)) - Date.parse(iso), ja);

test("countdown: weekends count to Monday 04:00 New York time, with the days in front from 24 hours on", () => {
  // Sat Nov 28 15:00 JST (01:00 EST): the band shows Friday's close; Monday 04:00 EST = Mon 18:00 JST.
  assert.deepEqual(closedDayClose(at("2026-11-28T06:00:00Z")), { month: 11, day: 27, weekday: 5 });
  assert.equal(nextPreMarketOpen(at("2026-11-28T06:00:00Z")), Date.parse("2026-11-30T09:00:00Z"));
  assert.equal(left("2026-11-28T06:00:00Z"), "2日 3:00:00");
  assert.equal(left("2026-11-28T06:00:00Z", false), "2d 3:00:00");
  assert.equal(left("2026-11-29T11:47:59Z"), "21:12:01"); // Sunday evening New York
});

test("countdown: Monday daytime in Japan (still Sunday night in New York) counts to 18:00 JST", () => {
  // Owner, overnight-1207: from 21:00 ET on Sunday (Mon 11:00 JST) the overnight session runs, so the closed-day band ends there.
  assert.equal(closedDayClose(at("2026-11-30T02:47:59Z")), null);
  assert.deepEqual(closedDayClose(at("2026-11-30T01:47:59Z")), { month: 11, day: 27, weekday: 5 }); // Mon 10:47:59 JST
  assert.equal(left("2026-11-30T02:47:59Z"), "6:12:01"); // Mon 11:47:59 JST, the owner's example (the time to the pre-market itself)
  assert.equal(left("2026-11-30T08:59:59.400Z"), "0:00:01"); // the last second shown
  assert.equal(nextPreMarketOpen(at("2026-11-30T08:59:59Z")), Date.parse("2026-11-30T09:00:00Z"));
  // At 0 the band gives way to the usual pre-market line.
  assert.equal(closedDayClose(at("2026-11-30T09:00:00Z")), null);
});

test("countdown: daylight saving time (04:00 EDT = 08:00 UTC) and the two change-over weekends", () => {
  assert.equal(nextPreMarketOpen(at("2026-07-11T12:00:00Z")), Date.parse("2026-07-13T08:00:00Z"));
  assert.equal(left("2026-07-11T12:00:00Z"), "1日 20:00:00");
  // Clocks go back on Sun Nov 1, 2026: Saturday is EDT, Monday's 04:00 is EST.
  assert.equal(nextPreMarketOpen(at("2026-10-31T12:00:00Z")), Date.parse("2026-11-02T09:00:00Z"));
  assert.equal(left("2026-10-31T12:00:00Z"), "1日 21:00:00");
  // Clocks go forward on Sun Mar 8, 2026: Saturday is EST, Monday's 04:00 is EDT.
  assert.equal(nextPreMarketOpen(at("2026-03-07T12:00:00Z")), Date.parse("2026-03-09T08:00:00Z"));
  assert.equal(left("2026-03-07T12:00:00Z"), "1日 20:00:00");
});

test("countdown: NYSE holidays are skipped with the same calendar as the band", () => {
  assert.equal(nextPreMarketOpen(at("2026-11-26T15:00:00Z")), Date.parse("2026-11-27T09:00:00Z")); // Thanksgiving → Friday
  assert.equal(left("2026-11-26T15:00:00Z"), "18:00:00");
  assert.equal(nextPreMarketOpen(at("2026-04-03T15:00:00Z")), Date.parse("2026-04-06T08:00:00Z")); // Good Friday → Monday (EDT)
  assert.equal(left("2026-04-03T15:00:00Z"), "2日 17:00:00");
  assert.equal(nextPreMarketOpen(at("2027-01-16T15:00:00Z")), Date.parse("2027-01-19T09:00:00Z")); // MLK weekend → Tuesday
  assert.equal(nextPreMarketOpen(at("2027-12-24T15:00:00Z")), Date.parse("2027-12-27T09:00:00Z")); // Christmas (observed Friday) → Monday
  // The day after a holiday, before 04:00: today's pre-market.
  assert.equal(nextPreMarketOpen(at("2026-11-27T08:30:00Z")), Date.parse("2026-11-27T09:00:00Z"));
});

test("countdown format: hours:minutes:seconds, rounded up to the second, days only from 24 hours", () => {
  assert.equal(preMarketCountdown(0, true), "0:00:00");
  assert.equal(preMarketCountdown(-5000, true), "0:00:00");
  assert.equal(preMarketCountdown(1, true), "0:00:01");
  assert.equal(preMarketCountdown(86_399_000, true), "23:59:59");
  assert.equal(preMarketCountdown(86_400_000, true), "1日 0:00:00");
  assert.equal(preMarketCountdown(86_400_000 + 76_321_000, true), "1日 21:12:01");
  assert.equal(preMarketCountdown(86_400_000 + 76_321_000, false), "1d 21:12:01");
});

test("closed-day band: one line — the close, a thin rule, 「プレ開始まで」 and the countdown; no 「・」, no wrapping", () => {
  assert.equal(closedDayCloseLabel({ month: 11, day: 27, weekday: 5 }, true), "11/27(金)終値");
  assert.equal(closedDayCloseLabel({ month: 11, day: 27, weekday: 5 }, false), "Nov 27 (Fri) close");
  assert.equal(preMarketCountdownLead(true), "プレ開始まで");
  assert.equal(preMarketCountdownLead(false), "Pre-market in");
  const board = read("app/research/price/market-board.tsx"), band = fn(board, "ClosedBand");
  assert.ok(!band.includes("・"));
  assert.match(band, /const now = useSecond\(\) \?\? minute;/);
  assert.match(band, /if \(left <= 0\) return open;/);
  assert.match(band, /<span className=\{styles\.closedText\}>\{closedDayCloseLabel\(close, ja\)\}<\/span>\n    <i className=\{styles\.closedRule\} aria-hidden="true" \/>\n    <span className=\{styles\.closedText\}>\{overnight \? overnightCountdownLead\(ja\) : preMarketCountdownLead\(ja\)\}<\/span>\n    <b className=\{styles\.countdown\}>\{preMarketCountdown\(left, ja\)\}<\/b>/);
  // Owner, overnight-1207: the band counts down to the next session start, the overnight session's 21:00 when it comes first.
  assert.match(board, /bandClose && now !== null && opens \? <ClosedBand ja=\{ja\} close=\{bandClose\} opensAt=\{opens\.at\} overnight=\{opens\.overnight\}/);
  assert.match(board, /const extSlot = phase !== null && !closedDay && /); // no after-hours line on a closed day, as before
  const css = read("app/research/price/board.module.css");
  assert.match(css, /\.state\[data-closed-band\]\{flex-wrap:nowrap;padding:7px 6px 5px\}/);
  assert.match(css, /\.closedBand\{display:flex;align-items:center;justify-content:center;[^}]*white-space:nowrap;line-height:1\}/);
  assert.match(css, /\.closedText\{display:inline-flex;align-items:center;font-size:12px;line-height:1;color:#8c98ab\}/);
  assert.match(css, /\.closedRule\{display:block;flex:none;width:1px;height:10px;margin:0 7px;/);
  assert.match(css, /\.countdown\{display:inline-flex;align-items:center;margin-left:7px;font:700 13\.5px\/1 "IBM Plex Mono"[^}]*color:#4fe3a6\}/);
});

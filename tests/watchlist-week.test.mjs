import test from "node:test";
import assert from "node:assert/strict";
import { weekSummary, cleanTickers, signedPercent, tileDirection, tilePercent, weekBounds, weekChange, WEEK_TICKER_LIMIT } from "../lib/research/watchlist-week.ts";
import { proPageAllowed } from "../lib/membership/pro-access.ts";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";

const stock = (ticker, week) => ({ ticker, returns: week === undefined ? {} : { "1w": week } });

test("every priced stock is ranked by its week, news or no news; unpriced ones are counted as missing", () => {
  const summary = weekSummary([stock("A", 3.2), stock("B", -4.5), stock("C", 0), stock("D", 11), stock("X", 50), stock("E")], ["A", "B", "C", "D", "E", "F"]);
  assert.deepEqual(summary.ranked.map(item => item.ticker), ["D", "A", "C", "B"]); // X is not on the list
  assert.deepEqual([summary.up, summary.down, summary.flat, summary.covered, summary.missing], [2, 1, 1, 4, 2]);
});

test("the ticker query is validated, unique, sorted and capped", () => {
  assert.deepEqual(cleanTickers("nvda, AMD,NVDA,<script>,BRK.B,,"), ["AMD", "BRK.B", "NVDA"]);
  assert.deepEqual(cleanTickers(null), []);
  assert.equal(cleanTickers(Array.from({ length: 300 }, (_, i) => `T${String(i).padStart(3, "A")}`).join(",")).length <= WEEK_TICKER_LIMIT, true);
  assert.equal(signedPercent(-1.234), "−1.23%");
  assert.equal(signedPercent(5), "+5.00%");
});

test("every signed-in member gets the ranking, FREE too (owner, Dec 2); signed out is asked to sign in (source check; tests/notebook-free-1202.test.mjs calls the route)", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../app/api/research/notebook-week/route.ts", import.meta.url), "utf8");
  assert.match(route, /Response\.json\(\{ ok: true, from, asOf, \.\.\.summary \}/);
  assert.match(route, /status: 401/);
  assert.doesNotMatch(route, /proPageAllowed/);
});

// Production, Nov 29 (Thanksgiving week): the page said 11/23 – 11/27, but the move was measured five trading days back, from the
// Thursday 11/19 close, because 11/26 had no session. NVDA showed +3.1%; the week's real move (11/20 close to 11/27 close) was +19.9%.
const thanksgiving = [
  { date: "2026-11-27", close: 150.49 }, { date: "2026-11-25", close: 149.3 }, { date: "2026-11-24", close: 155.38 }, { date: "2026-11-23", close: 165.05 },
  { date: "2026-11-20", close: 125.53 }, { date: "2026-11-19", close: 145.98 }, { date: "2026-11-18", close: 150.96 },
];
const at = iso => Date.parse(iso);

test("the week shown is the week measured: last close of Monday-Friday against the close before that Monday", () => {
  const week = weekBounds(at("2026-11-29T12:00:00+09:00")); // Sunday in Japan
  assert.deepEqual(week, { monday: "2026-11-23", friday: "2026-11-27" });
  const move = weekChange(thanksgiving, week.monday, week.friday);
  assert.equal(move.base, "2026-11-20");
  assert.equal(move.end, "2026-11-27");
  assert.equal(tilePercent(move.change), "+19.9%");
  assert.ok(Math.abs(move.change - (150.49 / 125.53 - 1) * 100) < 1e-9);
});

test("the week follows the notebook's own window: last week on Monday and Tuesday in Japan, this week from Wednesday", () => {
  assert.deepEqual(weekBounds(at("2026-11-30T10:00:00+09:00")), { monday: "2026-11-23", friday: "2026-11-27" });
  assert.deepEqual(weekBounds(at("2026-12-01T23:59:00+09:00")), { monday: "2026-11-23", friday: "2026-11-27" });
  assert.deepEqual(weekBounds(at("2026-12-02T00:01:00+09:00")), { monday: "2026-11-30", friday: "2026-12-04" });
  // Monday in Japan, with the new week's first U.S. session already in the series: the finished week is still what is measured.
  const withMonday = [{ date: "2026-11-30", close: 200 }, ...thanksgiving];
  assert.equal(weekChange(withMonday, "2026-11-23", "2026-11-27").end, "2026-11-27");
  // Wednesday in Japan: Monday and Tuesday's sessions against the previous Friday.
  const midweek = [{ date: "2026-12-01", close: 160 }, { date: "2026-11-30", close: 155 }, ...thanksgiving];
  const move = weekChange(midweek, "2026-11-30", "2026-12-04");
  assert.equal(move.base, "2026-11-27");
  assert.ok(Math.abs(move.change - (160 / 150.49 - 1) * 100) < 1e-9);
});

test("no close inside the week, or no close before it: no move (counted as missing, never guessed)", () => {
  assert.equal(weekChange(thanksgiving, "2026-11-30", "2026-12-04"), null);
  assert.equal(weekChange([{ date: "2026-11-27", close: 10 }], "2026-11-23", "2026-11-27"), null);
  assert.equal(weekChange([{ date: "2026-11-27", close: 10 }, { date: "2026-11-20", close: 0 }], "2026-11-23", "2026-11-27"), null);
});

test("tiles: the sign and colour follow the figure shown, so a tiny fall is 0.0%, not −0.0% in red", () => {
  assert.equal(tilePercent(-0.02), "0.0%");
  assert.equal(tileDirection(-0.02), "flat");
  assert.equal(tilePercent(-0.06), "−0.1%");
  assert.equal(tileDirection(0.06), "up");
});

test("the full list (which stocks, how much) goes to PRO and to either owner account, also on the owner's FREE view", () => {
  const future = Date.now() + 86_400_000;
  assert.equal(proPageAllowed({ status: "signed-in", plan: "pro", accessExpiresAt: future, userId: "user_member" }), true);
  assert.equal(proPageAllowed({ status: "signed-in", plan: "free", userId: "user_member" }), false);
  for (const userId of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.equal(proPageAllowed({ status: "signed-in", plan: "free", userId }), true);
});

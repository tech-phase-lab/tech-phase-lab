// RESOLUTE English review (Dec 1): language kept on the settings page, the follow-up note's name and time, plurals,
// the loss-limit and per-stock denominators, and the Shock Gauge explanation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { roughNights, recordView, tonightFacts } from "../lib/resolute/tonight.ts";
import { checkFacts } from "../lib/resolute/today-plan-facts.ts";
import { nextDeliveryInstant } from "../lib/resolute/delivery-time.ts";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("settings keeps the language shown in this tab; the saved one is used only when none is known", () => {
  const screen = read("../app/resolute/settings/screen.tsx");
  assert.match(screen, /useState<"ja" \| "en">\(\(\) => recall<"ja" \| "en">\("locale"\) \?\? "ja"\)/);
  assert.match(screen, /if \(value\.locale && !asked\.current && recall\("locale"\) === undefined\) setViewLocale\(value\.locale\);/);
  // Tapping JA/EN here is remembered for the next RESOLUTE page, as in tool-shell.tsx.
  assert.match(screen, /const setViewLocale = \(next: "ja" \| "en"\) => \{ remember\("locale", next\); setShownLocale\(next\); \};/);
});

test("the follow-up note: sent at the alert hour on the Japan day after the alert, so English never calls it a morning note", () => {
  // JST 7:00 is the U.S. evening before (5 PM ET in winter): the English site shows ET (delivery-time.ts).
  assert.equal(nextDeliveryInstant(7, Date.parse("2026-12-01T00:00:00Z")).toISOString(), "2026-12-01T22:00:00.000Z");
  const screen = read("../app/resolute/notifications-screen.tsx"), shell = read("../app/resolute/tool-shell.tsx");
  assert.ok(!/"Morning note"|morning after an alert|the morning a line is reached/.test(screen));
  assert.match(screen, /`One short note the day after an alert, at \$\{deliveryLabel\(draft\.deliveryHourJst,locale\)\}`/);
  assert.match(screen, /const noteKicker=en\?"FOLLOW-UP":"GOOD MORNING"/);
  assert.match(shell, /\["\/resolute\/morning","翌朝のひとこと","Follow-up note"\]/);
  assert.ok(!/next morning|morning after/.test(read("../app/resolute/home/rules-alerts.tsx")));
  // The time buttons show "5 PM"; the full time and zone stay in the button's name.
  assert.match(screen, /aria-label=\{en\?deliveryLabel\(h,locale\):undefined\}/);
});

test("1 rough night, 2 rough nights", () => {
  assert.equal(roughNights(1, false), "rough night so far");
  assert.equal(roughNights(1, true), "rough night, tonight included");
  assert.equal(roughNights(2, false), "rough nights so far");
  assert.equal(roughNights(3, true), "rough nights, tonight included");
  assert.equal(recordView({ total: 3, tonight: false, pastCalm: 0, nights: [] }, "en").sentence, "You have opened this page on 3 rough nights before.");
  assert.match(read("../app/resolute/tonight/screen.tsx"), /roughNights\(view\.count,true\)/);
});

test("the loss limit and the per-stock cap are shares of the invested amount everywhere (diagnosis, home, wallpaper, tonight)", () => {
  const plan = { tolerancePct: 30, perStockCapPct: 10, reserveMonths: 6, buyLines: [] };
  const facts = tonightFacts({ direction: "down", index: "nas100", movePct: -3, plan, settings: null });
  const note = id => facts.notes.find(n => n.id === id);
  assert.deepEqual(note("tolerance"), { id: "tolerance", ja: "許容できる下落は、投資額の−30%と決めています", en: "Your loss limit is −30% of your investments" });
  assert.deepEqual(note("cap"), { id: "cap", ja: "1銘柄は投資額の10%までと決めています", en: "You keep each stock to 10% of your investments" });
  assert.ok(!/資産の|of assets|of your assets/.test(read("../app/resolute/home/rules-alerts.tsx") + read("../app/resolute/wall/screen.tsx")));
  assert.match(read("../lib/resolute/diagnosis-copy.ts"), /q11: \{ text: "What percentage drop in your investments would feel painful\?"/);
});

test("the home check rows: a change (not a drop) of the investments, and the distance in points", () => {
  const rows = checkFacts([], { tolerancePct: 30, stopLossPct: null }, { allowedDropPct: 30, estimatedChangePct: 4.2, remainingPct: 34.2 });
  assert.deepEqual(rows.map(r => [r.label.en, r.rule.en, r.today.en]), [["Loss limit −30%", "Change in your investments\n34.2 pts to go", "+4.2%"]]);
  assert.equal(rows[0].rule.ja, "いまの投資額の増減\n線まであと34.2%");
});

test("tax: no −0, and no taxed-account rate under a NISA result; wallpaper and thermometer labels fit at 340px", () => {
  const tax = read("../app/resolute/tax/screen.tsx");
  assert.match(tax, /\.format\(n \|\| 0\)/);
  assert.match(tax, /account === "nisa" \? t\("NISA口座の利益は、非課税として計算しています。"/);
  assert.match(read("../app/resolute/diagnosis.module.css"), /@media\(max-width:430px\)\{\.mobile:lang\(en\) \.accountChoices\{grid-template-columns:1fr\}\}/);
  assert.match(read("../app/resolute/thermometer/screen.tsx"), /t\("TP半導体40", desktop \? "TP Semiconductor 40" : "TP Semis 40"\)/);
});

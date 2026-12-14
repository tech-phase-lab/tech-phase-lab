import type { Copy } from "../research/data.ts";
import { todayDirection, type TodayInput, type TodayPlan } from "./today-plan.ts";
import type { RiskFeed } from "./risk.ts";

/** 今日やること for members with rules (owner pack resolute-home-1206 §4): the day's headline (the six fixed ones), one line that says
 * why, and up to three tasks to tick. Every number is the member's own rule or today's figure from TodayInput; a number that is not
 * known is not shown, and a task for a rule the member has not set is not shown. Every sentence fits one line on a 360px phone:
 * one that would not is left out (never wrapped, never cut with 「…」). */

export type TodayKind = "exit" | "buy" | "overbuy" | "chase" | "still" | "usual";
export const TODAY_HEADLINES: Record<TodayKind, Copy> = {
  exit: { ja: "決めたラインに届いた", en: "You reached your line" },
  buy: { ja: "決めていた買い増しの日", en: "A buy-more day you planned" },
  overbuy: { ja: "買いすぎに気をつける", en: "Mind not to overbuy" },
  chase: { ja: "浮かれて買い足さない", en: "Don’t chase the rally" },
  still: { ja: "むやみに動かない", en: "No sudden moves" },
  usual: { ja: "いつも通りでいい", en: "Business as usual" },
};

/** The member's saved rules the tasks read (plan): what is not set is null / empty and its task is not shown. */
export type TodayRules = {
  currency: "JPY" | "USD";
  /** Buy-more lines from the reference price: drop % and the amount decided for it (yen, or US cents as the plan stores it). */
  buyLines: readonly { dropPct: number; amount: number }[];
  stopLossPct: number | null;
  /** Months of living costs kept aside (生活費の月数). */
  reserveMonths: number | null;
  /** Per-stock limit, % of the holdings. */
  perStockCapPct: number | null;
  /** A buy-more budget is part of the rules. What is left of it this month is not known to the site, so no number is shown. */
  budgetSet: boolean;
};
export type TodayTaskInput = TodayInput & {
  rules: TodayRules | null;
  /** The current share (%) of each held stock in the member's holdings (this device's asset tool × current prices), null when unknown. */
  shares: Readonly<Record<string, number>> | null;
  /** The day's highest-rated story (the first among equals). */
  topStory: { id: string; stars: number } | null;
};

export type TodayBuyItem = { symbol: string; linePct: number; amount: Copy | null };
export type TodayTask = {
  id: string;
  text: Copy;
  /** The small number on the right (a known figure only), or null. */
  value: Copy | null;
  /** A page or story the row opens (a gold 「›」 on the right). */
  href?: string;
  /** Several stocks reached a line: the row opens this list (stock, the line it reached, the amount decided for it). */
  list?: TodayBuyItem[];
};
export type TodayView = { kind: TodayKind; headline: Copy; line: Copy | null; tasks: TodayTask[]; source: TodayPlan["source"] };

// ── One-line rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Characters counted as Japanese full-width characters: a half-width letter, digit or sign is half of one. */
export function textUnits(text: string): number {
  let n = 0;
  for (const ch of text) n += ch.codePointAt(0)! < 0x2000 || ch === "−" || ch === "’" ? 0.5 : 1;
  return n;
}
export const TASK_MAX_UNITS = 12;
export const VALUE_MAX_UNITS = 7;
/** Round brackets are not used (owner: 括弧（（）や()）は使わない); the quoting 「」 of 「熱い」 is not a bracket of that kind. */
const BRACKETS = /[()（）]/;
const ELLIPSIS = /…|\.\.\.|‥/;

/** Noto Sans JP bold advance widths (em), measured; anything not listed and not ASCII is one full em. */
const LATIN: Record<string, number> = { " ": .23, ".": .33, ",": .33, "’": .33, "'": .3, "%": .96, "−": .59, "-": .37, "+": .59, "/": .39, "$": .59, "¥": .59,
  i: .3, l: .32, j: .32, f: .37, t: .42, r: .44, s: .5, c: .53, a: .59, e: .58, v: .58, y: .57, k: .6, g: .6, x: .58, z: .52, o: .63, b: .64, d: .64, h: .64, n: .64, p: .64, q: .64, u: .64, w: .86, m: .96,
  I: .33, J: .55, L: .58, Y: .58, F: .6, T: .63, S: .62, V: .62, Z: .62, E: .62, P: .67, C: .66, X: .65, A: .64, B: .68, R: .68, K: .69, D: .71, G: .72, H: .76, N: .75, U: .75, O: .77, Q: .77, M: .85, W: .92 };
export function textWidthPx(text: string, fontPx: number): number {
  let em = 0;
  for (const ch of text) em += LATIN[ch] ?? (/[0-9]/.test(ch) ? .59 : ch.codePointAt(0)! < 0x2000 ? .7 : 1);
  return em * fontPx;
}
/** The 360px phone (owner: 幅360px): the card's inner width, and a row's checkbox and gaps. */
export const PHONE_TEXT_PX = 360 - 2 * 16 - 2 * 18 - 2;
const ROW_FIXED_PX = 20 + 10 + 8;
const LINE_PX = 12, TASK_PX = 13.5, VALUE_PX = 11, MORE_PX = 10;

const clean = (t: string) => !!t && !BRACKETS.test(t) && !ELLIPSIS.test(t) && !t.includes("\n");
/** The one line under the headline fits the 360px card in both languages. */
export const lineFits = (line: Copy) => (["ja", "en"] as const).every(l => clean(line[l]) && textWidthPx(line[l], LINE_PX) <= PHONE_TEXT_PX);
/** A task (12 characters at most) with its number (7 at most) or 「›」 fits one row of the 360px card, in both languages. */
export function taskFits(text: Copy, value: Copy | null, more = false): boolean {
  return (["ja", "en"] as const).every(l => {
    const t = text[l], v = value?.[l] ?? null;
    if (!clean(t) || textUnits(t) > TASK_MAX_UNITS * (l === "en" ? 2 : 1)) return false;
    if (v !== null && (!clean(v) || textUnits(v) > VALUE_MAX_UNITS * (l === "en" ? 2 : 1))) return false;
    const right = v !== null ? textWidthPx(v, VALUE_PX) : more ? MORE_PX : 0;
    return ROW_FIXED_PX + textWidthPx(t, TASK_PX) + right <= PHONE_TEXT_PX;
  });
}
/** A row that does not fit is dropped; a number too long for the row is dropped and the task stays. */
function fitted(task: TodayTask): TodayTask | null {
  const more = !!task.href || !!task.list;
  if (taskFits(task.text, task.value, more)) return task;
  if (task.value && taskFits(task.text, null, more)) return { ...task, value: null };
  return null;
}

// ── Formatting ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const both = (ja: string, en: string): Copy => ({ ja, en });
const num = (n: number) => String(Math.round(Math.abs(n) * 10) / 10);
/** The amount decided for a line: 5万円 / ¥50,000, or US$500 (the plan keeps US amounts in cents). */
export function amountCopy(amount: number, currency: TodayRules["currency"]): Copy | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (currency === "USD") {
    const d = amount / 100, s = Number.isInteger(d) ? d.toLocaleString("en-US") : d.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return both(`US$${s}`, `US$${s}`);
  }
  const man = amount / 10000;
  const ja = amount >= 10000 && Math.round(man * 10) / 10 === man ? `${man}万円` : `${amount.toLocaleString("ja-JP")}円`;
  return both(ja, `¥${amount.toLocaleString("en-US")}`);
}
const share = (shares: TodayTaskInput["shares"], symbol: string) => {
  const v = shares?.[symbol];
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100 ? Math.round(v) : null;
};

// ── Rulebook and story links ───────────────────────────────────────────────────────────────────────────────────────────────
/** The rulebook chapters the rows open (lib/resolute/rulebook.ts ids; 「買い増す条件」 is the first purchases page). */
export const RULEBOOK_CHAPTERS = { exit: "exit", purchases: "purchases-0", rally: "rally", decline: "decline" } as const;
export const rulebookHref = (chapter: keyof typeof RULEBOOK_CHAPTERS) => `/resolute/notebook?chapter=${RULEBOOK_CHAPTERS[chapter]}`;
export const storyHref = (id: string) => `/resolute/news?story=${encodeURIComponent(id)}`;

/** The story 「★○のニュースを読む」 opens: the day's highest-rated story (the first among equals). None on a day without today's own
 * edition (an earlier one is shown, no news or still being prepared): only that row goes; the member's rule rows and the other rows
 * stay as on any day (owner, Dec 8 §A6, corrected the same day). */
export function todayTopStory(feed: Pick<RiskFeed, "articles" | "previous">): TodayTaskInput["topStory"] {
  if (feed.previous) return null;
  const top = feed.articles.filter(a => a.stars !== null).sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0))[0];
  return top ? { id: top.id, stars: top.stars! } : null;
}

// ── The day ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Which of the six days it is, in the fixed plan's order of precedence (lib/resolute/today-plan.ts fixedTodayPlan). */
export function todayKind(input: TodayInput): TodayKind {
  const { stars, direction } = todayDirection(input.news);
  const { buyDropPct, stopLossPct, surgeCapPct } = input.lines;
  const estimate = input.estimate ?? null;
  if (stopLossPct !== null && estimate !== null && estimate.estimatedChangePct <= -stopLossPct) return "exit";
  if (buyDropPct !== null && input.stocks.some(s => s.fromReferencePct <= -buyDropPct)) return "buy";
  if (input.thermometer?.band === 4 || surgeCapPct !== null && input.stocks.some(s => s.fromReferencePct >= surgeCapPct)) return "overbuy";
  if (stars !== null && stars >= 3) return direction === "up" ? "chase" : "still";
  return "usual";
}

/** The stocks at or past their first buy-more line, deepest first, each with the deepest line it reached and that line's amount. */
export function buyHits(input: TodayTaskInput): TodayBuyItem[] {
  const first = input.lines.buyDropPct;
  if (first === null) return [];
  const lines = [...(input.rules?.buyLines ?? [])].filter(l => l.dropPct > 0 && l.dropPct < 100).sort((a, b) => b.dropPct - a.dropPct);
  return input.stocks.filter(s => s.fromReferencePct <= -first).sort((a, b) => a.fromReferencePct - b.fromReferencePct).map(s => {
    const line = lines.find(l => -s.fromReferencePct >= l.dropPct);
    return { symbol: s.symbol, linePct: line?.dropPct ?? first, amount: line && input.rules ? amountCopy(line.amount, input.rules.currency) : null };
  });
}

function describe(kind: TodayKind, input: TodayTaskInput, hits: TodayBuyItem[]): Copy | null {
  const { stars } = todayDirection(input.news);
  switch (kind) {
    case "exit": return both(`投資額が損切りライン −${num(input.lines.stopLossPct!)}%に届きました。`, `Your investments reached your −${num(input.lines.stopLossPct!)}% exit line.`);
    case "buy": {
      const names = hits.map(h => h.symbol);
      if (names.length === 1) return both(`${names[0]}が買い増しライン −${num(hits[0].linePct)}%に届きました。`, `${names[0]} reached your −${num(hits[0].linePct)}% buy-more line.`);
      if (names.length <= 3) return both(`${names.join("・")}がラインに届きました。`, `${names.slice(0, -1).join(", ")} and ${names.at(-1)} reached your lines.`);
      return both(`${names[0]}・${names[1]}ほか${names.length - 2}銘柄がラインに届きました。`, `${names[0]}, ${names[1]} and ${names.length - 2} more reached your lines.`);
    }
    case "overbuy": {
      const cap = input.lines.surgeCapPct, up = cap === null ? null : [...input.stocks].sort((a, b) => b.fromReferencePct - a.fromReferencePct).find(s => s.fromReferencePct >= cap);
      return up && cap !== null ? both(`${up.symbol}が上昇の目安 +${num(cap)}%に届きました。`, `${up.symbol} reached your +${num(cap)}% up target.`)
        : both("温度計が「熱い」になりました。", "The market gauge reads Hot.");
    }
    case "chase": return both(`★${stars}のニュースで大きく上がった日です。`, `A ★${stars} story, and the market rose sharply.`);
    case "still": return both(`★${stars}のニュースですが、ラインには届いていません。`, `A ★${stars} story, but no line has been reached.`);
    case "usual": return both("大きなニュースはなく、ラインにも届いていません。", "No major news, and no line has been reached.");
  }
}

const exitPage: TodayTask = { id: "exit-page", text: both("損切りのページを開く", "Open your exit page"), value: null, href: rulebookHref("exit") };
const upPage: TodayTask = { id: "up-page", text: both("上昇した日のページを開く", "Open your up-day page"), value: null, href: rulebookHref("rally") };
const downPage: TodayTask = { id: "down-page", text: both("下落した日のページを開く", "Open your down-day page"), value: null, href: rulebookHref("decline") };

function tasksFor(kind: TodayKind, input: TodayTaskInput, hits: TodayBuyItem[]): (TodayTask | null)[] {
  const rules = input.rules, story = input.topStory;
  const readStory: TodayTask | null = story ? { id: "story", text: both(`★${story.stars}のニュースを読む`, `Read the ★${story.stars} story`), value: null, href: storyHref(story.id) } : null;
  switch (kind) {
    case "exit": {
      const stop = num(input.lines.stopLossPct!), months = rules?.reserveMonths ?? null;
      return [
        { id: "exit-do", text: both("決めた損切りを実行する", "Carry out your exit"), value: both(`−${stop}%に到達`, `Reached −${stop}%`) },
        exitPage,
        months !== null && months > 0 ? { id: "reserve", text: both("生活費には手を付けない", "Keep your cash cushion"), value: both(`${num(months)}か月分`, `${num(months)} months`) } : null,
      ];
    }
    case "buy": {
      const cap = rules?.perStockCapPct ?? null;
      const held = hits.map(h => ({ symbol: h.symbol, pct: share(input.shares, h.symbol) })).filter((h): h is { symbol: string; pct: number } => h.pct !== null).sort((a, b) => b.pct - a.pct)[0];
      const one = hits.length === 1 ? hits[0] : null;
      return [
        one ? (one.amount ? { id: "buy", text: both(`${one.symbol}を${one.amount.ja}買い増す`, `Add ${one.amount.en} of ${one.symbol}`), value: both(`−${num(one.linePct)}%に到達`, `Reached −${num(one.linePct)}%`) } : null)
          : { id: "buy", text: both(`${hits.length}銘柄を買い増す`, `Add to ${hits.length} stocks`), value: null, list: hits },
        cap !== null && cap > 0 ? { id: "cap", text: both(`1銘柄${num(cap)}%を超えない`, `Max ${num(cap)}% per stock`), value: held ? both(`${held.symbol}は${held.pct}%`, `${held.symbol} at ${held.pct}%`) : null } : null,
        rules ? { id: "hold-off", text: both("買わない条件を確かめる", "Check hold-off rules"), value: null, href: rulebookHref("purchases") } : null,
      ];
    }
    case "overbuy": {
      const cap = input.lines.surgeCapPct, up = cap === null ? null : [...input.stocks].sort((a, b) => b.fromReferencePct - a.fromReferencePct).find(s => s.fromReferencePct >= cap);
      const pct = up ? share(input.shares, up.symbol) : null;
      return [
        up ? { id: "ratio", text: both(`${up.symbol}の比率を確かめる`, `Check ${up.symbol}’s share`), value: pct !== null ? both(`${up.symbol}は${pct}%`, `${up.symbol} at ${pct}%`) : null } : null,
        upPage,
        rules?.budgetSet ? { id: "budget", text: both("今月の予算の残りを見る", "See your budget left"), value: null } : null,
      ];
    }
    case "chase": return [readStory, upPage];
    case "still": {
      const first = input.lines.buyDropPct, near = first === null ? null : [...input.stocks].sort((a, b) => a.fromReferencePct - b.fromReferencePct)[0] ?? null;
      // How far the price still has to fall from the current price to reach the line, in % of the current price: the same number the
      // Shock Gauge's 「最初のラインまで」 shows (lib/resolute/first-line.ts; member-audit-1208 R03). Price / reference = 1 + from/100,
      // line / reference = 1 − first/100, so (price − line) / price = (first + from) / (100 + from).
      const raw = near && first !== null && near.fromReferencePct > -100 ? (first + near.fromReferencePct) / (100 + near.fromReferencePct) * 100 : null;
      const away = raw !== null && raw > 0 ? Math.max(0.1, Math.round(raw * 10) / 10) : null;
      return [
        readStory,
        near && away !== null ? { id: "wait", text: both(`${near.symbol}は−${num(first!)}%まで待つ`, `Wait for ${near.symbol} −${num(first!)}%`), value: both(`あと${num(away)}%`, `${num(away)}% away`) } : null,
        downPage,
      ];
    }
    case "usual": return [];
  }
}

/** The card for a member with rules. 「いつも通りでいい」 has no list (the same rows every quiet day would mean nothing). */
export function todayView(input: TodayTaskInput): TodayView {
  return viewOf(todayKind(input), input);
}
function viewOf(kind: TodayKind, input: TodayTaskInput, buyItems?: TodayBuyItem[]): TodayView {
  const hits = kind === "buy" ? buyItems ?? buyHits(input) : [];
  const line = describe(kind, input, hits);
  const tasks = tasksFor(kind, input, hits).filter((t): t is TodayTask => t !== null).map(fitted).filter((t): t is TodayTask => t !== null).slice(0, 3);
  return { kind, headline: TODAY_HEADLINES[kind], line: line && lineFits(line) ? line : null, tasks, source: "fixed" };
}

/** The stocks an AI plan's checks say reached a line (today-plan-facts.ts checkFacts labels: 「Buy-more line −10% · NVDA」,
 * 「Rise level +20% · NVDA」), each with its position from the reference as the check's own figure (「−10.0%」). */
const CHECK_LABEL = /^(Buy-more line −|Rise level \+)(\d+(?:\.\d)?)% · ([A-Z][A-Z0-9.]{0,9})$/;
function reachedStocks(ai: TodayPlan): (TodayInput["stocks"][number] & { buyLinePct: number | null })[] {
  return ai.checks.flatMap(c => {
    if (c.state !== "reached") return [];
    const l = CHECK_LABEL.exec(c.label.en), m = /^([+−]?)(\d+(?:\.\d+)?)%$/.exec(c.today.en);
    return l && m ? [{ symbol: l[3], fromReferencePct: (m[1] === "−" ? -1 : 1) * Number(m[2]), buyLinePct: l[1].startsWith("Buy") ? Number(l[2]) : null }] : [];
  });
}

/** An AI plan (member.ai) decides the day (owner, Dec 14: the card and the daily job read the same edition, but the card's live
 * prices could pick another of the six days, and the AI words were then never shown). When it is written by the model (source
 * "ai"), carries one of the six headlines and has a line that fits, the card is that day's card: its headline, its rows (built
 * from the card's own data, with the stocks the plan's checks say reached a line) and the plan's line. A day the card's data
 * cannot show (no exit line, no stock past a buy-more line, no rated story, no hot gauge or up target) and anything else: the
 * card decided from its own data, as before. The stored body is 2–4 lines (today-plan-validate.ts); the card shows one line, so
 * the first line that fits the 360px card in both languages is used (owner, Dec 13). */
export function todayViewWithAi(input: TodayTaskInput, ai: TodayPlan | null | undefined): TodayView {
  const view = aiDay(input, ai);
  if (!ai || view.source !== "ai") return view;
  const rows = checkRows(ai);
  return rows.length ? { ...view, tasks: rows } : view;
}

/** The rows of an AI plan's day (owner, Dec 14 案1): the plan's checks (the daily job's choice among the check candidates, each
 * in the candidate's own words: the label, and today's figure on the right), reached lines first, three at most. Only a row that
 * fits one line of the 360px card (taskFits, both languages) is shown; none fits: the rule-made rows. */
function checkRows(ai: TodayPlan): TodayTask[] {
  const ordered = [...ai.checks.filter(c => c.state === "reached"), ...ai.checks.filter(c => c.state !== "reached")];
  return ordered.filter(c => taskFits(c.label, c.today)).slice(0, 3).map(c => ({ id: `check:${c.label.en}`, text: { ja: c.label.ja, en: c.label.en }, value: { ja: c.today.ja, en: c.today.en } }));
}

function aiDay(input: TodayTaskInput, ai: TodayPlan | null | undefined): TodayView {
  const fixed = todayView(input);
  if (!ai || ai.source !== "ai") return fixed;
  const kind = (Object.keys(TODAY_HEADLINES) as TodayKind[]).find(k => TODAY_HEADLINES[k].ja === ai.headline.ja && TODAY_HEADLINES[k].en === ai.headline.en);
  if (!kind) return fixed;
  const ja = ai.body.ja.split("\n").map(l => l.trim()), en = ai.body.en.split("\n").map(l => l.trim());
  const line = ja.length === en.length ? ja.map((l, i) => ({ ja: l, en: en[i] })).find(lineFits) : undefined;
  if (!line) return fixed;
  if (kind === fixed.kind) return { ...fixed, line, source: "ai" };
  // The rows read the card's own data first (prices, lines, story; owner, Dec 14: the wait row went missing). The plan's checks only
  // add a stock the card has no price for, and the stocks of a buy-more day the card's prices do not show past a line.
  const reached = reachedStocks(ai), priced = new Set(input.stocks.map(s => s.symbol));
  const day: TodayTaskInput = { ...input, stocks: [...input.stocks, ...reached.filter(s => !priced.has(s.symbol)).map(({ symbol, fromReferencePct }) => ({ symbol, fromReferencePct }))] };
  const own = buyHits(day), lines = [...(day.rules?.buyLines ?? [])];
  const hits = own.length ? own : reached.flatMap(s => s.buyLinePct === null ? [] : [{ symbol: s.symbol, linePct: s.buyLinePct,
    amount: ((l) => l && day.rules ? amountCopy(l.amount, day.rules.currency) : null)(lines.find(l => l.dropPct === s.buyLinePct)) }]);
  const { stars } = todayDirection(day.news), cap = day.lines.surgeCapPct;
  const shown = kind === "exit" ? day.lines.stopLossPct !== null
    : kind === "buy" ? hits.length > 0
      : kind === "overbuy" ? day.thermometer?.band === 4 || cap !== null && day.stocks.some(s => s.fromReferencePct >= cap)
        : kind === "chase" || kind === "still" ? stars !== null
          : true;
  return shown ? { ...viewOf(kind, day, hits), line, source: "ai" } : fixed;
}

/** 今夜のひと息 is for a rough night, after a fall or a surge (lib/resolute/tonight.ts: 変わらないもの on a down night, 深呼吸 on an up
 * night). Owner, Dec 6: not on an ordinary day (「いつも通りの日に見ても動画内容と齟齬がある」), and also on the surge days. So the
 * button is shown on every day except いつも通りでいい. */
export const TONIGHT_KINDS: readonly TodayKind[] = ["exit", "buy", "overbuy", "chase", "still"];
export const showsTonight = (kind: TodayKind) => TONIGHT_KINDS.includes(kind);

// ── Today's ticks ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Ticks are for today only, kept on this device; on another day they are all empty again. */
export const TODAY_CHECKS_KEY = "resolute-today-checks";
export function localDay(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
export function readChecks(raw: string | null, day: string): string[] {
  try {
    const v = JSON.parse(raw ?? "null") as { day?: unknown; ids?: unknown };
    return v && v.day === day && Array.isArray(v.ids) ? v.ids.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  } catch { return []; }
}
export const writeChecks = (ids: readonly string[], day: string) => JSON.stringify({ day, ids: [...new Set(ids)] });

"use client";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import { useMemberSettled, useOwnerMode } from "../member-display-provider";
import { useIdentityRefresh } from "../identity-provider";
import WeeklyDraftWriter, { WeeklyDraftWriterSlot } from "./draft-writer";
import { arrangeDrafts, jstStamp, barHeights, cardBadge, fiscalLabel, formatNumber, groupNotes, moveWidths, scheduleDate, scheduleDay, shortDate, signedPercent, type WeeklyCard } from "@/lib/research/weekly-format";
import { companyPhotos } from "@/lib/research/company-photos";
import { keepTail, prose } from "../../keep-tail";
import styles from "./issues.module.css";
import { ownerState, type OwnerState } from "./owner-state";

type Section = "summary" | "earnings" | "indicators" | "market" | "schedule";
type Part = (
  | { type: "text"; heading: string; body: string; items?: { text: string; kind: "earnings" | "indicators" | "market" }[]; tickers?: string[]; breadth?: Breadth }
  | { type: "numbers"; heading: string; cards: WeeklyCard[]; note: string; compare?: { label: string; unit: string; values: { name: string; value: number }[] }[] }
  | { type: "timeline"; heading: string; points: { when: string; event: string; comment: string; tone: "up" | "down" | "flat" }[] }
  | { type: "schedule"; heading: string; items: { date: string; name: string; comment: string; at?: string }[] }
  | { type: "chart"; heading: string; title: string; unit: string; bars: { label: string; value: number }[]; note: string }
  | { type: "moves"; heading: string; unit: string; bars: { label: string; value: number; group: "index" | "asset" | "stock" }[]; note: string }
  | { type: "highlight"; text: string }) & { section?: Section };
// Group titles shown once, where a run of parts of that kind begins. The takeaways and the schedule carry their own headings.
const SECTION_TITLES: Partial<Record<Section, [string, string]>> = { earnings: ["決算", "Earnings"], indicators: ["経済指標", "Economic indicators"], market: ["市場全体の流れ", "The wider market"] };
export type Issue = { id: string; number: number | null; status: "draft" | "published"; date: string; headline: string; lead: string; parts: Part[]; sources: { title: string; url: string }[]; notes?: string[]; auto?: boolean; createdAt?: string; updatedAt?: string; archivedAt?: string | null; request?: string;
  /** The English edition (owner, Nov 30), only while it matches the Japanese; `english` is its state for the owner's panel. */
  en?: Pick<Issue, "headline" | "lead" | "parts" | "sources">; english?: { state: "fresh" | "pending" | "retry" | "failed" | "checks" | "stale" | "none"; kept: string[] } };
// listTitle / listTitleEn: the short one-line title of the past-issues list (owner, Dec 6), from the monitor; the issue's own headline is unchanged.
type Listed = { number: number; date: string; headline: string; headlineEn?: string; listTitle?: string; listTitleEn?: string };
/** One past-issue title on one line (owner, Dec 6: never wrapped, never cut with "…"). A title that would not fit the row is replaced by the
 * issue number and its date. */
function ListTitle({ text, fallback }: { text: string; fallback: string }) {
  const ref = useRef<HTMLElement>(null), [tooLong, setTooLong] = useState<string | null>(null);
  const shown = tooLong === text ? fallback : text;
  useLayoutEffect(() => {
    const element = ref.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the row's width is known only once it is drawn; swapped before paint
    if (element && shown === text && element.scrollWidth > element.clientWidth + 1) setTooLong(text);
  }, [shown, text]);
  return <em ref={ref}>{shown}</em>;
}
/** The issue as an English reader sees it: the English edition when there is one, else the Japanese original (never nothing). */
export function readerIssue(issue: Issue, lang: "ja" | "en"): { issue: Issue; japaneseShown: boolean } {
  if (lang === "ja") return { issue, japaneseShown: false };
  // An issue already written in English (the PRO feature tour's sample) is not "the Japanese original".
  return issue.en ? { issue: { ...issue, ...issue.en }, japaneseShown: false } : { issue, japaneseShown: /[\u3040-\u30ff\u4e00-\u9fff]/.test(issue.headline + issue.lead) };
}
/** Body text flows and wraps where the line is full (owner, Dec 14: lines broke at phrase ends, 「…18銘柄が」⏎「下げました。」, because the
 * text was kept in phrases with keep-all). Only its last four characters and the punctuation after them stay together, so a line never
 * ends with one to three characters alone and no earlier line is cut short. English keeps its last two words together (decided by the
 * text itself: an English reader may be shown the Japanese original). */
function flowing(text: string): ReactNode {
  if (!/[\u3040-\u30ff\u4e00-\u9fff]/.test(text)) return keepTail(text, true);
  const chars = Array.from(text);
  let end = chars.length;
  while (end > 0 && /[。、．，！？」』）)]/u.test(chars[end - 1])) end--;
  let cut = end - 4;
  // The kept tail never starts inside a word (12/19 check: 「…分けて見」⏎「る週です。」): a kanji keeps its okurigana and the kanji before it,
  // and a katakana, Latin or digit run stays whole (at most eight characters kept together).
  const kind = (c?: string) => !c ? "" : /[\u4e00-\u9fff々]/u.test(c) ? "kanji" : /[\u3040-\u309f]/u.test(c) ? "hira" : /[\u30a0-\u30ffー]/u.test(c) ? "kata" : /[A-Za-z0-9.%]/.test(c) ? "latin" : "other";
  while (cut > end - 8) {
    const before = kind(chars[cut - 1]), after = kind(chars[cut]);
    if ((before === "kanji" && (after === "hira" || after === "kanji")) || (before === after && (before === "kata" || before === "latin"))) cut--;
    else break;
  }
  if (cut < 8 || chars.slice(cut).some(c => /\s/.test(c))) return text;
  return <>{chars.slice(0, cut).join("")}<span style={{ whiteSpace: "nowrap" }}>{chars.slice(cut).join("")}</span></>;
}
/** How a text is drawn. The page shows it as written; a sample (PRO feature tour) passes the desk markup (red, marker, bold). */
type Format = (text: string) => ReactNode;
const plain: Format = text => text;
type State = "loading" | "ready" | "signed-out" | "pro-required" | "error";
const two = (n: number) => String(n + 1).padStart(2, "0");

const KIND_LABEL = { earnings: ["決算", "Earnings"], indicators: ["経済指標", "Indicator"], market: ["市場", "Market"] } as const;
function KindIcon({ kind }: { kind: "earnings" | "indicators" | "market" }) {
  const common = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (kind === "earnings") return <svg {...common}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>;
  if (kind === "indicators") return <svg {...common}><path d="M4 18a8 8 0 1 1 16 0M12 18l4-6" /><circle cx="12" cy="18" r="1.2" /></svg>;
  return <svg {...common}><path d="M3 17l6-6 4 4 8-8M15 7h6v6" /></svg>;
}
/** How many of the covered stocks rose and fell this week, computed from closing prices (owner, Dec 19: one more element above the figures). */
// total: the stocks counted (a US close this week and last); watched: the owner's list (22); left: the watched ones not counted.
type Breadth = { total: number; up: number; down: number; watched?: number; left?: string[] };
const LEFT_NAMES: Record<string, [string, string]> = { SKHY: ["SKハイニックス", "SK hynix"] };
function BreadthBar({ value, ja }: { value: Breadth; ja: boolean }) {
  const flat = Math.max(0, value.total - value.up - value.down);
  const left = value.left ?? [];
  const label = ja ? `上昇${value.up}・下落${value.down}${flat ? `・横ばい${flat}` : ""}` : `${value.up} up, ${value.down} down${flat ? `, ${flat} flat` : ""}`;
  return <figure className={styles.breadth}>
    <figcaption>{ja ? `Tech Phase が追う${value.watched ?? value.total}銘柄の今週` : `The ${value.watched ?? value.total} stocks Tech Phase follows, this week`}</figcaption>
    <div className={styles.breadthBar} role="img" aria-label={label}>
      <i className={styles.breadthUp} style={{ flexGrow: value.up }} /><i className={styles.breadthFlat} style={{ flexGrow: flat }} /><i className={styles.breadthDown} style={{ flexGrow: value.down }} />
    </div>
    {left.length > 0 && <small className={styles.breadthNote}>{ja ? `${left.map(t => LEFT_NAMES[t]?.[0] ?? t).join("・")}は米国の終値がないため、${value.total}銘柄で数えています` : `${left.map(t => LEFT_NAMES[t]?.[1] ?? t).join(", ")}: no U.S. close, so ${value.total} are counted`}</small>}
    <p aria-hidden="true"><span className={styles.val_up}>{ja ? "上昇" : "Up"} <b>{value.up}</b></span>{flat > 0 && <span>{ja ? "横ばい" : "Flat"} <b>{flat}</b></span>}<span className={styles.val_down}>{ja ? "下落" : "Down"} <b>{value.down}</b></span></p>
  </figure>;
}
/** The takeaway cards: one short sentence each, with the icon of the material it rests on. Falls back to the plain lines when the owner has edited the text. */
function Takeaways({ part, ja, format }: { part: Extract<Part, { type: "text" }>; ja: boolean; format: Format }) {
  const lines = part.body.split("\n").map(line => line.replace(/^・/, "").trim()).filter(Boolean);
  const items = part.items && part.items.map(item => item.text).join("\n") === lines.join("\n") ? part.items : null;
  const breadth = part.breadth && part.breadth.total > 0 ? <BreadthBar value={part.breadth} ja={ja} /> : null;
  if (!items) return <><p className={styles.text}>{format(part.body)}</p>{breadth}</>;
  return <><ol className={styles.takeaways}>{items.map((item, index) => <li key={index} className={styles[`kind_${item.kind}`]}>
    <span className={styles.icon}><KindIcon kind={item.kind} /></span><div><small>{KIND_LABEL[item.kind][ja ? 0 : 1]}</small><p>{format === plain ? flowing(item.text) : format(item.text)}</p></div>
  </li>)}</ol>{breadth}</>;
}
/** Result / forecast / previous as short horizontal bars, from zero, one scale per group (the group shares a unit by construction). */
function Compare({ rows, ja }: { rows: NonNullable<Extract<Part, { type: "numbers" }>["compare"]>; ja: boolean }) {
  return <div className={styles.compare} role="group" aria-label={ja ? "予想・前回との比較" : "Compared with the forecast and prior reading"}>{rows.map((row, index) => {
    const top = Math.max(...row.values.map(v => Math.abs(v.value)), Number.MIN_VALUE);
    return <figure key={index}><figcaption>{row.label}</figcaption>{row.values.map(v => <div key={v.name} className={`${styles.cmpRow} ${v.name === "結果" || v.name === "発表値" ? styles.cmpMain : ""} ${ja ? "" : styles.cmpEn}`}>
      <span>{ja ? v.name : ({ 結果: "Result", 発表値: "Result", 予想: "Forecast", 前回: "Previous" } as Record<string, string>)[v.name] ?? v.name}</span>
      <i style={{ width: `${Math.max((Math.abs(v.value) / top) * 100, 2)}%` }} /><b>{formatNumber(v.value)}{row.unit}</b>
    </div>)}</figure>;
  })}</div>;
}
function Numbers({ part, ja }: { part: Extract<Part, { type: "numbers" }>; ja: boolean }) {
  return <>
    <div className={styles.cards}>{cardGroups(part.cards).map(({ heading, cards }, group) => <Fragment key={group}>
      {heading && <p className={styles.cardGroup}>{heading}</p>}
      {cards.map((card, index) => {
      const badge = cardBadge(card, ja ? "ja" : "en");
      return <article key={index} className={styles.card}>
        <h4><CardLabel label={card.label} /></h4>
        {card.value !== null && <p className={styles.big}><b>{formatNumber(card.value, card.digits)}</b>{card.unit && <small>{card.unit}</small>}</p>}
        {card.outlook !== null && <p className={styles.outlook}><span>{card.value !== null ? (ja ? "次四半期の見通し" : "Next-quarter outlook") : (ja ? "見通し" : "Outlook")}</span> <b className={badge ? styles[`val_${badge.tone}`] : undefined}>{formatNumber(card.outlook)}</b>{(card.outlookUnit || card.unit) && <small>{card.outlookUnit || card.unit}</small>}</p>}
        {card.previous !== null && <p className={styles.previous}><span>{ja ? "前回" : "Previous"}</span> {formatNumber(card.previous, card.digits)}{card.unit}</p>}
        {badge && <p className={`${styles.badge} ${styles[badge.tone]}`}><b>{badge.text}</b><span>{badge.caption}</span></p>}
        {card.range && <p className={styles.range}>{card.range}</p>}
      </article>;
    })}</Fragment>)}</div>
    {part.compare && part.compare.length > 0 && <Compare rows={part.compare} ja={ja} />}
    {part.note && <p className={styles.partNote}>{part.note}</p>}
  </>;
}
/** The number cards' short names (owner, Dec 7: one line each, the two cards of a row level). The issue keeps its own wording, which its text
 * also uses (「NASDAQ100に連動するQQQは週間で…」); only the card heading is shortened. */
// Owner, Dec 13: names in plain words, without brackets (「NASDAQ100に連動するQQQ」 fits one line of a card at 360px; issues saved before
// the generator changed still show the old bracketed label, which is shown in the new words here).
const CARD_LABELS: Readonly<Record<string, string>> = {
  "ナスダック100連動ETF（QQQ）": "NASDAQ100に連動するQQQ", "S&P500連動ETF（SPY）": "S&P500に連動するSPY", "半導体ETF（SMH）": "半導体ETFのSMH", "半導体ETF（SOXX）": "半導体ETFのSOXX",
  "Semiconductor ETF (SMH)": "Chip ETF SMH", "Semiconductor ETF (SOXX)": "Chip ETF SOXX", "Semiconductor ETF SMH": "Chip ETF SMH", "Semiconductor ETF SOXX": "Chip ETF SOXX",
  "U.S. Unemployment Rate": "U.S. Jobless Rate",
};
const cardLabel = (label: string) => CARD_LABELS[label] ?? label;
/** The word a card name starts with when a Japanese name follows it after a half-width space (「米雇用統計 失業率」 -> 「米雇用統計」). */
const cardPrefix = (label: string) => /^(\S+) (?=[^\x00-\x7F])/.exec(label)?.[1] ?? null;
/** Consecutive number cards whose names share that leading word are shown under it once, as a small heading, and each card keeps the rest
 * of its name (owner, Dec 7: 「米雇用統計」 over 「非農業部門雇用者数」 and 「失業率」; also 「CRDO」 over 「売上高」「調整後EPS」). English names
 * and cards without a shared word are shown as they are. */
type NumberCard = Extract<Part, { type: "numbers" }>["cards"][number];
function cardGroups(cards: readonly NumberCard[]) {
  const groups: { heading: string | null; cards: NumberCard[] }[] = [];
  const named = cards.map(card => ({ ...card, label: cardLabel(card.label) }));
  for (let i = 0; i < named.length;) {
    const prefix = cardPrefix(named[i].label);
    let j = i + 1;
    while (prefix && j < named.length && cardPrefix(named[j].label) === prefix) j++;
    if (prefix && j - i >= 2) groups.push({ heading: prefix, cards: named.slice(i, j).map(card => ({ ...card, label: card.label.slice(prefix.length + 1) })) });
    else { groups.push({ heading: null, cards: [named[i]] }); j = i + 1; }
    i = j;
  }
  return groups;
}
/** A card name with a space breaks only at the space: each word is kept whole (owner, Dec 7: 「米雇用統計 非農業部門雇／用者数」 at 390px). */
function CardLabel({ label }: { label: string }) {
  const words = label.split(" ");
  return words.length < 2 ? label : <>{words.map((word, index) => <Fragment key={index}>{index > 0 && " "}<span className={styles.word}>{word}</span></Fragment>)}</>;
}
function Timeline({ part, format }: { part: Extract<Part, { type: "timeline" }>; format: Format }) {
  return <ol className={styles.timeline}>{part.points.map((point, index) => <li key={index} className={styles[`dot_${point.tone}`]}>
    <time>{point.when}</time><b>{point.event}</b>{point.comment && <p>{format(point.comment)}</p>}
  </li>)}</ol>;
}
function Schedule({ part, ja }: { part: Extract<Part, { type: "schedule" }>; ja: boolean }) {
  const days = part.items.reduce<{ date: string; count: number }[]>((all, item) => { const date = scheduleDay(item, ja ? "ja" : "en"), last = all[all.length - 1]; if (last?.date === date) last.count += 1; else all.push({ date, count: 1 }); return all; }, []);
  return <>
    <ol className={styles.strip} aria-label={ja ? "日付の流れ" : "Days at a glance"}>{days.map(day => { const label = scheduleDate(day.date, ja ? "ja" : "en"); return <li key={day.date}>
      <span className={styles.stripDay}>{label.weekday}</span><i aria-hidden="true">{day.count > 1 ? day.count : ""}</i><b>{label.month} {label.day}</b>
    </li>; })}</ol>
    <ScheduleCards part={part} ja={ja} />
  </>;
}
function ScheduleCards({ part, ja }: { part: Extract<Part, { type: "schedule" }>; ja: boolean }) {
  return <div className={styles.schedule}>{part.items.map((item, index) => {
    const day = scheduleDate(scheduleDay(item, ja ? "ja" : "en"), ja ? "ja" : "en");
    return <article key={index}><div className={styles.date}><small>{day.month}</small><b>{day.day}</b><span>{day.weekday}</span></div><div><h4>{fiscalLabel(item.name)}</h4>{item.comment && <p>{flowing(item.comment)}</p>}</div></article>;
  })}</div>;
}
function Chart({ part, ja }: { part: Extract<Part, { type: "chart" }>; ja: boolean }) {
  const heights = barHeights(part.bars.map(bar => bar.value));
  return <figure className={styles.chart}>
    {part.title && <figcaption>{part.title}</figcaption>}
    <div className={styles.bars} style={{ gridTemplateColumns: `repeat(${Math.max(part.bars.length, 1)}, minmax(0, 1fr))` }}>{part.bars.map((bar, index) => <div key={index}>
      <span className={styles.barValue}>{formatNumber(bar.value)}</span><i style={{ height: `${heights[index]}%` }} /><em>{bar.label}</em>
    </div>)}</div>
    {part.unit && <p className={styles.unit}>{ja ? "単位" : "Unit"}: {part.unit}</p>}
    {part.note && <p className={styles.partNote}>{part.note}</p>}
  </figure>;
}
/** The week's moves (owner, Nov 21: "文字ばかりで見づらい"): one row per index, market or stock, a bar left of zero for a fall and right
 * for a rise, drawn as inline SVG from the computed figures. The value is written beside each bar, so the picture never stands alone. */
function Moves({ part, ja }: { part: Extract<Part, { type: "moves" }>; ja: boolean }) {
  const widths = moveWidths(part.bars.map(bar => bar.value));
  const row = 30, label = 108, value = 64, half = 150, width = label + half * 2 + value, height = part.bars.length * row + 8, zero = label + half;
  const caption = part.bars.map(bar => `${bar.label} ${signedPercent(bar.value)}`).join("、");
  return <figure className={styles.moves}>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={(ja ? "週間の騰落率: " : "Weekly change: ") + caption} preserveAspectRatio="xMinYMin meet">
      <line x1={zero} x2={zero} y1={0} y2={height} className={styles.movesZero} />
      {part.bars.map((bar, index) => {
        const y = index * row + 6, length = (widths[index] / 100) * half, down = bar.value < 0;
        const x = down ? zero - length : zero;
        return <g key={index} className={styles[`moves_${bar.group}`]}>
          {bar.group !== "stock" && index > 0 && part.bars[index - 1].group !== bar.group && <line x1={0} x2={width} y1={y - 4} y2={y - 4} className={styles.movesRule} />}
          <text x={label - 8} y={y + 14} textAnchor="end" className={styles.movesLabel}>{bar.label}</text>
          <rect x={x} y={y + 2} width={Math.max(length, 1)} height={row - 12} rx={3} className={down ? styles.movesDown : styles.movesUp} />
          <text x={width - 4} y={y + 14} textAnchor="end" className={`${styles.movesValue} ${down ? styles.movesValueDown : styles.movesValueUp}`}>{signedPercent(bar.value)}</text>
        </g>;
      })}
    </svg>
    {part.note && <p className={styles.partNote}>{part.note}</p>}
  </figure>;
}
/** The companies a text is about, side by side: free-license photos only, each credited with its author and license (owner, Nov 15). */
function Photos({ tickers, ja }: { tickers?: string[]; ja: boolean }) {
  const shown = (tickers ?? []).map(ticker => ({ ticker, photo: companyPhotos[ticker] })).filter(item => item.photo);
  if (!shown.length) return null;
  return <div className={styles.photos} data-count={shown.length}>{shown.map(({ ticker, photo }) => <figure key={ticker}>
    {/* eslint-disable-next-line @next/next/no-img-element -- small static files with fixed credits; no image optimisation needed */}
    <img src={photo.url} alt={ja ? photo.caption.ja : photo.caption.en} loading="lazy" decoding="async" />
    <figcaption><b>{ticker}</b><span>{ja ? flowing(photo.caption.ja) : photo.caption.en}</span>
      {/* Owner, Dec 19 (「写真:ってそんなに長く書く必要ある？…後半のCCとか削れるなら削りたい」): the author only, linked to the photo's own page,
          which states its license (CC BY / BY-SA 4.0 allow the license to be given by such a link); a crop is still said. */}
      <small>{ja ? "写真" : "Photo"}: <a href={photo.source} target="_blank" rel="noreferrer" title={photo.license}>{photo.credit}</a>{photo.modified ? (ja ? "（切り抜き）" : " (cropped)") : ""}</small></figcaption>
  </figure>)}</div>;
}
function Body({ part, ja, format }: { part: Part; ja: boolean; format: Format }) {
  if (part.type === "text") return part.section === "summary" && part.items ? <Takeaways part={part} ja={ja} format={format} /> : <><Photos tickers={part.tickers} ja={ja} /><p className={`${styles.text} ${styles.lines}`}>{format(part.body)}</p></>;
  if (part.type === "numbers") return <Numbers part={part} ja={ja} />;
  if (part.type === "timeline") return <Timeline part={part} format={format} />;
  if (part.type === "schedule") return <Schedule part={part} ja={ja} />;
  if (part.type === "chart") return <Chart part={part} ja={ja} />;
  if (part.type === "moves") return <Moves part={part} ja={ja} />;
  return null;
}

export function IssueView({ issue: original, lang = "ja", format = plain }: { issue: Issue; lang?: "ja" | "en"; format?: Format }) {
  const ja = lang === "ja";
  const { issue, japaneseShown } = readerIssue(original, lang);
  const numbered = issue.parts.reduce<{ part: Part; label: string | null }[]>((all, part) => [...all, { part, label: part.type === "highlight" ? null : two(all.filter(item => item.label).length) }], []);
  return <article className={styles.issue}>
    {japaneseShown && <p className={styles.langNote} role="note">The English edition of this issue isn&apos;t ready yet, so it&apos;s shown in the original Japanese.</p>}
    <section className={styles.hitokoto}>
      <small>{ja ? "今週のひとこと" : "This week's note"} · {shortDate(issue.date)}</small>
      {/* Prod check, Dec 15 (「…でし／た」「…下がりまし／た」 at 390px): the title and the parts' titles keep their last characters together (prose). */}
      <h2>{prose(issue.headline)}</h2>
      <p>{format === plain ? flowing(issue.lead) : format(issue.lead)}</p>
    </section>
    {numbered.map(({ part, label }, index) => {
      const title = part.section && part.section !== numbered[index - 1]?.part.section ? SECTION_TITLES[part.section] : undefined;
      const group = title && part.type !== "highlight" ? <h2 className={styles.group}>{title[ja ? 0 : 1]}</h2> : null;
      return <div key={index} className={styles.slot}>{group}{part.type === "highlight"
        // A "\n" in the big line is an explicit break (owner, Nov 23: 「数字が良くても、株価は」⏎「次の見通しで動きます。」).
        ? <blockquote className={styles.highlight}>{part.text.split("\n").map((line, at) => <Fragment key={at}>{at > 0 && <br />}{format(line)}</Fragment>)}</blockquote>
        : <section className={styles.part}><h3><span>{label}</span><span className={styles.partTitle}>{prose(part.heading)}</span></h3><Body part={part} ja={ja} format={format} /></section>}</div>;
    })}
  </article>;
}

const send = async (action: string, payload: unknown) => {
  const response = await fetch("/api/research/weekly-issues", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, payload }) });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok && data.ok !== false, data };
};

function Field({ label, value, onChange, long = false }: { label: string; value: string; onChange: (value: string) => void; long?: boolean }) {
  return <label className={styles.field}><span>{label}</span>{long ? <textarea value={value} rows={4} onChange={event => onChange(event.target.value)} /> : <input value={value} onChange={event => onChange(event.target.value)} />}</label>;
}
function Draft({ draft, onDone, onPreview }: { draft: Issue; onDone: (message: string) => void; onPreview: (issue: Issue) => void }) {
  const [value, setValue] = useState<Issue>(draft), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const setPart = (index: number, next: Partial<Part>) => setValue(current => ({ ...current, parts: current.parts.map((part, at) => (at === index ? { ...part, ...next } as Part : part)) }));
  const body = () => ({ id: value.id, date: value.date, headline: value.headline, lead: value.lead, parts: value.parts, sources: value.sources, notes: value.notes ?? [] });
  const run = async (action: "draft" | "publish" | "delete", message: string) => {
    if (action === "delete" && !window.confirm("この下書きを消します。よろしいですか?")) return;
    setBusy(true); setError("");
    const saved = action === "delete" ? { ok: true } : await send("draft", body());
    const result = saved.ok ? (action === "draft" ? saved : action === "publish" ? await publishOnce(value.id) : await send(action, { id: value.id })) : saved;
    setBusy(false);
    if ((result as { data?: { error?: string } }).data?.error === "weekly-cancelled") return;
    if (!result.ok) { setError("保存できませんでした。文字数や空欄を確認してください。"); return; }
    onDone(message);
  };
  const memo = groupNotes(value.notes);
  const todo = memo.counts.attention + memo.counts.substituted;
  return <details className={styles.draft}>
    <summary><b>{value.headline}</b><small>下書き · {shortDate(value.date)}{todo > 0 ? ` · 要対応 ${todo}件` : ""}</small></summary>
    {/* Owner, Nov 21: 公開 at the top of the draft as well as at the bottom, so a long draft need not be scrolled through to publish. */}
    <div className={styles.actions}><button type="button" disabled={busy} className={styles.publish} onClick={() => void run("publish", "公開しました")}>公開</button></div>
    {value.request && <p className={styles.askLine}>この下書きを作るときの依頼: {value.request}</p>}
    {value.english && <p className={styles.askLine} data-english={value.english.state}>{englishLine(value.english, value !== draft)}</p>}
    <p className={todo > 0 ? styles.memoLine : styles.memoLineOk} role="status">{memo.summary}{memo.total > 0 && <> — 詳しくは、いちばん下の「確認メモ」</>}</p>
    {(memo.substituted.headline || memo.substituted.lead) && <p className={styles.fixedMark}>定型文: {[memo.substituted.headline && "見出し", memo.substituted.lead && "導入文"].filter(Boolean).join("・")}はAIの文ではなく、定型文です。書き直してください。</p>}
    <Field label="見出し(今回のひとこと)" value={value.headline} onChange={headline => setValue({ ...value, headline })} />
    <Field label="リード" value={value.lead} long onChange={lead => setValue({ ...value, lead })} />
    {value.parts.map((part, index) => <fieldset key={index} className={styles.editPart}>
      <legend>{index + 1}. {part.type === "highlight" ? "大きな一文" : part.type === "numbers" ? "数字(数字は直せません)" : part.type}</legend>
      {part.type !== "highlight" && <Field label="見出し" value={part.heading} onChange={heading => setPart(index, { heading })} />}
      {/* Owner, Dec 19: 今週の主な結論 is a list of cards; each card is edited (or removed) on its own, and the body follows the cards so they stay cards. */}
      {part.type === "text" && part.items && part.items.length > 0 ? part.items.map((item, at) => <div key={at} className={styles.pair}>
        <Field label={`カード${at + 1}`} value={item.text} long onChange={text => { const items = part.items!.map((p, i) => (i === at ? { ...p, text } : p)); setPart(index, { items, body: items.map(p => `・${p.text}`).join("\n") }); }} />
        <button type="button" className={styles.remove} onClick={() => { const items = part.items!.filter((_, i) => i !== at); setPart(index, { items, body: items.map(p => `・${p.text}`).join("\n") }); }}>このカードを外す</button>
      </div>) : part.type === "text" && <Field label="本文" value={part.body} long onChange={body => setPart(index, { body })} />}
      {part.type === "highlight" && <Field label="文" value={part.text} onChange={text => setPart(index, { text })} />}
      {part.type === "numbers" && <Field label="補足" value={part.note} onChange={note => setPart(index, { note })} />}
      {part.type === "chart" && <Field label="補足" value={part.note} onChange={note => setPart(index, { note })} />}
      {part.type === "timeline" && part.points.map((point, at) => <div key={at} className={styles.pair}>
        <Field label="いつ" value={point.when} onChange={when => setPart(index, { points: part.points.map((p, i) => (i === at ? { ...p, when } : p)) })} />
        <Field label="出来事" value={point.event} onChange={event => setPart(index, { points: part.points.map((p, i) => (i === at ? { ...p, event } : p)) })} />
        <Field label="ひとこと" value={point.comment} onChange={comment => setPart(index, { points: part.points.map((p, i) => (i === at ? { ...p, comment } : p)) })} />
      </div>)}
      {part.type === "schedule" && part.items.map((item, at) => <div key={at} className={styles.pair}>
        <Field label={`${item.date} の予定`} value={item.name} onChange={name => setPart(index, { items: part.items.map((p, i) => (i === at ? { ...p, name } : p)) })} />
        <Field label="ひとこと" value={item.comment} onChange={comment => setPart(index, { items: part.items.map((p, i) => (i === at ? { ...p, comment } : p)) })} />
      </div>)}
      <button type="button" className={styles.remove} onClick={() => setValue({ ...value, parts: value.parts.filter((_, at) => at !== index) })}>この部分を外す</button>
    </fieldset>)}
    <IssueView issue={value} />
    {memo.total > 0 && <details className={styles.memo}>
      <summary>確認メモ({memo.total}件・読者には見えません)</summary>
      {memo.groups.map(group => <section key={group.kind}><h4>{group.title}</h4><ul>{group.lines.map((line, index) => <li key={index}>{line.text}{line.code && <code>{line.code}</code>}</li>)}</ul></section>)}
    </details>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}>
      <button type="button" disabled={busy} onClick={() => void run("draft", "下書きを保存しました")}>保存</button>
      <button type="button" disabled={busy} className={styles.publish} onClick={() => void run("publish", "公開しました")}>公開</button>
      {/* An edited draft's English is out of date: the preview shows the Japanese to English readers, as the page will. */}
      <button type="button" disabled={busy} onClick={() => onPreview(value === draft ? value : { ...value, en: undefined })}>上で読者の見え方を確認</button>
      <button type="button" disabled={busy} className={styles.danger} onClick={() => void run("delete", "消しました")}>消す</button>
    </div>
  </details>;
}

/** The English edition's line on a draft (owner, Nov 30). */
function englishLine(english: NonNullable<Issue["english"]>, edited: boolean) {
  if (edited || english.state === "stale") return "英語版: 日本語を直したので、いまの英語版は使いません。公開のときに作り直します。それまで英語の読者には日本語を表示します。";
  if (english.state === "fresh") return "英語版: 作成済み。数字・銘柄の確認済みです。";
  if (english.state === "pending") return "英語版: 作成待ちです。監視サービスが1分ごとに順番に作ります。";
  // Owner, Dec 1: one automatic retry about ten minutes after a failure; an English issue with Japanese sentences in it is never shown.
  if (english.state === "retry") return "英語版: 作成に失敗しました。10分後から自動でやり直し、公開中の号はできるまで最長1時間おきに続けます。それまで英語の読者には日本語を表示します。";
  if (english.state === "failed") return "英語版: やり直しても作成できませんでした。英語の読者には日本語を表示します。日本語を直して公開すると作り直します。";
  if (english.state === "checks") return `英語版: ${english.kept.length}か所が数字・銘柄の確認に通らず、もう一度頼んでも直りませんでした。英語の読者には日本語を表示します。日本語を直して公開すると作り直します。`;
  return "英語版: まだありません。公開のときに作ります。";
}

/** Publish one draft. Owner, Nov 29: one published issue per week. When the week already has one, the monitor refuses
 * (weekly-week-published); the owner is asked, and only a "replace" answer publishes this draft in its place. The replaced issue goes to the
 * archive, where it can be brought back. */
async function publishOnce(id: string) {
  const first = await send("publish", { id });
  if (first.data?.error !== "weekly-week-published") return first;
  if (!window.confirm("この週の号は、すでに公開されています。この下書きで置き換えますか?\n前の号は読者から見えなくなり、アーカイブに残ります。あとで戻せます。")) return { ok: false, data: { error: "weekly-cancelled" } };
  return send("publish", { id, replace: true });
}

/** Save a draft as it stands, then publish it (the same two steps as the draft card's 公開). */
async function publishDraft(value: Issue) {
  const saved = await send("draft", { id: value.id, date: value.date, headline: value.headline, lead: value.lead, parts: value.parts, sources: value.sources, notes: value.notes ?? [] });
  return saved.ok ? publishOnce(value.id) : saved;
}

type Existing = { id: string; number: number | null; status: "draft" | "published"; date: string; headline: string; createdAt: string };

/** Owner, Nov 21: 「下書きを作る」 sits at the top of the page. The settings (自動公開, the Saturday run) stay at the bottom. */
function GenerateNow({ generation, onWatch }: { generation: OwnerState["generation"]; onWatch: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [found, setFound] = useState<{ date: string; existing: Existing[] } | null>(null);
  // Owner, Nov 29: one optional line on what to fix in the remade draft. Empty by default; sent with this press only.
  const [ask, setAsk] = useState("");
  const request = async (confirm: boolean) => {
    setBusy(true); setError("");
    const note = ask.trim();
    const result = await send("generate", { ...(confirm ? { confirm: true } : {}), ...(note ? { request: note } : {}) });
    setBusy(false);
    // Owner, Nov 29: the week already has a draft or an issue. Nothing is made yet: what is there is shown, and the owner decides.
    if (result.data?.error === "weekly-exists" && Array.isArray(result.data.existing)) { setFound({ date: String(result.data.date ?? ""), existing: result.data.existing }); return; }
    if (!result.ok) { setError(result.data?.error === "weekly-not-configured" ? "AIの設定がまだ終わっていません(監視サービスの設定が必要です)" : result.data?.error === "weekly-already-running" ? "いま作っています。しばらくお待ちください。" : result.data?.error === "invalid-weekly-request" ? "直してほしいところは、1行・200字までで書いてください。" : "始められませんでした。"); return; }
    setFound(null); setAsk("");
    onWatch();
  };
  // Owner, Nov 15 (cost): the Saturday run is the only automatic one; another draft costs one more AI request, so it is asked first.
  // Owner, Dec 19 (「新しく作る⇒確認⇒確認⇒確認ってアホなん？」): one question only. It says everything the later ones said (cost, that what is
  // there stays, that the new draft is not published by itself), and the request goes with confirm, so no 「すでにあります」 step follows.
  const makeNow = async () => {
    if (!window.confirm("新しく下書きを作りますか?")) return;
    setBusy(true);
    await request(true);
  };
  // Asked again, with what is there in view: the new draft is added next to it; nothing existing is changed or published.
  const makeAnyway = async () => {
    if (!window.confirm("この週の下書きを、もう1つ作ります。いまある下書き・号はそのまま残り、新しい下書きは自動では公開されません。AIの利用料金(1回分)がかかります。よろしいですか?")) return;
    await request(true);
  };
  return <div className={`${styles.owner} ${styles.ownerTop}`}>
    <label className={styles.ask}><span>直してほしいところ（空欄でもOK）</span><input type="text" value={ask} maxLength={200} placeholder="例: NVIDIAの決算をもっと詳しく" disabled={busy || generation.running} onChange={event => setAsk(event.target.value)} /></label>
    <button type="button" disabled={busy || generation.running || !generation.configured} onClick={() => void makeNow()}>{generation.running ? "作っています…(数分かかります)" : "今すぐ下書きを作る"}</button>
    {found && <div className={styles.exists} role="alert">
      <p><b>{shortDate(found.date)}号は、すでにあります。</b>まだ何も作っていません。下の一覧で内容を確認できます。</p>
      <ul>{found.existing.map(item => <li key={item.id}><span>{item.status === "published" ? `公開中 · 第${item.number}号` : "下書き"}</span><b>{item.headline}</b>{item.createdAt && <small>{jstStamp(item.createdAt)}作成</small>}</li>)}</ul>
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={() => setFound(null)}>作らない</button>
        <button type="button" disabled={busy} onClick={() => void makeAnyway()}>それでも新しく作る</button>
      </div>
    </div>}
    {!generation.configured && <p className={styles.empty}>AIの設定がまだ終わっていません。終わるまで、自動でも手動でも作れません。</p>}
    {generation.lastOk === false && <p role="alert" className={styles.error}>前回は作れませんでした({generation.lastError || "原因不明"})</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </div>;
}

/** One folded line per old draft (superseded by a newer draft of the same date, or dated on or before the latest published issue), or per
 * archived draft. 「この版に戻す」 makes it the week's draft again (owner, Nov 29); the week's other drafts go to the archive, nothing is lost. */
function OldDraft({ draft, onChanged, onPreview }: { draft: Issue; onChanged: (message: string) => void; onPreview: (issue: Issue) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const bringBack = async () => {
    setBusy(true); setError("");
    const result = await send("restore", { id: draft.id });
    setBusy(false);
    if (!result.ok) setError("戻せませんでした。"); else onChanged("この版を確認待ちの下書きに戻しました");
  };
  const remove = async () => {
    if (!window.confirm(`${shortDate(draft.date)}の古い下書き「${draft.headline}」を消します。よろしいですか?`)) return;
    setBusy(true); setError("");
    const result = await send("delete", { id: draft.id });
    setBusy(false);
    if (!result.ok) setError("消せませんでした。"); else onChanged("古い下書きを消しました");
  };
  return <li><span><b>{draft.headline}</b><small>{shortDate(draft.date)}{draft.createdAt ? ` · ${jstStamp(draft.createdAt)}作成` : ""}</small></span>
    <span className={styles.oldActions}>
      <button type="button" disabled={busy} onClick={() => onPreview(draft)}>見る</button>
      <button type="button" disabled={busy} onClick={() => void bringBack()}>この版に戻す</button>
      <button type="button" className={styles.danger} disabled={busy} onClick={() => void remove()}>削除</button>
    </span>
    {error && <p role="alert" className={styles.error}>{error}</p>}</li>;
}

function OwnerPanel({ owner, onChanged, shown, latestPublished, publishedAt = null, onPreview }: { owner: OwnerState; onChanged: (message: string) => void; shown: Issue | null; latestPublished: string | null; publishedAt?: string | null; onPreview: (issue: Issue) => void }) {
  const { drafts, archive = [], autoPublish, generateEnabled, generateHour } = owner;
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const { current, older } = arrangeDrafts(drafts, latestPublished, publishedAt);
  const toggleGenerate = async () => { setBusy(true); const result = await send("settings", { generateEnabled: !generateEnabled }); setBusy(false); if (!result.ok) setError("切り替えられませんでした。"); else onChanged(!generateEnabled ? "毎週の自動作成をオンにしました" : "毎週の自動作成をオフにしました"); };
  const changeHour = async (hour: number) => { setBusy(true); const result = await send("settings", { generateHour: hour }); setBusy(false); if (!result.ok) setError("時刻を変えられませんでした。"); else onChanged("作る時刻を変えました"); };
  const toggle = async () => { setBusy(true); const result = await send("settings", { autoPublish: !autoPublish }); setBusy(false); if (!result.ok) setError("切り替えられませんでした。"); else onChanged(!autoPublish ? "確認なしで公開に切り替えました" : "公開前に確認する設定に戻しました"); };
  const remove = async () => {
    if (!shown || !window.confirm(`第${shown.number}号を消します。読者からも見えなくなります。よろしいですか?`)) return;
    setBusy(true); const result = await send("delete", { id: shown.id }); setBusy(false);
    if (!result.ok) setError("消せませんでした。"); else onChanged("消しました");
  };
  // Owner, Dec 19 (「今の号の良い部分は残して、上の2か所だけ直す」): the published issue opened as a new draft with the same content, to be fixed
  // by hand and published in its place. No AI request; nothing is published until 公開 is pressed.
  const copyShown = async () => {
    if (!shown) return;
    setBusy(true); setError("");
    const result = await send("draft", { id: null, date: shown.date, headline: shown.headline, lead: shown.lead, parts: shown.parts, sources: shown.sources, notes: [] });
    setBusy(false);
    if (!result.ok) setError("下書きにできませんでした。"); else onChanged("この号を下書きにしました。下の「確認待ちの下書き」で直せます");
  };
  // Owner, Nov 15: the issue is read at the top; below it, the drafts to review (the newest per date only), the old ones folded, then the settings.
  return <section className={styles.owner} aria-label="運営者">
    <h2>運営者 · 下書きの管理</h2>
    {shown && <div className={styles.actions}><button type="button" disabled={busy} onClick={() => void copyShown()}>この号を下書きにして直す</button></div>}
    <h3 className={styles.ownerHeading}>確認待ちの下書き</h3>
    {current.length === 0 ? <p className={styles.empty}>確認待ちの下書きはありません。</p> : current.map(draft => <Draft key={draft.id} draft={draft} onDone={onChanged} onPreview={onPreview} />)}
    {older.length > 0 && <details className={styles.oldDrafts}>
      <summary>過去の下書き（{older.length}件）</summary>
      <ul>{older.map(draft => <OldDraft key={draft.id} draft={draft} onChanged={onChanged} onPreview={onPreview} />)}</ul>
    </details>}
    {/* Owner, Nov 29: drafts of a week that has been published, drafts older than four weeks and replaced issues, out of the way. */}
    {archive.length > 0 && <details className={styles.oldDrafts}>
      <summary>アーカイブ（{archive.length}件）</summary>
      <ul>{archive.map(draft => <OldDraft key={draft.id} draft={draft} onChanged={onChanged} onPreview={onPreview} />)}</ul>
    </details>}
    <h3 className={styles.ownerHeading}>設定</h3>
    <label className={styles.switch}><input type="checkbox" role="switch" checked={autoPublish} disabled={busy} onChange={() => void toggle()} /><span>確認なしで自動公開</span><small>{autoPublish ? "オン: 作られた号はすぐ公開されます" : "オフ: 下書きを確認してから公開します"}</small></label>
    <div className={styles.generate}>
      <label className={styles.switch}><input type="checkbox" role="switch" checked={generateEnabled} disabled={busy} onChange={() => void toggleGenerate()} /><span>毎週土曜に下書きを自動で作る</span><small>{generateEnabled ? `オン: 毎週土曜の${generateHour}時(日本時間)に、下書きを1つ作ります` : "オフ: 自動では作りません"}</small></label>
      <div className={styles.hour}><span id="weekly-generate-hour">作る時刻(土曜・日本時間)</span><select aria-labelledby="weekly-generate-hour" value={generateHour} disabled={busy} onChange={event => void changeHour(Number(event.target.value))}>{Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{hour}時</option>)}</select></div>
    </div>
    {shown && <button type="button" className={styles.danger} disabled={busy} onClick={() => void remove()}>この号(第{shown.number}号)を消す</button>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}

/** The first page of issues as the member's own request returns it, read on the server so the page opens with the issue in place (owner,
 * Nov 21: RIZEL'S DESK opened in about three stages). Only a successful answer is passed; anything else is asked again by the browser. */
export type WeeklyInitial = { issue: Issue | null; latest: number | null; issues: Listed[]; hasMore: boolean };

export default function WeeklyIssues({ initial, initialOwner, standby = false }: { initial?: WeeklyInitial; initialOwner?: OwnerState; standby?: boolean } = {}) {
  const [lang, setLang] = useResearchLanguage();
  const ownerMode = useOwnerMode();
  const settled = useMemberSettled();
  const refreshIdentity = useIdentityRefresh();
  const [state, setState] = useState<State>(initial ? "ready" : "loading");
  const [issue, setIssue] = useState<Issue | null>(initial?.issue ?? null), [latest, setLatest] = useState<number | null>(initial?.latest ?? null);
  const [list, setList] = useState<Listed[]>(initial?.issues ?? []), [hasMore, setHasMore] = useState(initial?.hasMore ?? false), [pick, setPick] = useState(false), [more, setMore] = useState(false);
  // The server's first page is used as it is; the browser asks again only when the reader picks another issue or something changed.
  const seeded = useRef(initial !== undefined);
  const [owner, setOwner] = useState<OwnerState | null>(initialOwner ?? null), [message, setMessage] = useState(""), [revision, setRevision] = useState(0);
  const ownerSeeded = useRef(initialOwner !== undefined);
  // The server read the drafts only for the owner (owner mode, checked there), so until the membership display has started, that decides
  // the view; the page then opens on the owner's final view instead of the member's (owner, Nov 21).
  const ownerView = ownerMode || (!settled && initialOwner !== undefined);
  const [publishing, setPublishing] = useState(false), [publishError, setPublishError] = useState(""), [ownerAsked, setOwnerAsked] = useState(initialOwner !== undefined);
  const [number, setNumber] = useState<number | null>(null), [preview, setPreview] = useState<Issue | null>(null);

  useEffect(() => {
    // The route's loading screen draws this page in its waiting state only; the page itself asks.
    if (standby) return;
    if (seeded.current && number === null && revision === 0) return;
    seeded.current = false;
    let live = true;
    // The sign-in token is renewed first (as on the other desk pages), so a PRO member whose token lapsed in the background is not
    // shown the PRO lock. While the sign-in library is still starting, the page keeps waiting and asks again once it is ready.
    void refreshIdentity().then(() => fetch(`/api/research/weekly-issues?limit=6${number ? `&number=${number}` : ""}`, { cache: "no-store" })).then(async response => {
      if (!live) return;
      if (response.status === 401 || response.status === 403) { setState(response.status === 401 ? "signed-out" : "pro-required"); return; }
      const data = await response.json();
      if (!live) return;
      if (!response.ok || data.ok === false) { setState("error"); return; }
      setIssue(data.issue); setLatest(data.latest); setList(data.issues); setHasMore(data.hasMore); setState("ready");
    }).catch(error => { if (live && !(error instanceof Error && error.message === "identity-loading")) setState("error"); });
    return () => { live = false; };
  }, [number, revision, refreshIdentity, standby]);
  useEffect(() => {
    if (!ownerMode || standby) return;
    if (ownerSeeded.current && revision === 0) return;
    ownerSeeded.current = false;
    void fetch("/api/research/weekly-issues?view=owner", { cache: "no-store" }).then(response => (response.ok ? response.json() : null)).then(data => { const next = ownerState(data); if (next) setOwner(next); }).catch(() => undefined).finally(() => setOwnerAsked(true));
  }, [ownerMode, revision, standby]);
  const olderPage = async () => {
    const last = list[list.length - 1]; if (!last) return;
    const response = await fetch(`/api/research/weekly-issues?limit=6&before=${last.number}`, { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json(); setList(current => [...current, ...data.issues]); setHasMore(data.hasMore); setMore(true);
  };
  // After "make one now": look again every few seconds (the model takes a few minutes) until it has finished.
  const watch = () => {
    setMessage("下書きを作っています。できたら下の「確認待ち」に出ます(通知も届きます)");
    let rounds = 0;
    const timer = window.setInterval(() => { rounds += 1; setRevision(value => value + 1); if (rounds >= 60) window.clearInterval(timer); }, 6000);
    window.setTimeout(() => window.clearInterval(timer), 6 * 60 * 1000);
  };
  const changed = (text: string) => { setMessage(text); setNumber(null); setPreview(null); setRevision(value => value + 1); };
  // Owner, Dec 19 (「作っていますのあと出来ましたも何もない」): when a draft being made finishes, say so (or say it failed).
  const running = owner?.generation.running ?? false, [wasRunning, setWasRunning] = useState(false);
  if (running !== wasRunning) {
    setWasRunning(running);
    if (wasRunning && !running) setMessage(owner?.generation.lastOk === false ? `下書きを作れませんでした（${owner.generation.lastError || "原因不明"}）` : "下書きができました。下の「確認待ちの下書き」に出ています");
  }
  const ja = lang === "ja";
  // The owner reads the issue at the top as readers will see it: the draft picked for review, else the published issue, else (nothing published
  // yet) the newest draft to review. Members never see a draft.
  const latestPublished = list.find(item => item.number === latest)?.date ?? (issue && issue.number === latest ? issue.date : null);
  const publishedAt = issue && issue.number === latest ? issue.updatedAt ?? null : null;
  const reviewing = ownerView && owner ? preview ?? (issue ? null : arrangeDrafts(owner.drafts, latestPublished, publishedAt).current[0] ?? null) : null;
  const showPreview = (draft: Issue) => { setPreview(draft); window.scrollTo({ top: 0, behavior: "smooth" }); };
  // Owner, Nov 21: 公開 above and below the draft shown at the top.
  const publishShown = async () => {
    if (!reviewing || publishing) return;
    setPublishing(true); setPublishError("");
    const result = await publishDraft(reviewing);
    setPublishing(false);
    if (result.data?.error === "weekly-cancelled") return;
    if (!result.ok) { setPublishError("保存できませんでした。文字数や空欄を確認してください。"); return; }
    changed("公開しました");
  };
  const publishButton = reviewing && <button type="button" className={styles.publishShown} disabled={publishing} onClick={() => void publishShown()}>公開</button>;
  return <ResearchToolShell desk compactTitle lang={lang} setLang={setLang} title={ja ? "週刊 Tech Phase PRO" : "PRO Weekly"} description="">
    {ownerView ? <WeeklyDraftWriter onSaved={changed} /> : !settled && <WeeklyDraftWriterSlot />}
    {ownerView && owner && <GenerateNow generation={owner.generation} onWatch={watch} />}
    {(state === "signed-out" || state === "pro-required") && <section className={styles.notice}><h2>{ja ? "PRO会員限定です" : "Available with PRO"}</h2><p>{ja ? "PRO会員になると、週刊 Tech Phase PRO を読めます。" : "PRO members can read PRO Weekly."}</p><Link href="/research/account">{ja ? "ログイン・会員情報" : "Sign in or view plans"}</Link></section>}
    {state === "loading" && <p className={styles.empty}>{ja ? "読み込み中…" : "Loading…"}</p>}
    {state === "error" && <p role="alert" className={styles.error}>{ja ? "いま読み込めません。少し待ってからもう一度開いてください。" : "We couldn't load this right now. Please try again in a moment."}</p>}
    {state === "ready" && <>
      <div className={styles.bar}>
        {issue ? <button type="button" className={styles.picker} aria-expanded={pick} onClick={() => setPick(value => !value)}>{ja ? `第${issue.number}号` : `Issue ${issue.number}`} · {shortDate(issue.date)} <span aria-hidden="true">▼</span></button> : <span />}
      </div>
      {pick && <section className={styles.past} aria-label={ja ? "これまでの号" : "Past issues"}>
        <header><h2>{ja ? "これまでの号" : "Past issues"}</h2><button type="button" aria-label={ja ? "閉じる" : "Close"} onClick={() => setPick(false)}>✕</button></header>
        <ul>{list.map(item => <li key={item.number}><button type="button" aria-current={issue?.number === item.number ? "true" : undefined} onClick={() => { setNumber(item.number); setPreview(null); setPick(false); }}><b>{ja ? `第${item.number}号` : `Issue ${item.number}`}</b><span>{shortDate(item.date)}</span>{item.number === latest && <i>{ja ? "最新" : "Latest"}</i>}<ListTitle text={ja ? item.listTitle ?? item.headline : item.listTitleEn ?? item.headlineEn ?? item.headline} fallback={`${ja ? `第${item.number}号` : `Issue ${item.number}`} · ${shortDate(item.date)}`} /></button></li>)}</ul>
        {hasMore && <button type="button" className={styles.older} onClick={() => void olderPage()}>{ja ? "さらに前の号を見る" : "See older issues"}</button>}
      </section>}
      {message && <p className={styles.ok} role="status">{message}</p>}
      {reviewing && <div className={styles.previewBar} role="status"><p><b>下書きの確認表示</b>{shortDate(reviewing.date)} · 読者にはまだ見えません</p>{publishButton}{preview && <button type="button" onClick={() => setPreview(null)}>{issue ? "公開中の号に戻す" : "閉じる"}</button>}</div>}
      {publishError && <p role="alert" className={styles.error}>{publishError}</p>}
      {/* The empty message only once the owner's drafts are known too: before, the owner saw it and then jumped to the draft (Nov 21). */}
      {reviewing ? <IssueView issue={reviewing} lang={lang} /> : issue ? <IssueView issue={issue} lang={lang} /> : !(ownerView && !owner && !ownerAsked) && <p className={styles.empty}>{ja ? "まだ公開された号はありません。" : "No issues have been published yet."}</p>}
      {reviewing && <div className={styles.previewBar}>{publishButton}</div>}
    </>}
    {ownerView && owner && <OwnerPanel owner={owner} shown={issue?.number ? issue : null} onChanged={changed} latestPublished={latestPublished} publishedAt={publishedAt} onPreview={showPreview} />}
  </ResearchToolShell>;
}

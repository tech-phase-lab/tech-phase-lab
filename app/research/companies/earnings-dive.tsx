"use client";
import { Fragment } from "react";
import Link from "next/link";
import ProTag from "../pro-experience/pro-tag";
import type { Copy } from "@/lib/research/data";
import type { Dive, DiveCard, DiveHistory, DiveNumbers, DiveSection } from "@/lib/research/watch-earnings";
import { diveMoney, divePerShare, diveScaled, diveUnit, fixedHalfUp, type DiveCurrency } from "@/lib/research/dive-money";
import { keepProse } from "../../keep-tail";
import styles from "./earnings-dive.module.css";

type Lang = "ja" | "en";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const releasedLabel = (releasedOn: string, lang: Lang) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(releasedOn); return !m ? "" : lang === "ja" ? `${Number(m[2])}/${Number(m[3])}発表` : `Reported ${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`; };
const trim = (value: number, places: number) => { const text = fixedHalfUp(value, places); return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text; };
/** Enough decimals that a narrow range never reads as one number (review, Dec 1: PLTR's $2,649–2,653M showed as "$2.65–2.65B"). */
export const rangePlaces = (low: number, high: number, currency: DiveCurrency, places: number, lang: Lang = "en") => {
  let p = places;
  while (p < 3 && low !== high && diveScaled(low, currency, lang, p) === diveScaled(high, currency, lang, p)) p += 1;
  return p;
};
/** A tile's number in pieces that never break inside: a range such as 「16,631.4〜17,267.4」 or "NT$1,663.1–1,726.7B" breaks only after its
 * 〜 / –, and a currency mark of two letters or more ("NT$") may stand on its own line, so the amount keeps a readable size (display audit,
 * Dec 7; owner: never shrink a figure to a tiny size to force one line). */
const RANGE = /^(.*?[\d.,])([〜–])(.+)$/;
const tilePieces = (value: string) => {
  const prefix = /^[A-Z]{1,3}\$(?=[\d−])/.exec(value)?.[0];
  const rest = prefix && prefix.length > 1 ? value.slice(prefix.length) : value;
  const range = RANGE.exec(rest);
  return [...(rest === value ? [] : [prefix!]), ...(range ? [range[1] + range[2], range[3]] : [rest])];
};
/** The number with its unit attached (owner, Dec 15: 「1,158.44億ドル」「2.68ドル」 on one line, the unit at its usual size); a range takes two
 * lines, 「1,261〜」 then 「1,339億ドル」. */
function TileValue({ value, unit }: { value: string; unit: string }) {
  const pieces = tilePieces(value), range = RANGE.test(value);
  return <>{pieces.map((piece, index) => <Fragment key={index}>{index > 0 && (range && index === pieces.length - 1 ? <br /> : <wbr />)}<b>{piece}{index === pieces.length - 1 && unit && <small>{unit}</small>}</b></Fragment>)}</>;
}
/** The widest line of a tile's figure, unit included, in the CSS's monospace columns (.62em), measured in the face the figures use (digits
 * .64em, a comma or point .28em, a full-width 〜 1em, a unit character at its own smaller size about .62em). */
const pieceEm = (text: string) => [...text].reduce((sum, char) => sum + (/[,.]/.test(char) ? .28 : char === "〜" ? 1 : /[ -~]/.test(char) ? .64 : .62), 0);
const tileChars = (value: string, unit = "") => { const pieces = tilePieces(value); return Math.max(...pieces.map((piece, i) => pieceEm(piece + (i === pieces.length - 1 ? unit : "")))) / .62; };
/** The tiles' notes (「前期比 +12.4%」「予想比 +5.7%」) in one full-width line under the three tiles, each named by its tile and never broken
 * inside (owner, Dec 15: a note wrapped in its narrow column); the line breaks only between notes. */
function TileNotes({ tiles, toned, lang }: { tiles: { label: string; note: string; tone?: string }[]; toned: boolean; lang: Lang }) {
  const shown = tiles.filter(tile => tile.note);
  if (!shown.length) return null;
  return <p className={styles.tileNotes}>{shown.map((tile, i) => <Fragment key={tile.label}>{i > 0 && (lang === "ja" ? "・" : " · ")}<span className={toned && tile.tone ? styles[`t_${tile.tone}`] : undefined}>{tile.label} {tile.note}</span></Fragment>)}</p>;
}
const pctText = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)}%`;
const LABELS: Record<DiveSection["key"], Copy> = {
  happened: { ja: "何が起きたか", en: "What happened" }, good: { ja: "いい点", en: "The good" }, watch: { ja: "気をつける点", en: "Watch out" },
  means: { ja: "どうなるか", en: "What it means" }, view: { ja: "見方", en: "How to read it" },
};
const CARD_HEADINGS: Record<"growth" | "change" | "caution" | "next", Copy> = {
  growth: { ja: "01　成長の中身", en: "01  WHAT DROVE GROWTH" }, change: { ja: "02　前回からの変化", en: "02  CHANGE FROM LAST QUARTER" },
  caution: { ja: "03　注意点", en: "03  RISKS TO WATCH" }, next: { ja: "04　次に見るポイント", en: "04  WHAT TO WATCH NEXT" },
};

function Bar({ label, value, width, tone }: { label: string; value: string; width: number; tone: "blue" | "gold" | "red" }) {
  return <div className={styles.barRow}><div className={styles.barHead}><span>{label}</span><b className={tone === "red" ? styles.redText : undefined}>{value}</b></div>
    <div className={styles.track}><i className={styles[tone]} style={{ width: `${Math.max(2, Math.min(100, width))}%` }} /></div></div>;
}
function Details({ card, lang }: { card: DiveCard; lang: Lang }) {
  return <details className={styles.more}>
    <summary>{lang === "ja" ? "詳しい解説" : "Details"}</summary>
    <div className={styles.moreBody}>
      {card.sections.map(section => <section key={section.key}><h4 className={styles[`h_${section.key}`]}>{LABELS[section.key][lang]}</h4><p>{keepProse(section.text[lang], lang === "en")}</p></section>)}
    </div>
  </details>;
}
function Chips({ card, lang }: { card: DiveCard; lang: Lang }) {
  return <div className={styles.chips}>{card.chips.map((chip, i) => <span key={i} className={`${styles.chip} ${styles[`chip_${chip.tone}`]}`}>{chip.text[lang]}</span>)}</div>;
}
function Shell({ id, heading, card, lang, children, tail }: { id: string; heading: Copy; card: DiveCard; lang: Lang; children?: React.ReactNode; tail?: React.ReactNode }) {
  return <section className={styles.card} aria-labelledby={`dive-${id}`}>
    <p className={styles.cardNo} id={`dive-${id}`}>{heading[lang]}</p>
    <h3 className={styles.headline}>{card.headline[lang]}</h3>
    {children}
    <Chips card={card} lang={lang} />
    {tail}
    <Details card={card} lang={lang} />
  </section>;
}

function Growth({ card, numbers, currency, lang }: { card: DiveCard; numbers: DiveNumbers; currency: DiveCurrency; lang: Lang }) {
  const seg = numbers.segments?.find(s => s.key === card.segment);
  const max = seg ? Math.max(seg.revenue, seg.previous) * 1.05 : 1;
  return <Shell id="growth" heading={CARD_HEADINGS.growth} card={card} lang={lang}>
    {seg && <><Bar label={lang === "ja" ? "前四半期" : "Previous quarter"} value={diveMoney(seg.previous, currency, lang)} width={seg.previous / max * 100} tone="blue" />
      <Bar label={lang === "ja" ? "今四半期" : "This quarter"} value={diveMoney(seg.revenue, currency, lang)} width={seg.revenue / max * 100} tone="gold" /></>}
  </Shell>;
}
function Change({ card, numbers, history, periodQuarter, currency, lang }: { card: DiveCard; numbers: DiveNumbers; history: DiveHistory[]; periodQuarter: number; currency: DiveCurrency; lang: Lang }) {
  const bars = [...history.map(h => ({ label: h.label, value: h.value })), { label: `Q${periodQuarter}`, value: numbers.revenue.current }];
  const max = Math.max(...bars.map(b => b.value));
  return <Shell id="change" heading={CARD_HEADINGS.change} card={card} lang={lang}>
    {history.length >= 3 && <figure className={styles.chart}>
      <figcaption>{lang === "ja" ? `売上高の推移(${diveUnit(currency, lang)})` : `Revenue trend (${diveUnit(currency, lang)})`}</figcaption>
      <div className={styles.bars} style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }} role="img"
        aria-label={bars.map(b => `${b.label} ${diveScaled(b.value, currency, lang)}`).join(", ")}>
        {bars.map((b, i) => <div key={i}><i className={i === bars.length - 1 ? styles.gold : styles.blue} style={{ height: `${Math.max(4, b.value / max * 100)}%` }} /><span>{b.label}</span></div>)}
      </div>
    </figure>}
  </Shell>;
}
function Caution({ card, numbers, marginLabel, lang }: { card: DiveCard; numbers: DiveNumbers; marginLabel: Copy; lang: Lang }) {
  const seg = numbers.segments?.find(s => s.key === card.segment);
  const gm = numbers.grossMargin, guide = numbers.guidance?.grossMarginPercent;
  // As shown (two places at most): an outlook midpoint that reads the same as this quarter is "in line", never above or below (member
  // audit P04, Dec 8: CRDO 68% against a 67–69% outlook was called "above").
  const level = gm && guide != null ? (trim(guide, 2) === trim(gm.current, 2) ? "same" : guide < gm.current ? "below" : "above") : null;
  const below = level === "below";
  const lower = gm && guide != null ? <div className={styles.lower}>
      <Bar label={lang === "ja" ? `${marginLabel.ja} 今回の実績` : `${marginLabel.en}: this quarter`} value={`${trim(gm.current, 2)}%`} width={gm.current} tone="blue" />
      <Bar label={lang === "ja" ? `${marginLabel.ja} 次期の見通し` : `${marginLabel.en}: next quarter outlook`} value={`${lang === "ja" ? "約" : "~"}${trim(guide, 2)}%`} width={guide} tone={below ? "red" : "gold"} />
      <p className={styles.note}>{level === "same" ? (lang === "ja" ? "見通しの中央値は、今回の実績とほぼ同じ水準です" : "The midpoint is roughly in line with this quarter’s result.")
        : lang === "ja" ? `見通しは、今回の実績を${below ? "下回" : "上回"}ります` : `The outlook is ${below ? "below" : "above"} this quarter's result`}</p>
    </div> : null;
  return <Shell id="caution" heading={CARD_HEADINGS.caution} card={card} lang={lang} tail={gm && guide != null ? lower : null}>
    {seg && <><Bar label={lang === "ja" ? "前四半期" : "Previous quarter"} value={`${trim(seg.previousOperatingMargin, 1)}%`} width={seg.previousOperatingMargin} tone="blue" />
      <Bar label={lang === "ja" ? "今四半期" : "This quarter"} value={`${trim(seg.operatingMargin, 1)}%`} width={seg.operatingMargin} tone="red" /></>}
  </Shell>;
}
function Next({ card, numbers, currency, lang }: { card: DiveCard; numbers: DiveNumbers; currency: DiveCurrency; lang: Lang }) {
  const guide = numbers.guidance;
  const cur = numbers.revenue.current;
  const lo = guide ? Math.min(cur, guide.low) * 0.92 : 0, hi = guide ? guide.high * 1.06 : 1;
  // MU's English edges keep one decimal ($60.0); smaller issuers need two ($0.62).
  // Under $1B in English, three places on the $B axis, so the edges keep the release's millions ($0.525 / $0.535, not $0.53 / $0.54).
  const edgePlaces = guide && lang === "en" && currency !== "KRW" && guide.high < 1000 ? 3 : guide ? rangePlaces(guide.low, guide.high, currency, lang === "ja" || guide.high < 10_000 || currency === "KRW" ? 2 : 1, lang) : 2;
  const at = (v: number) => `${Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100))}%`;
  return <Shell id="next" heading={CARD_HEADINGS.next} card={card} lang={lang}>
    {guide && <figure className={styles.range}>
      <figcaption>{lang === "ja" ? `次期の売上見通し(${diveUnit(currency, lang)})` : `Next quarter revenue outlook (${diveUnit(currency, lang)})`}</figcaption>
      <div className={styles.rangeTrack}>
        <span className={styles.nowLabel} style={{ left: at(cur) }}>{lang === "ja" ? `今期 ${diveScaled(cur, currency, lang)}` : `This qtr ${diveScaled(cur, currency, lang)}`}</span>
        <i className={styles.now} style={{ left: at(cur) }} />
        {guide.low === guide.high
          ? <><i className={styles.span} style={{ left: at(guide.low), width: "1.5%" }} /><span className={styles.edge} style={{ left: at(guide.low) }}>{diveScaled(guide.low, currency, lang, edgePlaces)}</span></>
          : <><i className={styles.span} style={{ left: at(guide.low), width: `${(guide.high - guide.low) / (hi - lo) * 100}%` }} />
            {/* Ends closer than a label's width share one label (review, Dec 1: PLTR's 2.649 and 2.653 were drawn over each other). */}
            {(guide.high - guide.low) / (hi - lo) < 0.25
              ? <span className={styles.edge} style={{ left: at((guide.low + guide.high) / 2) }}>{diveScaled(guide.low, currency, lang, edgePlaces)}–{diveScaled(guide.high, currency, lang, edgePlaces)}</span>
              : <><span className={styles.edge} style={{ left: at(guide.low) }}>{diveScaled(guide.low, currency, lang, edgePlaces)}</span>
                <span className={styles.edge} style={{ left: at(guide.high) }}>{diveScaled(guide.high, currency, lang, edgePlaces)}</span></>}</>}
      </div>
    </figure>}
  </Shell>;
}
function EpsCard({ numbers, currency, lang }: { numbers: DiveNumbers; currency: DiveCurrency; lang: Lang }) {
  // Built only when an analyst estimate was read; a missing estimate means no card, never an empty one.
  if (numbers.epsEstimate == null || numbers.adjustedEPS == null || numbers.epsEstimate <= 0) return null;
  const diff = (numbers.adjustedEPS / numbers.epsEstimate - 1) * 100, beat = diff >= 0, max = Math.max(numbers.epsEstimate, numbers.adjustedEPS) * 1.05;
  return <section className={styles.card} aria-labelledby="dive-eps">
    <p className={styles.cardNo} id="dive-eps">{lang === "ja" ? "EPS　予想との差" : "EPS VS. ESTIMATE"}</p>
    <h3 className={styles.headline}>{lang === "ja" ? `調整後EPSは、予想を${beat ? "上回" : "下回"}りました` : `Adjusted EPS ${beat ? "beat" : "missed"} estimates`}</h3>
    <Bar label={lang === "ja" ? "予想(アナリスト平均)" : "Estimate (analyst average)"} value={divePerShare(numbers.epsEstimate, currency, lang)} width={numbers.epsEstimate / max * 100} tone="blue" />
    <Bar label={lang === "ja" ? "実績" : "Actual"} value={divePerShare(numbers.adjustedEPS, currency, lang)} width={numbers.adjustedEPS / max * 100} tone="gold" />
    <div className={styles.chips}><span className={`${styles.chip} ${beat ? styles.chip_up : styles.chip_down}`}>{lang === "ja" ? `${pctText(diff)} ${beat ? "上回る" : "下回る"}` : `${beat ? "Beat" : "Missed"} by ${Math.abs(diff).toFixed(1)}%`}</span></div>
    <details className={styles.more}><summary>{lang === "ja" ? "EPSとは" : "What is EPS?"}</summary><div className={styles.moreBody}><p>{keepProse(lang === "ja"
      ? "EPS＝1株あたり利益。調整後の数字です"
      : "EPS means earnings per share. The figures here are adjusted EPS.", lang === "en")}</p></div></details>
  </section>;
}

const MU_MARGIN: Copy = { ja: "調整後粗利益率", en: "Adj. gross margin" }, MU_EPS: Copy = { ja: "調整後EPS", en: "Adjusted EPS" };
/** What the dive needs from MU's live snapshot (WatchEarnings) or from a reviewed lib/research/dives/<TICKER>.json. */
export type DiveLive = { period: string; releasedOn: string; publicAt?: string | null; dive: Dive | null };
type Props = {
  lang: Lang; name: string; ticker: string; live: DiveLive | null; unlocked: boolean; history?: DiveHistory[]; failed: boolean;
  /** The issuer's currency (amounts in millions of it). MU: USD. */
  currency?: DiveCurrency;
  /** The quarter on the chart's last bar; MU reads it from its "FQ4 2026" label. */
  periodQuarter?: number;
  /** A reviewed file's review date. No longer shown: the green "reflected" pills were removed (owner, 11/26). */
  reviewedOn?: string;
  /** The margin and EPS labels from the file's `basis` (TIFRS, US GAAP, non-GAAP…). MU: 調整後粗利益率 / 調整後EPS. */
  marginLabel?: Copy; epsLabel?: Copy;
  /** The note under the outlook tile; a figure Tech Phase derived (CRWV's implied quarter) must not be called the company's own. */
  outlookNote?: Copy;
  /** The PRO deep analysis of this company's release, shown at the end of this section (owner, Dec 14: one deep-dive section, at the
   * bottom of the stock page). */
  analysis?: React.ReactNode;
};
export default function EarningsDive({ lang, name, ticker, live, unlocked, history = [], failed, currency = "USD", periodQuarter, marginLabel = MU_MARGIN, epsLabel = MU_EPS, outlookNote, analysis }: Props) {
  const ja = lang === "ja";
  const dive = live?.dive ?? null, numbers = dive?.numbers ?? null, summary = dive?.summary ?? null;
  const period = /^FQ([1-4]) (20\d{2})$/.exec(live?.period ?? "");
  const lastQuarter = periodQuarter ?? (period ? Number(period[1]) : 4);
  const perShare = (value: number) => divePerShare(value, currency, lang);
  /** "600〜630" (億ドル) / "$60–63B"; under $10B two places ("$2.65–2.75B"), three when two would make both ends the same ("$2.649–2.653B");
   * under $1B in millions, as the release gives it ("$525–535M", review Dec 1: "$0.53–0.54B" read as a different range). */
  const range = (low: number, high: number) => {
    if (low === high) return ja ? diveScaled(low, currency, lang) : diveMoney(low, currency, lang);
    if (ja) return `${diveScaled(low, currency, lang)}〜${diveScaled(high, currency, lang)}`;
    if (currency !== "KRW" && high < 1000 && low >= 0) return `${diveUnit(currency, lang).slice(0, -1)}${trim(low, 1)}–${trim(high, 1)}M`;
    // From $10B up, whole billions only when both ends are whole billions (Dec 1 English review: AMD "$13.6–14.4B", and "$13.5–15.0B", not "$14–15B").
    const whole = (value: number) => Number(diveScaled(value, currency, lang, 0).replace(/,/g, "")) === Number(diveScaled(value, currency, lang, 2).replace(/,/g, ""));
    const places = rangePlaces(low, high, currency, high >= 10_000 && currency !== "KRW" ? (whole(low) && whole(high) ? 0 : 1) : 2), unit = diveUnit(currency, lang);
    return `${unit.slice(0, -1)}${diveScaled(low, currency, lang, places)}–${diveScaled(high, currency, lang, places)}${unit.slice(-1)}`;
  };
  const header = <header className={styles.top}>
    <div className={styles.titleRow}><h2>{ja ? "決算の深掘り" : "Earnings Deep Dive"}</h2><ProTag /></div>
    {live && <p className={styles.sub}>{name} ({ticker}){ja ? "　" : "  "}{live.period}{ja ? "　" : "  "}{releasedLabel(live.releasedOn, lang)}</p>}
  </header>;
  if (!unlocked) return <section className={styles.dive}>{header}<p className={styles.lock}><Link href="/research/account">{ja ? "ログイン・プランを確認" : "Sign in / View your plan"} →</Link></p></section>;
  if (!numbers) return <section className={styles.dive} aria-busy="true">{header}
    <div className={styles.pills}><span className={`${styles.pill} ${styles.wait}`}><i />{ja ? "準備中" : "Coming soon"}</span><span className={`${styles.pill} ${styles.wait}`}><i />{ja ? "まとめ 確認中" : "Summary checking"}</span></div>
    <p className={styles.checking} role="status">{ja ? "準備中" : "Coming soon"}</p>{analysis}</section>;
  const tiles: { label: string; value: string; unit: string; note: string; tone?: string }[] = [
    { label: ja ? "売上高" : "Revenue", value: ja ? diveScaled(numbers.revenue.current, currency, lang) : diveMoney(numbers.revenue.current, currency, lang), unit: ja ? diveUnit(currency, lang) : "",
      note: ja ? `前期比 ${pctText((numbers.revenue.current / numbers.revenue.previous - 1) * 100)}` : `${pctText((numbers.revenue.current / numbers.revenue.previous - 1) * 100)} QoQ`, tone: numbers.revenue.current >= numbers.revenue.previous ? "up" : "down" },
    ...(numbers.adjustedEPS != null ? [{ label: epsLabel[lang], value: ja ? perShare(numbers.adjustedEPS).replace(/[^\d.,−]+$/, "") : perShare(numbers.adjustedEPS), unit: ja ? perShare(numbers.adjustedEPS).replace(/^[−\d.,]+/, "") : "",
      note: numbers.epsEstimate ? (ja ? `予想比 ${pctText((numbers.adjustedEPS / numbers.epsEstimate - 1) * 100)}` : `${pctText((numbers.adjustedEPS / numbers.epsEstimate - 1) * 100)} vs. est.`) : "", tone: "up" }] : []),
    ...(numbers.guidance ? [{ label: ja ? "次期の見通し" : "Next quarter", value: range(numbers.guidance.low, numbers.guidance.high),
      unit: ja ? diveUnit(currency, lang) : "", note: outlookNote?.[lang] ?? "" }] : []),
  ];
  // On a phone the numbers keep one size across the tiles, small enough that the widest piece fits its column (display audit, Dec 7).
  // Owner, Dec 15: each column is as wide as its figure (at the tiles' usual size) or its label needs, so every figure keeps its unit on its
  // line at one shared size.
  const tileWidth = (tile: { label: string; value: string; unit: string }) => 20 + Math.max(tileChars(tile.value, tile.unit) * .62 * 18, [...tile.label].reduce((sum, char) => sum + (/[ -~]/.test(char) ? 8.5 : 13), 0));
  const tilesStyle = { gridTemplateColumns: tiles.map(tile => `minmax(0, ${Math.round(tileWidth(tile))}fr)`).join(" "), "--fit-chars": Math.max(...tiles.map(tile => tileChars(tile.value, tile.unit))) } as React.CSSProperties;
  const tileStyle = (tile: { value: string; unit: string }) => ({ "--fit-chars": tileChars(tile.value, tile.unit) }) as React.CSSProperties;
  return <section className={styles.dive}>
    {header}
    {/* The green "reflected" pills were a maker's check; members see only the waiting pill (owner, 11/26). */}
    {!summary && <div className={styles.pills} role="status">
      <span className={`${styles.pill} ${styles.wait}`}><i />{dive?.failed ? (ja ? "まとめ 確認中" : "Summary checking") : (ja ? "まとめ 準備中" : "Summary in progress")}</span>
    </div>}
    {summary && <section className={`${styles.card} ${styles.takeaway}`} aria-labelledby="dive-takeaway">
      <p className={styles.cardNo} id="dive-takeaway">{ja ? "結論" : "Takeaway"}</p>
      {summary.conclusion.map((paragraph, i) => <p key={i} className={styles.conclusion}>{keepProse(paragraph[lang], lang === "en")}</p>)}
      <div className={styles.tiles} style={tilesStyle}>{tiles.map(tile => <div key={tile.label} style={tileStyle(tile)}><span>{tile.label}</span><strong><TileValue value={tile.value} unit={tile.unit} /></strong></div>)}</div>
      <TileNotes tiles={tiles} toned lang={lang} />
    </section>}
    {!summary && <div className={styles.tiles} style={tilesStyle}>{tiles.map(tile => <div key={tile.label} style={tileStyle(tile)}><span>{tile.label}</span><strong><TileValue value={tile.value} unit={tile.unit} /></strong></div>)}</div>}
    {!summary && <TileNotes tiles={tiles} toned={false} lang={lang} />}
    <EpsCard numbers={numbers} currency={currency} lang={lang} />
    {summary?.cards.growth && <Growth card={summary.cards.growth} numbers={numbers} currency={currency} lang={lang} />}
    {summary?.cards.change && <Change card={summary.cards.change} numbers={numbers} history={history} periodQuarter={lastQuarter} currency={currency} lang={lang} />}
    {summary?.cards.caution && <Caution card={summary.cards.caution} numbers={numbers} marginLabel={marginLabel} lang={lang} />}
    {summary?.cards.next && <Next card={summary.cards.next} numbers={numbers} currency={currency} lang={lang} />}
    {failed && <p className={styles.checking}>{ja ? "更新を完了できていない項目があります。" : "Some updates are incomplete."}</p>}
    {analysis}
  </section>;
}

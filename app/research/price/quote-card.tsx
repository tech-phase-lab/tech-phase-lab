"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import StockLogo from "../watchlist/stock-logo";
import { useFacts, useNumbersHidden, useQuotes, shortName, type CardQuote } from "./use-market";
import { useLiveQuote } from "./use-live-quote";
import FlashValue from "./flash-value";
import { isEtf } from "@/lib/research/etf";
import { compact, type MarketFacts, nextEarningsText, plain, rangePosition, shownExtended, signedBoth, signedMoney, signedPercent } from "@/lib/research/market-quote";
import { useResearchLanguage } from "../use-research-language";
import StarButton from "./star-button";
import { displayClock, zoneLabel } from "@/lib/research/display-time";
import { closeOfDayLabel, lastCloseDay, marketPhase } from "@/lib/research/us-market-session";
import { useMinute } from "./use-minute";
import { hasCurrentExtended } from "@/lib/research/watchlist-close-view";
import { asOfLabel } from "@/lib/research/search-result-card";
import styles from "./price.module.css";

export type DetailOrigin = "watchlist" | "watch" | "search" | "market";
export const detailHref = (ticker: string, from: DetailOrigin) => `/research/quote/${encodeURIComponent(ticker)}?from=${from}`;
export const toneOf = (value: number | null): "up" | "down" | "flat" => value === null || value === 0 ? "flat" : value > 0 ? "up" : "down";
/** Japan time in Japanese, U.S. Eastern in English (owner, Nov 17). */
const clock = (iso: string, seconds: boolean, ja: boolean) => displayClock(iso, ja ? "ja" : "en", seconds);

export function Eye({ hidden, onToggle, label }: { hidden: boolean; onToggle: () => void; label: string }) {
  return <button type="button" className={styles.eye} aria-pressed={hidden} aria-label={label} onClick={onToggle}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{hidden && <path d="M3 3l18 18" />}
    </svg>
  </button>;
}
export function Tile({ ticker, size = "gauge", eager = false }: { ticker: string; size?: "gauge" | "dial" | "detail"; eager?: boolean }) {
  return <StockLogo ticker={ticker} className={`${styles.tile} ${size === "dial" ? styles.tileDial : size === "detail" ? styles.tileDetail : ""}`} eager={eager} />;
}
/** "取引終了 ・ 06:00 JST" / "Closed · 16:00 ET" (a green point while the regular session is open). */
/** `updatedAt` (a stock page): the time this page last received the price, instead of the quote's own time. */
/** `at`: a fixed moment instead of the real clock — the PRO feature tour's made-up 2035/03/12 09:00, so a sample never shows a real
 * close day such as 「11/27(金)の終値」 beside its made-up price (owner, Nov 30). */
/** `initialNow`: the server's time of this request (the stock page), so the first paint already says 「取引終了・12/8（火）の終値」 instead of a read
 * time that changes to it after hydration (startup-followup, Dec 9). */
export function Status({ quote, ja, update, updatedAt, at, initialNow = null }: { quote: CardQuote; ja: boolean; update?: boolean; updatedAt?: number | null; at?: number; initialNow?: number | null }) {
  const open = quote.session === "regular";
  const minute = useMinute(initialNow);
  const now = at ?? minute;
  // Owner, Nov 29: while nothing trades, the close the price is from instead of a read time ("取引終了・11/28（金）の終値").
  if (!open && now !== null && marketPhase(new Date(now)) === "closed") {
    const close = lastCloseDay(new Date(now));
    return <><span className={styles.dot} data-open={false} aria-hidden="true" /><span>{ja ? `取引終了・${closeOfDayLabel(close, true)}` : `Closed · ${closeOfDayLabel(close, false).replace("Close · ", "")} close`}</span></>;
  }
  // audit-fixes-1208 B1: during the pre-market and after-hours sessions, the same words as the market board instead of 「取引終了」.
  // Owner, watchlist-header-1209 §5: a stock with no price of that session (ASML, BKNG, KLAC, LRCX, SAP, SHOP have none from the provider)
  // reads 「終値」, since the price shown is the regular close.
  const session = open ? "regular" : now !== null ? marketPhase(new Date(now)) : null;
  // The stock page only (the one caller passing `update`); the cards elsewhere keep their words.
  const phase = update && (session === "pre" || session === "post") && now !== null && !hasCurrentExtended(quote.extended, session, now) ? "close" : session;
  const word = open ? (ja ? "取引中" : "Open") : phase === "pre" ? (ja ? "プレ取引中" : "Pre-market") : phase === "post" ? (ja ? "アフター取引中" : "After hours") : phase === "close" ? (ja ? "終値" : "Close") : (ja ? "取引終了" : "Closed");
  // Stock search card 12/18 (owner, 06:34 JST: 「株価の取得も遅くない？」 beside 「アフター取引中 ・ 05:59 JST」): during the pre-market or after hours
  // the quote's own time is the regular session's last minute (15:59 ET), so the line reads the newer time of the price under way instead.
  const time = `${clock(updatedAt ? new Date(updatedAt).toISOString() : latestQuoteTime(quote, session, now), false, ja)} ${zoneLabel(ja ? "ja" : "en")}`;
  // English reads "Closed · Updated 19:56 ET" (was "Closed · 19:56 ET updated").
  // The time and 「更新」 stay together: on a phone a longer state word moves them to the next line whole, never 「新」 alone.
  // audit-fixes-1214 #7: when the time moves to the next line, the 「・」 goes with it and is drawn just left of the box, so neither line
  // ends or starts with it (was 「プレ取引中 ・／22:47 JST 更新」). On one line it reads as before.
  return <><span className={styles.dot} data-open={open} aria-hidden="true" /><span className={styles.stateText} data-ja={ja}><span className={styles.stateWord}>{word}</span><span className={styles.stateWhen}><span className={styles.stateSep}>{ja ? " ・ " : " · "}</span><span style={{ whiteSpace: "nowrap" }}>{ja ? `${time}${update ? " 更新" : ""}` : `${update ? "Updated " : ""}${time}`}</span></span></span></>;
}
/** The newer of the quote's own time and the time of the pre-market / after-hours price under way now (the same session, today in New York). */
export function latestQuoteTime(quote: Pick<CardQuote, "asOf" | "extended">, session: string | null, now: number | null): string {
  if ((session !== "pre" && session !== "post") || now === null || !hasCurrentExtended(quote.extended, session, now)) return quote.asOf;
  const ext = Date.parse(quote.extended!.asOf), own = Date.parse(quote.asOf);
  return Number.isFinite(ext) && (!Number.isFinite(own) || ext > own) ? quote.extended!.asOf : quote.asOf;
}
/** The pre-market / after-hours line: the label, a pulsing point and the time of the latest extended quote, then its price and its move from the close. */
export function Extended({ quote, ja }: { quote: CardQuote; ja: boolean }) {
  // Not shown: a ±0.00% move, a print from inside the regular session or an earlier session (owner, Nov 29: BJRI 「After 12:59」).
  const ext = shownExtended(quote.extended, quote.asOf);
  if (!ext) return null;
  const amount = ext.price - quote.price, tone = toneOf(ext.percentChange);
  return <div className={styles.ext}>
    <span className={styles.extLeft}><span className={styles.extLabel}>{ext.session === "pre" ? (ja ? "プレ" : "Pre") : (ja ? "アフター" : "After")}</span><span className={styles.extTime}><span className={styles.live} aria-hidden="true" />{clock(ext.asOf, true, ja)}</span></span>
    <span className={styles.extRight}><b>{plain(ext.price)}</b><span className={styles[tone]}>{signedBoth(amount, ext.percentChange)}</span></span>
  </div>;
}
export function Gauge({ label, low, high, price, ja }: { label: string; low: number | null; high: number | null; price: number; ja: boolean }) {
  const at = rangePosition(price, low, high);
  void ja;
  return <div className={styles.gauge}><span className={styles.gaugeHead}><span>{label}</span><span>{low === null || high === null ? "—" : `${plain(low)}–${plain(high)}`}</span></span>
    <div className={styles.bar}>{at !== null && <span className={styles.mark} style={{ left: `${at}%` }} />}</div></div>;
}
function Dial({ position, low, high, label }: { position: number | null; low: number | null; high: number | null; label: string }) {
  const t = (position ?? 0) / 100, a = Math.PI * (1 - t), ax = 60 + 50 * Math.cos(a), ay = 60 - 50 * Math.sin(a);
  return <div className={styles.dial}>
    <div className={styles.dialBox}>
      <svg viewBox="0 0 120 66" role="img" aria-label={`${label} ${position === null ? "—" : Math.round(position)}%`}>
        <defs><linearGradient id="gArcDial" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#c9a14e" /><stop offset="1" stopColor="#f3d98b" /></linearGradient></defs>
        <path d="M10 60 A50 50 0 0 1 110 60" fill="none" stroke="#1b2536" strokeWidth="7" strokeLinecap="round" />
        {position !== null && position > 0 && <path d={`M10 60 A50 50 0 0 1 ${ax.toFixed(1)} ${ay.toFixed(1)}`} fill="none" stroke="url(#gArcDial)" strokeWidth="7" strokeLinecap="round" />}
        {position !== null && <><circle cx={ax} cy={ay} r="9" fill="#f3d98b" fillOpacity=".2" /><circle cx={ax} cy={ay} r="5" fill="#f3d98b" stroke="#0b0f16" strokeWidth="2" /></>}
      </svg>
      <div className={styles.dialText}><b>{position === null ? "—" : `${Math.round(position)}%`}</b><span>{label}</span></div>
    </div>
    <div className={styles.dialEnds}><span>{low === null ? "—" : plain(low)}</span><span>{high === null ? "—" : plain(high)}</span></div>
  </div>;
}
const eps = (value: number | null | undefined) => value == null ? "—" : value < 0 ? `−${plain(Math.abs(value))}` : plain(value);

/** The price card. `gauge` (today's range + 52-week range, eye button) is for the watched-22 pages; `dial` (position in the 52-week range, no eye
 * button) is for the stock search. Pressing the card opens the full detail page. Sizes follow the design's E sheet. */
/** `asOf` (the stock search): 「23:07 時点」 on the credit's row, at its right end (owner, Dec 8). */
/** `initial` / `initialNow` (a 監視22銘柄 company page, speed-1209): the server's quote and figures from the shared copies and its time, so the
 * card is complete in the first paint; the card's own reads follow as before. */
type CardProps = { ticker: string; variant: "gauge" | "dial"; from: DetailOrigin; name?: string; star?: boolean; asOf?: ReactNode;
  /** The stock search: the chosen result row's quote, shown at once while the card's own read runs (speed, Dec 10). */ seed?: { quote: CardQuote; at: number } | null;
  initial?: { quotes: Record<string, unknown>; at: number; facts: { facts: unknown; complete: boolean } | null } | null; initialNow?: number | null };
export default function QuoteCard(props: CardProps) {
  return props.variant === "gauge" ? <LiveQuoteCard {...props} /> : <PolledQuoteCard {...props} />;
}
/** The watched-22 pages (owner, Nov 27: their numbers move in real time): the stock page's live quote — every 15 seconds while U.S. stocks
 * trade, paused while the tab is hidden — and the price and day change flash mint up / red down (text colour only). */
function LiveQuoteCard({ ticker, variant, from, name, star = false, asOf, initial = null, initialNow = null }: CardProps) {
  const { quote, failed, loaded } = useLiveQuote(ticker, initial);
  const facts = useFacts(ticker, initial?.facts ? { body: { ok: true, ...initial.facts }, at: initial.at } : null).data;
  return <QuoteCardView ticker={ticker} variant={variant} from={from} name={name} star={star} quote={quote ?? undefined} facts={facts} loaded={loaded} failed={failed} live asOf={asOf} initialNow={initialNow} />;
}
/** The stock search's card (speed, Dec 10, owner: 「銘柄検索で選んだ後の株価ボードが遅い」). Speed-1209 had the whole card wait for the
 * figures as well as the price (up to 1.5 s): the figures of a company nobody had opened lately are a slow provider read (1.3 s on
 * production for ADSK), so the price waited for them. Now the price shows the moment it is known (the chosen row's own quote at once,
 * `seed`, then the card's read), and the four figures keep their places as placeholders until theirs arrives — never 「—」 then a value. */
export const CARD_FACTS_WAIT_MS = 10_000;
/** Stock search card 12/18 (owner: 「株価の取得も遅くない？」): asked every 15 seconds like a stock's page (`fast`; the server reads the provider
 * again only while the plan's minute leaves room, one credit per symbol and 15-second slot for everyone), and its 「時点」 is when this card last
 * received the price, not when the company's profile was read (that stayed at the moment the stock was opened, 06:28 beside a 06:33 price). */
function PolledQuoteCard({ ticker, variant, from, name, star = false, asOf, seed = null }: CardProps) {
  const [lang] = useResearchLanguage();
  const { data, failed, loaded, at } = useQuotes([ticker], false, true, false, seed ? { quotes: { [ticker]: seed.quote }, at: seed.at } : null);
  const received = asOf && at ? new Date(at).toISOString() : null;
  const shownAsOf = received ? <time dateTime={received}>{asOfLabel(displayClock(received, lang), lang)}</time> : asOf;
  const factsState = useFacts(ticker);
  const [waitOver, setWaitOver] = useState("");
  useEffect(() => { const timer = setTimeout(() => setWaitOver(ticker), CARD_FACTS_WAIT_MS); return () => clearTimeout(timer); }, [ticker]);
  const factsPending = variant === "dial" && !factsState.loaded && waitOver !== ticker;
  return <QuoteCardView ticker={ticker} variant={variant} from={from} name={name} star={star} quote={data?.[ticker]} facts={factsState.data} factsPending={factsPending} loaded={loaded} failed={failed} asOf={shownAsOf} />;
}

/** The card itself, from a quote already in hand. The PRO feature tour's 監視22銘柄 sample passes saved made-up figures and `link={false}`
 * (a sample never leaves for the detail page); the live card above passes what it fetched. */
export function QuoteCardView({ ticker, variant, from, name, star = false, quote, facts, factsPending = false, loaded = true, failed = false, link = true, live = false, at, asOf, initialNow = null }: {
  ticker: string; variant: "gauge" | "dial"; from: DetailOrigin; name?: string; star?: boolean;
  /** The figures are still on their way (the stock search's dial card): their places hold placeholders, not 「—」. */ factsPending?: boolean;
  quote: CardQuote | undefined; facts: MarketFacts | null | undefined; loaded?: boolean; failed?: boolean; link?: boolean; live?: boolean;
  /** A sample's made-up moment: the card's state line is read at it, never at the real clock. */
  at?: number;
  asOf?: ReactNode;
  /** The server's time of this request (a company page), so the state line is final in the first paint. */
  initialNow?: number | null;
}) {
  const [lang] = useResearchLanguage();
  const ja = lang === "ja";
  const [sharedHidden, setSharedHidden] = useNumbersHidden();
  // In a sample the eye only hides this card: the visitor's real setting for the 22 stocks is left alone.
  const [sampleHidden, setSampleHidden] = useState(false);
  const [hidden, setHidden] = link ? [sharedHidden, setSharedHidden] : [sampleHidden, setSampleHidden];
  const minute = useMinute();
  // Watched-22 cards carry their own short English names; search results arrive with the SEC's upper-case registrant name, so the provider's name comes first there.
  const title = shortName(variant === "dial" ? (quote?.name ?? name ?? ticker) : (name ?? quote?.name ?? ticker), ticker);
  const frame = variant === "gauge" ? styles.gaugeCard : styles.dialCard;
  // An ETF (owner, Nov 30): no EPS and no 次回決算 row, which a fund never has (lib/research/etf.ts).
  const etf = isEtf(ticker, quote?.name, name);
  // 「提供：Twelve Data」 left and 「23:07 時点」 right on one row, one baseline, with no gap of its own below (owner, Dec 8).
  const credit = asOf ? <div className={styles.creditRow}><p className={styles.credit}>{ja ? "提供：Twelve Data" : "Data: Twelve Data"}</p><p className={styles.creditTime}>{asOf}</p></div>
    : <p className={styles.credit}>{ja ? "提供：Twelve Data" : "Data: Twelve Data"}</p>;
  // The stock search (owner, Dec 8: too many screen changes): while the first price is on its way the dial card already has its final shape —
  // the price, the move, the 52-week dial and the four figures in their places — so the answer fills it in instead of growing it.
  const phase = minute === null ? null : marketPhase(new Date(minute));
  const waiting = phase === "pre" || phase === "post" ? phase : null;
  if (!quote && !loaded && variant === "dial") return <><section className={`${styles.card} ${frame}`} aria-busy="true" aria-label={`${title} ${ticker}`}>
    <div className={styles.head}><Tile ticker={ticker} size="dial" /><div className={styles.who}><h3 className={styles.name}>{title}</h3><span className={styles.state} role="status">{ja ? "株価を読み込み中…" : "Loading the price…"}</span></div>{star && <StarButton ticker={ticker} name={title} />}</div>
    <div className={styles.priceRow}>
      <div className={styles.dialLeft}>
        <span className={styles.priceLine}><span className={`${styles.price} ${styles.skeleton}`} aria-hidden="true">000.00</span><span className={styles.usd}>USD</span></span>
        <span className={`${styles.both} ${styles.skeleton}`} aria-hidden="true">+0.00 (+0.00%)</span>
      </div>
      <Dial position={null} low={null} high={null} label={ja ? "52週の位置" : "52-week position"} />
    </div>
    {/* Pre-market or after hours: the extended line's place is kept too, so its arrival does not push the figures down. */}
    {waiting && <div className={styles.ext} aria-hidden="true">
      <span className={styles.extLeft}><span className={styles.extLabel}>{waiting === "pre" ? (ja ? "プレ" : "Pre") : (ja ? "アフター" : "After")}</span><span className={`${styles.extTime} ${styles.skeleton}`}>00:00:00</span></span>
      <span className={`${styles.extRight} ${styles.skeleton}`}><b>000.00</b><span>+0.00 (+0.00%)</span></span>
    </div>}
    <dl className={styles.facts}>
      {!etf && <div><dt>EPS</dt><dd>—</dd></div>}
      <div><dt>{ja ? "時価総額" : "Mkt cap"}</dt><dd>—</dd></div>
      <div><dt>{ja ? "配当利回り" : "Div. yield"}</dt><dd>—</dd></div>
      {!etf && <div><dt>{ja ? "次回決算" : "Next earnings"}</dt><dd>—</dd></div>}
    </dl>
  </section>{credit}</>;
  if (!quote) return <><section className={`${styles.card} ${frame}`} aria-busy={!loaded}>
    <div className={styles.head}><Tile ticker={ticker} size={variant === "dial" ? "dial" : "gauge"} /><div className={styles.who}><h3 className={styles.name}>{title}</h3></div></div>
    <p className={styles.note} role="status">{!loaded ? (ja ? "株価を読み込み中…" : "Loading the price…") : failed ? (ja ? "株価を取得できませんでした。しばらくしてからもう一度お試しください。" : "Could not load the price. Please try again shortly.")
      // The answer came back without this stock's quote: said so, rather than an empty card (HQ, Nov 29: BRK-B).
      : (ja ? "この銘柄の株価は表示できません。" : "No price is available for this stock.")}</p></section>
    {credit}</>;
  const hide = variant === "gauge" && hidden;
  const tone = toneOf(quote.percentChange);
  const open = link && <Link className={styles.open} href={detailHref(ticker, from)} aria-label={ja ? `${title}（${ticker}）の詳細を開く` : `Open ${title} (${ticker}) details`} />;
  const eye = star ? <StarButton ticker={ticker} name={title} /> : variant === "gauge" && <Eye hidden={hidden} onToggle={() => setHidden(!hidden)} label={hidden ? (ja ? "数字を表示する" : "Show numbers") : (ja ? "数字を隠す" : "Hide numbers")} />;
  if (hide) return <><section className={`${styles.card} ${styles.hiddenCard}`} aria-label={`${title} ${ticker}`}>{open}
    <div className={styles.head}><Tile ticker={ticker} /><div className={styles.who}><h3 className={styles.name}>{title}</h3></div>{eye}</div>
    <span className={styles.stars} aria-label={ja ? "数字は非表示です" : "Numbers hidden"}>＊＊＊＊＊</span></section>
    {credit}</>;
  const header = <div className={styles.head}>
    <Tile ticker={ticker} size={variant === "dial" ? "dial" : "gauge"} />
    <div className={styles.who}><h3 className={styles.name}>{title}</h3><span className={styles.state}><Status quote={quote} ja={ja} at={at} initialNow={initialNow} /></span></div>{eye}
  </div>;
  const priceText = plain(quote.price);
  const moves = <><span className={`${styles.chip} ${styles[tone]}`}>{quote.percentChange === null ? "—" : signedPercent(quote.percentChange)}</span>
    <span className={`${styles.amount} ${styles[tone]}`}>{quote.change === null ? "" : signedMoney(quote.change, quote.currency)}</span></>;
  return <><section className={`${styles.card} ${frame}`} aria-label={`${title} ${ticker}`}>{open}{header}
    {variant === "gauge" ? <>
      <div className={styles.priceRow}>
        <span className={styles.priceLine}>{live ? <FlashValue scope={ticker} value={quote.price} className={styles.price} quick>{priceText}</FlashValue> : <span className={styles.price}>{priceText}</span>}<span className={styles.usd}>{quote.currency}</span></span>
        {live ? <FlashValue scope={ticker} value={quote.change} className={styles.moves} quick>{moves}</FlashValue> : <span className={styles.moves}>{moves}</span>}
      </div>
      <Extended quote={quote} ja={ja} />
      <div className={styles.lower}>
        <div className={styles.gauges}>
          <Gauge ja={ja} label={ja ? "1日の値幅" : "Day's range"} low={quote.low ?? null} high={quote.high ?? null} price={quote.price} />
          <Gauge ja={ja} label={ja ? "52週の値幅" : "52-week"} low={quote.week52Low ?? null} high={quote.week52High ?? null} price={quote.price} />
        </div>
        <div className={styles.statRows}>
          {!etf && <div className={styles.statRow}><span>EPS</span><span>{eps(facts?.eps)}</span></div>}
          <div className={styles.statRow}><span>{ja ? "時価総額" : "Mkt cap"}</span><span>{facts?.marketCap ? compact(facts.marketCap) : "—"}</span></div>
          <div className={styles.statRow}><span>{ja ? "配当利回り" : "Div. yield"}</span><span>{facts?.dividendYield == null ? "—" : `${facts.dividendYield.toFixed(2)}%`}</span></div>
          {!etf && <div className={styles.statRow}><span>{ja ? "次回決算" : "Next earnings"}</span><span>{nextEarningsText(facts, ja ? "ja" : "en")}</span></div>}
        </div>
      </div>
    </> : <>
      <div className={styles.priceRow}>
        <div className={styles.dialLeft}>
          <span className={styles.priceLine}><span className={`${styles.price} ${priceText.length >= 7 ? styles.priceSmall : ""}`}>{priceText}</span><span className={styles.usd}>{quote.currency}</span></span>
          <span className={`${styles.both} ${styles[tone]}`}>{quote.change === null || quote.percentChange === null ? "—" : signedBoth(quote.change, quote.percentChange)}</span>
        </div>
        <Dial position={rangePosition(quote.price, quote.week52Low ?? null, quote.week52High ?? null)} low={quote.week52Low ?? null} high={quote.week52High ?? null} label={ja ? "52週の位置" : "52-week position"} />
      </div>
      <Extended quote={quote} ja={ja} />
      {factsPending ? <dl className={styles.facts} aria-busy="true">
        {!etf && <div><dt>EPS</dt><dd><span className={styles.skeleton} aria-hidden="true">0.00</span></dd></div>}
        <div><dt>{ja ? "時価総額" : "Mkt cap"}</dt><dd><span className={styles.skeleton} aria-hidden="true">000.0B</span></dd></div>
        <div><dt>{ja ? "配当利回り" : "Div. yield"}</dt><dd><span className={styles.skeleton} aria-hidden="true">0.00%</span></dd></div>
        {!etf && <div><dt>{ja ? "次回決算" : "Next earnings"}</dt><dd><span className={styles.skeleton} aria-hidden="true">00/00</span></dd></div>}
      </dl> : <dl className={styles.facts}>
        {!etf && <div><dt>EPS</dt><dd>{eps(facts?.eps)}</dd></div>}
        <div><dt>{ja ? "時価総額" : "Mkt cap"}</dt><dd>{facts?.marketCap ? compact(facts.marketCap) : "—"}</dd></div>
        <div><dt>{ja ? "配当利回り" : "Div. yield"}</dt><dd>{facts?.dividendYield == null ? "—" : `${facts.dividendYield.toFixed(2)}%`}</dd></div>
        {!etf && <div><dt>{ja ? "次回決算" : "Next earnings"}</dt><dd>{nextEarningsText(facts, ja ? "ja" : "en")}</dd></div>}
      </dl>}
    </>}
  </section>{credit}</>;
}

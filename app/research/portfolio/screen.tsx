"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import { aggregate, replaceSource, statusOf, valueHoldings, weights, yenGain, type Holding, type Quote, type Row } from "@/lib/portfolio/calc";
import { BROKER_CHOICES, MANUAL, OTHER, typedBroker } from "@/lib/portfolio/brokers";
import { parseStored, readHide, readRaw, readSavedDay, subscribeStore, writeHide, writeHoldings } from "@/lib/portfolio/store";
import { ISO_DAY, needsPurchaseDay, parseFxHistory, usesFxHistory, withPurchaseFx, type FxHistory } from "@/lib/portfolio/fx-history";
import { adjustForSplits, chooseReading, fresh as freshLot, knownSplits, today, type Ambiguous, type Reading as SplitReading, type Split } from "@/lib/portfolio/splits";
import { adjustedNote, checkBody, checkTitle, lotTitle, readingParts, splitSentences } from "@/lib/portfolio/split-copy";
import { planTiles } from "@/lib/portfolio/tiles";
import s from "./portfolio.module.css";
import { SAMPLE_HOLDING_NAMES_EN } from "@/lib/research/pro-experience-portfolio-names";

type ReviewRow = { id: number; ticker: string; name?: string; shares: string; avg: string;
  /** The rate at purchase (USD/JPY) the screen gave for this row (a 取得時為替, or its yen and dollar costs), editable as 取得時の為替. */ rate?: string;
  added?: boolean; /** The purchase day: only one the screen showed, one saved before, or one the member enters; never today by default. */ bought?: string;
  /** The cost per share in yen, on a row whose screen showed the cost in yen only: edited and saved in yen, with no dollar cost made from it
   * (today's rate would give a wrong-signed dollar gain); the row's gain is shown in yen only. */ yen?: string;
  /** The ticker does not fit the company name on the row: editable, and 要確認 until it is changed from `read`, the ticker as read. */ check?: boolean; read?: string };
type Review = { rows: ReviewRow[]; warnings: string[]; source: string; /** The screen had no share counts or costs at all: one message, not one per row. */ noNumbers?: boolean };
type Market = { quotes: Record<string, Quote>; usdJpy: number | null; asOf: string | null };
type Problem = "unreadable" | "limit" | "config" | "service" | "other";
type Stage = "preparing" | "reading";

export const COLORS = ["#e7c982", "#7fa8e0", "#b39af0", "#5de0b0", "#f0a67a", "#e07fa0", "#7fd1d9", "#c5d27a"];
const usd = (n: number, digits = 2) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const yen = (n: number) => Math.round(n).toLocaleString("ja-JP");
/** A share count as entered: up to four decimals, no padding zeros ("1.5", not "1.5000"). */
export const shareCount = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 4 });
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
const MASK = "＊＊＊＊＊";
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
const dateJa = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${y}年${m}月${d}日(${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`; };
const dateEn = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }); };
const pick2 = (ja: boolean) => (a: string, b: string) => ja ? a : b;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
let nextId = 1;
const SPLIT_CACHE_KEY = "tech-phase:portfolio:splits:v4";
type SplitCache = { splits: Record<string, Split[]>; through: Record<string, string> };
/** The provider's answers kept on this device for the ET day they were asked for (failed reads are never kept). */
function readSplitCache(day: string): SplitCache {
  try {
    const value = JSON.parse(localStorage.getItem(SPLIT_CACHE_KEY) ?? "null");
    return value?.day === day && value.splits && typeof value.splits === "object" && value.through && typeof value.through === "object" ? { splits: value.splits, through: value.through } : { splits: {}, through: {} };
  } catch { return { splits: {}, through: {} }; }
}
function writeSplitCache(day: string, answer: SplitCache) {
  try { const old = readSplitCache(day); localStorage.setItem(SPLIT_CACHE_KEY, JSON.stringify({ day, splits: { ...old.splits, ...answer.splits }, through: { ...old.through, ...answer.through } })); } catch { /* optional */ }
}

/** Shrink the screenshot in the browser before it is sent (a phone screenshot is several megabytes). A tall, narrow capture is cut into
 * overlapping slices instead of being shrunk until its numbers are too small to read (lib/portfolio/tiles.ts). */
async function shrink(file: File): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  const plan = planTiles(bitmap.width, bitmap.height);
  const scale = plan.width / bitmap.width;
  return plan.tiles.map(tile => {
    const canvas = document.createElement("canvas");
    canvas.width = plan.width; canvas.height = tile.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, tile.top / scale, bitmap.width, tile.height / scale, 0, 0, plan.width, tile.height);
    return canvas.toDataURL("image/jpeg", plan.tiles.length > 1 ? 0.85 : 0.88);
  });
}

const Icon = {
  image: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M5 17l4.5-4.5 3 3 2.5-2.5L19 17" /></svg>,
  plus: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>,
  eye: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></svg>,
  eyeOff: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 6C11 5.6 11.5 5.5 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.7M6.2 7.4C3.8 9.1 2.5 12 2.5 12S6 18.5 12 18.5c1.5 0 2.9-.4 4.100-1M9.900 9.900a3 3 0 0 0 4.200 4.200" /></svg>,
  lock: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.500" /><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500" /></svg>,
  warn: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.500L21 19.500H3z" /><path d="M12 10v4.500M12 17.200v.1" /></svg>,
  retry: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.400-5.700M20 4v4.500h-4.500" /></svg>,
  close: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>,
  check: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500" /></svg>,
  bank: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.500 9.500L12 4.500l8.500 5M5.500 10v7M9.500 10v7M14.500 10v7M18.500 10v7M3.500 19.500h17" /></svg>,
  back: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.500 5.500L8 12l6.500 6.500" /></svg>,
};

function Illustration() {
  return <div className={s.illust} aria-hidden="true">
    <div className={s.phone}><i style={{ width: "46%" }} /><i style={{ width: "62%" }} /><i className={s.bar} /><div><i /><b /></div><div><i /><b /></div><div><i /><b /></div><div><i /><b /></div></div>
    <span className={s.arrow}>→</span>
    <div className={s.table}>{["NVDA", "AVGO", "MU", "MSFT"].map((t, i) => <div key={t}><em style={{ color: COLORS[i] }}>{t}</em><b /></div>)}</div>
  </div>;
}

export default function PortfolioScreen() {
  const [lang, setLang] = useResearchLanguage();
  const raw = useSyncExternalStore(subscribeStore, readRaw, () => "");
  const hide = useSyncExternalStore(subscribeStore, () => (readHide() ? "1" : "0"), () => "0") === "1";
  const lots = useMemo(() => parseStored(raw), [raw]);
  const [market, setMarket] = useState<Market | null>(null);
  const [marketError, setMarketError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [review, setReview] = useState<Review | null>(null);
  const [reading, setReading] = useState<Stage | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const abort = useRef<AbortController | null>(null);
  // Stock splits (owner, Nov 11 APH; Nov 21 SNDK 8-for-1): a lot keeps the numbers of the day it was entered (checkedAt); splits after that
  // day are applied when the list is shown (shares × ratio, cost ÷ ratio). Saving writes the shown numbers on the basis they were brought to.
  // Only the provider's answers count as complete; a ticker it could not answer for keeps its date (the manual list may still apply).
  const day = today();
  const [answer, setAnswer] = useState<SplitCache>({ splits: {}, through: {} });
  useEffect(() => { const cached = readSplitCache(day); setAnswer(previous => ({ splits: { ...cached.splits, ...previous.splits }, through: { ...cached.through, ...previous.through } })); }, [day]);
  const heldTickers = useMemo(() => [...new Set(lots.map(lot => lot.ticker))].sort().join(","), [lots]);
  useEffect(() => {
    if (!heldTickers) return;
    // One answer a day per device (the provider charges 20 credits a call; the server also keeps each ticker a day).
    const cached = readSplitCache(day), missing = heldTickers.split(",").filter(t => !(t in cached.splits));
    if (!missing.length) return;
    const controller = new AbortController();
    fetch(`/api/research/portfolio/splits?tickers=${encodeURIComponent(missing.join(","))}`, { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("splits")))
      .then((data: Partial<SplitCache>) => {
        if (!data.splits || !data.through) return;
        const got = { splits: data.splits, through: data.through };
        setAnswer(previous => ({ splits: { ...previous.splits, ...got.splits }, through: { ...previous.through, ...got.through } })); writeSplitCache(day, got);
      })
      .catch(() => { /* the manual list is used meanwhile; the dates of these tickers stay where they are */ });
    return () => controller.abort();
  }, [heldTickers, day]);
  const allSplits = useMemo(() => ({ ...knownSplits(lots.map(lot => lot.ticker)), ...answer.splits }), [lots, answer]);
  const current = useMemo(() => adjustForSplits(lots, allSplits, readSavedDay(raw) ?? day, day, { through: answer.through, savedDay: readSavedDay(raw) }), [lots, allSplits, answer, raw, day]);
  // The yen gain for every lot (owner, Nov 29): a lot without a yen rate takes the USD/JPY close of its purchase day from the one shared series.
  const [fxHistory, setFxHistory] = useState<FxHistory | null>(null);
  const needHistory = usesFxHistory(current.holdings);
  useEffect(() => {
    if (!needHistory || fxHistory) return;
    const controller = new AbortController();
    fetch("/api/research/portfolio/fx-history", { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("fx-history")))
      .then(data => { const parsed = parseFxHistory(data); if (parsed) setFxHistory(parsed); })
      .catch(() => { /* the yen gain stays 「—」 until the series can be read */ });
    return () => controller.abort();
  }, [needHistory, fxHistory]);
  const holdings = useMemo(() => aggregate(withPurchaseFx(current.holdings, fxHistory)), [current, fxHistory]);
  const undated = needsPurchaseDay(current.holdings);
  const tickers = holdings.map(h => h.ticker).join(",");
  const recentSplits = current.applied.filter(item => Date.parse(day) - Date.parse(item.date) <= 45 * 86400_000);
  // A lot that cannot be read safely (the old screen may have applied a split the wrong way round, or it was read on a split's own days) is
  // shown as stored until the reader picks a reading; nothing is guessed from the price.
  const choose = (lot: Ambiguous, reading: SplitReading) => writeHoldings(chooseReading(lots, lot, reading));
  const stamp = (h: Holding): Holding => freshLot(h, day);

  useEffect(() => {
    if (!tickers) return;
    const controller = new AbortController();
    fetch(`/api/research/portfolio/quotes?tickers=${encodeURIComponent(tickers)}`, { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("quotes")))
      .then((data: Market) => { setMarket(data); setMarketError(false); })
      .catch(error => { if (error?.name !== "AbortError") setMarketError(true); });
    return () => controller.abort();
  }, [tickers, retry]);

  const { rows, totals } = useMemo(() => valueHoldings(holdings, market?.quotes ?? {}, market?.usdJpy ?? null), [holdings, market]);
  const shares = useMemo(() => weights(rows), [rows]);
  const colorOf = useCallback((ticker: string) => COLORS[Math.max(0, holdings.findIndex(h => h.ticker === ticker)) % COLORS.length], [holdings]);

  const read = useCallback(async (file: File | undefined) => {
    if (!file) return;
    const controller = new AbortController();
    abort.current = controller;
    setProblem(null); setReason(null); setReading("preparing");
    try {
      const images = await shrink(file);
      if (controller.signal.aborted) return;
      setReading("reading");
      const response = await fetch("/api/research/portfolio/parse", { method: "POST", credentials: "same-origin", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(images.length > 1 ? { images } : { image: images[0] }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // A failed call to the reading service is told apart from a picture that simply could not be read.
        setProblem(data.error === "limit" ? "limit" : data.error === "not-configured" ? "config" : response.status === 400 ? "unreadable" : "service");
        // Anything else (for example a server error with no reason) is a service failure, shown with its status so it can be told apart.
        setReason(typeof data.reason === "string" ? data.reason : `http-${response.status}${typeof data.error === "string" ? `:${data.error}` : ""}`);
        return;
      }
      const complete: ReviewRow[] = (data.holdings ?? []).map((h: Holding & { check?: boolean }) => ({ id: nextId++, ticker: h.ticker, name: h.name, shares: String(h.shares), avg: h.avgCostUsd === undefined ? "" : String(h.avgCostUsd),
        ...(h.avgCostUsd === undefined && typeof h.avgCostJpy === "number" ? { yen: String(h.avgCostJpy) } : {}), ...(h.avgCostFx ? { rate: String(Math.round(h.avgCostFx * 10000) / 10000) } : {}), ...(h.boughtOn ? { bought: h.boughtOn } : {}), ...(h.check === true ? { check: true, read: h.ticker } : {}) }));
      const partial: ReviewRow[] = (data.incomplete ?? []).map((r: { ticker: string; name?: string; shares: number | null; avgCostUsd: number | null; avgCostJpy?: number; boughtOn?: string; check?: boolean }) => ({ id: nextId++, ticker: r.ticker, name: r.name, shares: r.shares === null ? "" : String(r.shares), avg: r.avgCostUsd === null ? "" : String(r.avgCostUsd),
        ...(typeof r.avgCostJpy === "number" && r.avgCostJpy > 0 ? { yen: String(r.avgCostJpy) } : {}), ...(r.boughtOn ? { bought: r.boughtOn } : {}), ...(r.check === true ? { check: true, read: r.ticker } : {}) }));
      if (!complete.length && !partial.length) { setProblem("unreadable"); return; }
      // Keep the order of the screen (rows with a missing number stay where they were).
      const order: string[] = Array.isArray(data.order) ? data.order : [];
      const position = (row: ReviewRow) => { const at = order.indexOf(row.ticker); return at < 0 ? order.length : at; };
      const rowsInOrder = [...complete, ...partial].sort((a, b) => position(a) - position(b));
      setReview({ rows: rowsInOrder, warnings: [...(data.mismatch ? [data.mismatch as string] : []), ...(data.warnings ?? [])], source: typeof data.broker === "string" && data.broker ? data.broker : OTHER, noNumbers: data.noNumbers === true });
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") setProblem("unreadable");
    } finally { setReading(null); abort.current = null; }
  }, []);

  const pick = (event: React.ChangeEvent<HTMLInputElement>) => { void read(event.target.files?.[0]); event.target.value = ""; };
  const ja = lang === "ja";

  return <ResearchToolShell showHeading={false} lang={lang} setLang={setLang} title={ja ? "米国株の資産管理" : "US stock portfolio"} description="">
    <div className={s.page}>
      {manual ? <ManualForm ja={ja} day={day} onCancel={() => setManual(false)} onAdd={h => { writeHoldings([...current.holdings.filter(x => !(x.source === MANUAL && x.ticker === h.ticker)), stamp({ ...h, source: MANUAL })]); setManual(false); setProblem(null); }} />
        : review ? <ReviewScreen ja={ja} review={review} setReview={setReview} existing={current.holdings} day={day} />
        : reading ? <>
          <Head ja={ja} />
          <Reading ja={ja} stage={reading} onCancel={() => abort.current?.abort()} />
        </>
        : <>
          <Head ja={ja} sub={holdings.length > 0} />
          {current.ambiguous.length > 0 && <section role="alert" className={s.splitCheck} aria-labelledby="split-check-title">
            <h2 id="split-check-title">{checkTitle(current.ambiguous, ja)}</h2>
            <p>{splitSentences(current.ambiguous, ja).join(ja ? "" : " ")}{ja ? "" : " "}{checkBody(current.ambiguous, ja)}</p>
            {current.ambiguous.map(item => <div key={item.key} className={s.splitLot}>
              <h3>{lotTitle(item, ja)}</h3>
              {item.readings.map(r => <button type="button" key={`${r.kind}${r.splits}`} onClick={() => choose(item, r)}>{(([main, note]) => <><b>{main}</b><small>{note}</small></>)(readingParts(r, ja))}</button>)}
            </div>)}
          </section>}
          {recentSplits.length > 0 && holdings.length > 0 && <p role="status" className={s.splitNote}>{adjustedNote(recentSplits, ja)}</p>}
          {problem && <ErrorCard ja={ja} kind={problem} reason={reason} onManual={() => setManual(true)} pick={pick} onClose={() => setProblem(null)} />}
          {!problem && holdings.length === 0 && <Empty ja={ja} pick={pick} onManual={() => setManual(true)} />}
          {holdings.length > 0 && undated.length > 0 && <PurchaseDays ja={ja} lots={undated} day={day} onSave={days => writeHoldings(current.holdings.map(lot => {
            const given = days[`${lot.source ?? ""}|${lot.ticker}`];
            return lot.avgCostFx === undefined && !lot.boughtOn && given ? { ...lot, boughtOn: given } : lot;
          }))} />}
          {holdings.length > 0 && <List ja={ja} rows={rows} totals={totals} shares={shares} hide={hide} market={market} marketError={marketError} onRetry={() => { setMarketError(false); setRetry(value => value + 1); }}
            pick={pick} onManual={() => setManual(true)} colorOf={colorOf} onClear={() => { if (window.confirm(ja ? "この端末に保存した持ち株を、すべて消します。よろしいですか?" : "Delete all holdings saved on this device?")) writeHoldings([]); }} />}
        </>}
      <p className={s.back}><Link href="/research/account"><span className={s.backIcon}>{Icon.back}</span>{ja ? "マイアカウントに戻る" : "Back to My Account"}</Link></p>
    </div>
  </ResearchToolShell>;
}

function Head({ ja, sub = false }: { ja: boolean; sub?: boolean }) {
  return <header className={s.head}>
    <p className={s.kicker}>PORTFOLIO <span className={s.pro}>PRO</span></p>
    <h1>{ja ? "米国株の資産管理" : "US stock portfolio"}</h1>
    {sub && <p className={s.sub}>{ja ? "持ち株は、この端末の中にだけ保存されています。" : "Your holdings are saved only on this device."}</p>}
  </header>;
}

function Empty({ ja, pick, onManual }: { ja: boolean; pick: (event: React.ChangeEvent<HTMLInputElement>) => void; onManual: () => void }) {
  const t = pick2(ja);
  return <>
    <section className={s.drop}>
      <Illustration />
      <h2>{ja ? <>スクショを選ぶだけで、<br />持ち株を登録できます。</> : <>Just pick a screenshot<br />to add your holdings.</>}</h2>
      <p>{t("証券会社アプリの、米国株の保有銘柄の画面です。", "Use the US stock holdings screen in your broker's app.")}</p>
      <label className={s.cta}><input type="file" accept="image/*" onChange={pick} />{Icon.image}{t("スクショを読み込む", "Upload a screenshot")}</label>
      <button type="button" className={s.outline} onClick={onManual}>{Icon.plus}{t("手入力で追加", "Add manually")}</button>
    </section>
    <ol className={s.steps}>
      <li><i>1</i>{t("証券会社のアプリで、保有銘柄の画面を開く", "Open the holdings screen in your broker's app")}</li>
      <li><i>2</i>{t("スクリーンショットを撮って、ここで選ぶ", "Take a screenshot, then select it here")}</li>
      <li><i>3</i>{t("読み取った内容を確認して、登録する", "Review the details, then save.")}</li>
    </ol>
    <section className={s.lockNote}>{Icon.lock}<div><p>{ja ? <>持ち株は、この端末の中にだけ保存されます。<br />スクショは外部のAIで読み取るだけに使い、保存しません。</> : <>Your holdings are saved only on this device.<br />Screenshots are read by an external AI service only and are not stored.</>}</p></div></section>
  </>;
}

/** The reading animation (also played by the PRO feature tour's fixed sample, which calls no reading service). `sample` (Dec 1 review): the
 * tour's demo says it sends and reads nothing, instead of the real service's note on the external AI. */
export function Reading({ ja, stage, onCancel, sample = false }: { ja: boolean; stage: Stage; onCancel: () => void; sample?: boolean }) {
  return <>
    <section className={s.drop} role="status" aria-live="polite">
      <div className={s.scan} aria-hidden="true"><div className={s.phone}><i style={{ width: "46%" }} /><i style={{ width: "62%" }} /><i className={s.bar} /><div><i /><b /></div><div><i /><b /></div><div><i /><b /></div></div><span className={s.beam} /></div>
      <h2>{ja ? "読み取っています" : sample ? "Loading the sample portfolio…" : "Reading your screenshot"}</h2>
      <p>{ja ? "数秒かかります。このまま、お待ちください。" : "This takes a few seconds. Please wait."}</p>
      <ul className={s.progress}>
        <li data-state="done"><i />{ja ? "画像を受け取りました" : "Image received"}</li>
        <li data-state={stage === "reading" ? "active" : "wait"}><i />{ja ? "銘柄と株数を読み取っています" : "Reading stocks and share counts"}</li>
        <li data-state="wait"><i />{ja ? <>終値と為替を取得します<small>(登録のあとに行います)</small></> : <>Fetching closing prices and exchange rate<small>(after you save)</small></>}</li>
      </ul>
      <button type="button" className={s.outline} onClick={onCancel}>{ja ? "やめる" : "Cancel"}</button>
    </section>
    {!sample && <section className={s.lockNote}>{Icon.lock}<div><p>{ja ? "読み取りには、外部のAIサービスを使います。画像は保存されません。" : "Reading uses an external AI service. Images are not stored."}</p></div></section>}
  </>;
}

function ErrorCard({ ja, kind, reason, onManual, pick, onClose }: { ja: boolean; kind: Problem; reason: string | null; onManual: () => void; pick: (event: React.ChangeEvent<HTMLInputElement>) => void; onClose: () => void }) {
  if (kind === "limit") return <section className={`${s.drop} ${s.err}`} role="alert">
    <span className={s.errIcon}>{Icon.image}</span>
    <h2>{ja ? <>今日の読み込みは<br />上限に達しました</> : <>You&apos;ve reached today&apos;s<br />upload limit</>}</h2>
    <p>{ja ? <>明日になると、また読み込めます。<br />手入力なら、いまでも追加できます。</> : <>You can upload again tomorrow.<br />You can still add holdings manually now.</>}</p>
    <button type="button" className={s.cta} onClick={onManual}>{ja ? "手入力で追加" : "Add manually"}</button>
    <button type="button" className={s.outline} onClick={onClose}>{ja ? "閉じる" : "Close"}</button>
  </section>;
  const title = ja
    ? kind === "config" ? <>画像の読み取りの設定が<br />まだ完了していません</> : kind === "service" ? <>読み取りのサービスに<br />接続できませんでした</> : <>スクショから持ち株を<br />読み取れませんでした</>
    : kind === "config" ? <>Image reading is<br />not set up yet</> : kind === "service" ? <>Could not connect to<br />the reading service</> : <>Could not read holdings<br />from the screenshot</>;
  const note = ja
    ? kind === "config" ? "手入力なら、いまでも追加できます。" : kind === "service" ? <>時間をおいて、もう一度お試しください。<br />手入力なら、いまでも追加できます。</> : <>保有銘柄の画面全体が写っているか、<br />文字がぼやけていないかを確認してください。</>
    : kind === "config" ? "You can still add holdings manually now." : kind === "service" ? <>Please try again later.<br />You can still add holdings manually now.</> : <>Check that the whole holdings screen is visible<br />and the text is not blurry.</>;
  return <section className={`${s.drop} ${s.err}`} role="alert">
    <span className={s.errIcon}>{Icon.warn}</span>
    <h2>{title}</h2>
    <p>{note}</p>
    {kind !== "config" && <label className={s.cta}><input type="file" accept="image/*" onChange={pick} />{kind === "service" ? (ja ? "もう一度選ぶ" : "Choose again") : (ja ? "別のスクショを選ぶ" : "Choose another screenshot")}</label>}
    <button type="button" className={kind === "config" ? s.cta : s.outline} onClick={onManual}>{ja ? "手入力で追加" : "Add manually"}</button>
    {kind === "service" && reason && <small className={s.code}>{ja ? "エラー" : "Error"}: {reason}</small>}
  </section>;
}

/** `sample` (the PRO feature tour's fixed holdings): no upload, manual entry or delete; hiding amounts stays on the page (onToggleHide)
 * instead of changing this device's saved setting; costs and prices show every decimal the broker screen showed (up to four). */
export function List({ ja, rows, totals, shares, hide, market, marketError, onRetry, pick, onManual, colorOf, onClear, sample = false, onToggleHide }: {
  ja: boolean; rows: Row[]; totals: ReturnType<typeof valueHoldings>["totals"]; shares: ReturnType<typeof weights>; hide: boolean; market: Market | null; marketError: boolean;
  onRetry: () => void; pick: (event: React.ChangeEvent<HTMLInputElement>) => void; onManual: () => void; colorOf: (ticker: string) => string; onClear: () => void;
  sample?: boolean; onToggleHide?: () => void;
}) {
  const price = (n: number) => sample ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : usd(n);
  const unknown = marketError;
  const loading = !market && !marketError;
  const gainClass = (n: number | null) => n === null ? "" : n >= 0 ? s.up : s.down;
  const t = pick2(ja);
  const na = t("確認できません", "Unavailable");
  return <>
    {unknown && <div className={s.warnBar} role="alert">{Icon.warn}<div><b>{t("終値を取得できませんでした", "Could not get closing prices")}</b><p>{t("株数と平均取得は保存されています。評価額と損益は、取得できてから表示します。", "Shares and average cost are saved. Value and gain/loss will show once prices load.")}</p>
      <button type="button" className={s.retry} onClick={onRetry}>{Icon.retry}{t("もう一度取得する", "Try again")}</button></div></div>}
    <section className={s.total} aria-label={t("合計", "Total")}>
      <div className={s.totalTop}><span>{t("評価額の合計", "Total value")}</span>
        <button type="button" className={s.hideBtn} onClick={() => onToggleHide ? onToggleHide() : writeHide(!hide)} aria-pressed={hide}>{hide ? Icon.eyeOff : Icon.eye}{hide ? t("金額を表示する", "Show totals") : t("金額を伏せる", "Hide totals")}</button></div>
      {hide ? <b className={`${s.big} ${s.mask}`}>{MASK}</b>
        : unknown ? <b className={`${s.big} ${s.dim}`}>{na}</b>
        : loading ? <b className={`${s.big} ${s.dim}`}>{t("取得しています…", "Loading…")}</b>
        : totals.valueUsd !== null ? <><b className={s.big}>${usd(totals.valueUsd)}</b>{totals.valueJpy !== null && <span className={s.yen}>¥{yen(totals.valueJpy)}</span>}</>
        : <b className={`${s.big} ${s.dim}`}>{na}</b>}
      {!hide && unknown && <span className={s.yen}>{t("円換算も確認できません", "Yen value also unavailable")}</span>}
      <div className={s.pl}>
        <div><small>{t("損益(ドル)", "Gain/loss (USD)")}</small>
          {totals.gainUsd !== null && !unknown
            ? <p className={gainClass(totals.gainUsd)}><b>{hide ? MASK : `${sign(totals.gainUsd)}$${usd(Math.abs(totals.gainUsd))}`}</b>{totals.gainPct !== null && <span>{sign(totals.gainPct)}{Math.abs(totals.gainPct).toFixed(1)}%</span>}</p>
            : <p className={s.dim}><b>{na}</b></p>}
        </div>
        <div><small>{t("損益(円)", "Gain/loss (JPY)")}</small>
          {/* Masked like the dollar profit: 「金額を伏せる」 left the yen profit readable (Nov 29). */}
          {totals.gainJpy !== null && !unknown ? <p className={gainClass(totals.gainJpy)}><b>{hide ? MASK : `${sign(totals.gainJpy)}¥${yen(Math.abs(totals.gainJpy))}`}</b></p> : <p className={s.dim}><b>—</b></p>}
          <small className={s.hint}>{t("為替が分かる銘柄のみ", "Only holdings with a known FX rate")}</small></div>
      </div>
      {market?.asOf && !unknown && <p className={s.basis}>{ja
        ? <>{market.usdJpy ? `1ドル＝${usd(market.usdJpy)}円で換算 ・ ` : ""}{dateJa(market.asOf).replace(/^\d+年/, "")}の終値</>
        : <>{market.usdJpy ? `Converted at $1 = ¥${usd(market.usdJpy)} · ` : ""}Closing prices on {dateEn(market.asOf)}</>}</p>}
    </section>
    {!sample && <div className={s.actions}>
      <label className={s.cta}><input type="file" accept="image/*" onChange={pick} />{Icon.image}{t("スクショを追加", "Add screenshot")}</label>
      <button type="button" className={s.outline} onClick={onManual}>{Icon.plus}{t("手入力", "Add manually")}</button>
    </div>}

    {shares.length > 0 && <section className={s.weights} aria-label={t("銘柄の割合", "Allocation")}>
      <h3>{t("銘柄の割合", "Allocation")}</h3>
      <div className={s.stack} role="img" aria-label={t("銘柄の割合の帯", "Allocation bar")}>{shares.map(w => <i key={w.ticker} style={{ width: `${w.percent}%`, background: colorOf(w.ticker) }} />)}</div>
      <ul>{shares.map(w => <li key={w.ticker}><i style={{ background: colorOf(w.ticker) }} /><b>{w.ticker}</b><span>{w.percent.toFixed(1)}%</span></li>)}</ul>
    </section>}

    <h3 className={s.count}>{ja ? <>持ち株 {rows.length}銘柄</> : <>{rows.length} {rows.length === 1 ? "holding" : "holdings"}</>}</h3>
    <div className={s.list}>{rows.map(row => {
      const w = shares.find(x => x.ticker === row.ticker);
      const known = row.valueUsd !== null && !unknown;
      return <article key={row.ticker} className={s.card} style={{ ["--c" as string]: colorOf(row.ticker) }}>
        <header><b>{row.ticker}</b><span>{(sample && !ja ? SAMPLE_HOLDING_NAMES_EN[row.ticker] : undefined) ?? row.name ?? ""}</span><em>{w ? `${w.percent.toFixed(1)}%` : ""}</em></header>
        {row.breakdown && <p className={s.breakdown}><small>{t("内訳", "Breakdown")}</small>{row.breakdown.map(part => <span key={part.source}>{part.source} {shareCount(part.shares)}{t("株", " sh")}</span>)}</p>}
        <dl className={s.grid3}>
          <div><dt>{t("株数", "Shares")}</dt><dd>{shareCount(row.shares)}{t("株", "")}</dd></div>
          <div><dt>{t("平均取得", "Avg. cost")}</dt><dd>{row.avgCostUsd !== undefined ? `$${price(row.avgCostUsd)}` : row.avgCostJpy !== undefined ? (ja ? `${yen(row.avgCostJpy)}円` : `¥${yen(row.avgCostJpy)}`) : "—"}</dd></div>
          <div><dt>{t("終値", "Close")}</dt><dd>{known && row.price !== null ? `$${price(row.price)}` : "—"}</dd></div>
        </dl>
        <div className={s.cardFoot}>
          <div><small>{t("評価額", "Value")}</small><b>{known ? `$${usd(row.valueUsd!)}` : na}</b></div>
          {/* A yen-cost holding (no dollar cost) shows its gain in yen only, never a dollar gain (owner pack 12/9 B). */}
          <div className={s.right}><small>{t("損益", "Gain/loss")}</small>{row.costUsd === null
            ? known && row.gainJpy !== null ? <b className={gainClass(row.gainJpy)}>{yenGain(row.gainJpy, ja)}</b> : <b className={s.dim}>—</b>
            : known && row.gainUsd !== null
            ? <b className={gainClass(row.gainUsd)}>{sign(row.gainUsd)}{"\u2060"}${usd(Math.abs(row.gainUsd))}{row.gainPct !== null && <span>{sign(row.gainPct)}{Math.abs(row.gainPct).toFixed(1)}%</span>}</b>
            : <b className={s.dim}>—</b>}</div>
        </div>
      </article>;
    })}</div>
    {!sample && <p className={s.clear}><button type="button" onClick={onClear}>{t("この端末のデータを消す", "Delete data on this device")}</button></p>}
  </>;
}

function ReviewScreen({ ja, review, setReview, existing, day }: { ja: boolean; review: Review; setReview: (value: Review | null) => void; existing: Holding[]; day: string }) {
  const [attempted, setAttempted] = useState(false);
  const [picking, setPicking] = useState(false);
  // The check screen is a focused task with its own docked button: the bottom tab bar is hidden meanwhile.
  useEffect(() => { document.documentElement.dataset.hideNav = "1"; return () => { delete document.documentElement.dataset.hideNav; }; }, []);
  const num = (text: string) => { const value = Number(text.replace(/,/g, "").replace(/^\$/, "")); return text.trim() !== "" && Number.isFinite(value) ? value : null; };
  /** The row's cost per share: in yen on a yen-cost row, else in dollars. */
  const costOf = (row: ReviewRow) => num(row.yen ?? row.avg);
  const bad = (row: ReviewRow) => !TICKER.test(row.ticker.trim().toUpperCase()) || !((num(row.shares) ?? 0) > 0) || !((costOf(row) ?? 0) > 0);
  const edit = (id: number, patch: Partial<ReviewRow>) => setReview({ ...review, rows: review.rows.map(row => row.id === id ? { ...row, ...patch } : row) });
  const needs = review.rows.filter(bad);
  // The purchase day of a row without a yen rate: the day the screen showed or the member picked, else the day already saved for this broker
  // and ticker (reading the same screen again keeps it), else empty. Today is never filled in by itself (owner, Dec 9: every row showed today).
  const boughtOf = (row: ReviewRow) => {
    const picked = row.bought ?? existing.find(lot => (lot.source ?? OTHER) === review.source && lot.ticker === row.ticker.trim().toUpperCase())?.boughtOn;
    return picked && ISO_DAY.test(picked) && picked <= day ? picked : "";
  };
  // The rate at purchase: the one on the row (as the screen gave it, or as corrected).
  const fxOf = (row: ReviewRow) => {
    const given = row.rate === undefined ? null : num(row.rate);
    if (given !== null && given > 50 && given < 400) return given;
    return undefined;
  };
  // A yen-cost row is saved with its yen cost only: no dollar cost, rate or purchase day is needed for its yen gain.
  const asHolding = (row: ReviewRow): Holding => { const fx = fxOf(row), bought = boughtOf(row), head = { ticker: row.ticker.trim().toUpperCase(), ...(row.name ? { name: row.name } : {}), shares: num(row.shares) ?? 0 };
    return row.yen !== undefined ? { ...head, avgCostJpy: num(row.yen) ?? 0 } : { ...head, avgCostUsd: num(row.avg) ?? 0, ...(fx ? { avgCostFx: fx } : bought ? { boughtOn: bought } : {}) }; };
  const save = () => {
    setAttempted(true);
    if (needs.length || !review.rows.length) return;
    // A lot read today is on today's basis: a split before today is never applied to it.
    writeHoldings(replaceSource(existing, review.source, review.rows.map(row => freshLot(asHolding(row), day))));
    setReview(null);
  };
  // New / updated, judged against what is saved for the same broker. Unchanged rows carry no badge.
  const statuses = review.rows.map(row => statusOf(existing, review.source, asHolding(row)));
  const updates = statuses.filter(status => status === "update").length, fresh = statuses.filter(status => status === "new").length;
  // A screen with no share counts or costs (a composition chart, a yen valuation list) gets one message from the reader, not one per row.
  const missing = review.noNumbers ? [] : review.rows.flatMap(row => {
    if (row.added || !row.ticker) return [];
    if (!((num(row.shares) ?? 0) > 0)) return [ja ? `${row.ticker} の株数を読み取れませんでした。数字が見えるようにもう一度取り込むか、手入力してください。` : `Could not read the share count for ${row.ticker}. Upload again with the numbers visible, or enter it manually.`];
    if (!((costOf(row) ?? 0) > 0)) return [ja ? `${row.ticker} の平均取得価額を読み取れませんでした。数字が見えるようにもう一度取り込むか、手入力してください。` : `Could not read the average cost for ${row.ticker}. Upload again with the numbers visible, or enter it manually.`];
    return [];
  });
  // Rows with neither a rate nor a day: said once. Saving is still allowed; the yen gain of those rows waits for the day (asked again on the list).
  const noDay = !review.noNumbers && review.rows.some(row => row.ticker && row.yen === undefined && !fxOf(row) && !boughtOf(row));
  const warnings = [...review.warnings.filter(text => !/を読み取れませんでした。数字を入力してください。$/.test(text)), ...missing,
    ...(noDay ? [ja ? "取得日は画面に出ていないため、空欄にしています。円の損益は取得日の為替で計算するので、取得日を入力してください。空欄でも登録できます。" : "The purchase date is not on the screen, so it is left empty. Enter it to see the gain in yen (it uses that day's USD/JPY). You can save without it."] : [])];
  const t = pick2(ja);
  return <>
    <header className={s.head}><h1>{t("内容の確認", "Check holdings")}</h1></header>
    <section className={s.source} aria-label={t("取り込み元", "Source")}>
      <div className={s.sourceTop}>
        <span className={s.bank} aria-hidden="true">{Icon.bank}</span>
        <div><small>{t("取り込み元", "Source")}</small><b>{review.source}</b></div>
        <button type="button" className={s.change} onClick={() => setPicking(true)}>{t("変更", "Change")}</button>
      </div>
      <p className={s.sourceMeta}><span>{ja ? `${review.rows.length}銘柄を読み取り` : `${review.rows.length} ${review.rows.length === 1 ? "stock" : "stocks"} read`}</span>{updates > 0 && <em className={s.tagUpdate}>{ja ? <>更新 {updates}</> : <>Updated {updates}</>}</em>}{fresh > 0 && <em className={s.tagNew}>{ja ? <>新規 {fresh}</> : <>New {fresh}</>}</em>}</p>
    </section>
    {warnings.length > 0 && <div className={s.warnBand} role="alert">{Icon.warn}<div>{warnings.map((text, index) => <p key={index}>{text}</p>)}</div></div>}
    <div className={s.reviewList}>{review.rows.map((row, index) => {
      const flagged = (bad(row) && (attempted || row.shares === "" || (row.yen ?? row.avg) === "" || row.added)) || (!!row.check && row.ticker === row.read);
      const status = statuses[index];
      return <section key={row.id} className={`${s.rrow} ${flagged ? s.flag : ""}`}>
        <header>
          {row.added || row.check ? <input className={s.tickerInput} aria-label={t("ティッカー", "Ticker")} placeholder={t("ティッカー", "Ticker")} value={row.ticker} onChange={event => edit(row.id, { ticker: event.target.value.toUpperCase() })} autoCapitalize="characters" />
            : <b style={{ color: COLORS[index % COLORS.length] }}>{row.ticker}</b>}
          <span>{row.name ?? ""}</span>
          {status === "update" && <em className={s.tagUpdate}>{t("更新", "Updated")}</em>}{status === "new" && <em className={s.tagNew}>{t("新規", "New")}</em>}
          {flagged && !row.added && <em className={s.tagCheck}>{t("要確認", "Check")}</em>}
          <button type="button" aria-label={ja ? `${row.ticker || "この行"}を除く` : `Remove ${row.ticker || "this row"}`} onClick={() => setReview({ ...review, rows: review.rows.filter(x => x.id !== row.id) })}>{Icon.close}</button>
        </header>
        <div className={s.fields}>
          <label className={s.fieldBox}><span>{t("株数", "Shares")}</span><input inputMode="decimal" placeholder={t("入力してください", "Enter a number")} value={row.shares} onChange={event => edit(row.id, { shares: event.target.value })} /></label>
          {row.yen !== undefined
            ? <label className={s.fieldBox}><span>{t("平均取得価額(円)", "Average cost (JPY)")}</span><input inputMode="decimal" placeholder={t("入力してください", "Enter a number")} value={row.yen} onChange={event => edit(row.id, { yen: event.target.value })} /></label>
            : <label className={s.fieldBox}><span>{t("平均取得価額(USD)", "Average cost (USD)")}</span><input inputMode="decimal" placeholder={t("入力してください", "Enter a number")} value={row.avg === "" ? "" : `$${row.avg.replace(/^\$/, "")}`} onChange={event => edit(row.id, { avg: event.target.value.replace(/^\$/, "") })} /></label>}
          {row.yen !== undefined ? null : row.rate !== undefined
            ? <label className={`${s.fieldBox} ${s.fieldWide}`}><span>{t("取得時の為替(USD/JPY)", "FX rate at purchase (USD/JPY)")}</span><input inputMode="decimal" placeholder={t("入力してください", "Enter a number")} value={row.rate} onChange={event => edit(row.id, { rate: event.target.value })} /></label>
            : !fxOf(row) && <label className={`${s.fieldBox} ${s.fieldWide}`}><span>{t("取得日", "Purchase date")}</span><input type="date" max={day} value={boughtOf(row)} onChange={event => edit(row.id, { bought: event.target.value })} /></label>}
        </div>
      </section>;
    })}</div>
    <div className={s.reviewTools}>
      <button type="button" onClick={() => setReview({ ...review, rows: [...review.rows, { id: nextId++, ticker: "", shares: "", avg: "", added: true }] })}>{Icon.plus}{t("追加する", "Add row")}</button>
      <button type="button" onClick={() => setReview(null)}>{t("やめる", "Cancel")}</button>
    </div>
    <div className={s.dock}><button type="button" className={`${s.cta} ${s.wide}`} onClick={save}>{t("この内容で登録", "Save these holdings")}</button></div>
    {picking && <SourceSheet ja={ja} current={review.source} onPick={source => { setReview({ ...review, source }); setPicking(false); }} onClose={() => setPicking(false)} />}
  </>;
}

/** The sheet that changes where the screenshot came from. Choosing a row switches at once; only "その他" asks for a name. */
function SourceSheet({ ja, current, onPick, onClose }: { ja: boolean; current: string; onPick: (source: string) => void; onClose: () => void }) {
  const named: string[] = [...BROKER_CHOICES];
  const extra = current !== OTHER && !named.includes(current) ? [current] : [];
  const [other, setOther] = useState(false);
  const [name, setName] = useState("");
  const row = (source: string) => (
    <button key={source} type="button" className={`${s.srcRow} ${current === source && !other ? s.srcOn : ""}`} onClick={() => onPick(source)}>
      <span>{source}</span>{current === source && !other && Icon.check}
    </button>);
  const otherOn = other || current === OTHER;
  return <div className={s.sheetWrap} role="dialog" aria-modal="true" aria-label={ja ? "取り込み元" : "Source"}>
    <button type="button" className={s.sheetBackdrop} aria-label={ja ? "閉じる" : "Close"} onClick={onClose} />
    <div className={`${s.sheet} ${s.srcSheet}`}>
      <i className={s.grip} aria-hidden="true" />
      <h2>{ja ? "取り込み元" : "Source"}<small>{ja ? "選ぶとすぐに切り替わります" : "Switches as soon as you choose"}</small></h2>
      {[...named, ...extra].map(row)}
      <button type="button" className={`${s.srcRow} ${otherOn ? s.srcOn : ""}`} onClick={() => setOther(true)}>
        <span>{OTHER}</span>{otherOn && Icon.check}
      </button>
      {other && <>
        <input className={s.srcInput} autoFocus value={name} maxLength={20} placeholder={ja ? "証券会社の名前を入力" : "Enter your broker's name"} onChange={event => setName(event.target.value)} />
        <button type="button" className={`${s.cta} ${s.wide}`} onClick={() => onPick(typedBroker(name))}>{ja ? "決定" : "OK"}</button>
      </>}
    </div>
  </div>;
}

function ManualForm({ ja, day, onAdd, onCancel }: { ja: boolean; day: string; onAdd: (holding: Holding) => void; onCancel: () => void }) {
  const [ticker, setTicker] = useState(""), [qty, setQty] = useState(""), [cost, setCost] = useState(""), [fx, setFx] = useState("");
  const [bought, setBought] = useState(day);
  const [options, setOptions] = useState<{ ticker: string; name: string }[]>([]);
  const [picked, setPicked] = useState(false);
  const symbol = ticker.trim().toUpperCase();
  useEffect(() => {
    if (picked || symbol.length < 1) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/research/stocks?q=${encodeURIComponent(symbol)}&limit=5`, { signal: controller.signal })
        .then(response => response.ok ? response.json() : Promise.reject(new Error("search")))
        .then((data: { results?: { ticker: string; name: string }[] }) => setOptions((data.results ?? []).slice(0, 5)))
        .catch(() => setOptions([]));
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [symbol, picked]);
  const rate = fx.trim() === "" ? undefined : Number(fx);
  const dayOk = ISO_DAY.test(bought) && bought <= day;
  const valid = TICKER.test(symbol) && Number(qty) > 0 && Number(cost) > 0 && dayOk && (rate === undefined || (Number.isFinite(rate) && rate > 50 && rate < 400));
  const t = pick2(ja);
  return <>
    <header className={s.head}><p className={s.kicker}>ADD</p><h1>{t("手入力で追加", "Add manually")}</h1><p className={s.sub}>{t("ティッカー、株数、平均取得価額を入力します。", "Enter the ticker, shares and average cost.")}</p></header>
    <form className={s.form} onSubmit={event => { event.preventDefault(); if (valid) onAdd({ ticker: symbol, shares: Number(qty), avgCostUsd: Number(cost), boughtOn: bought, ...(rate ? { avgCostFx: rate } : {}) }); }}>
      <label>{t("ティッカーまたは会社名", "Ticker or company name")}<input value={ticker} onChange={event => { setTicker(event.target.value); setPicked(false); if (!event.target.value.trim()) setOptions([]); }} autoCapitalize="characters" placeholder={t("例: NVDA、エヌビディア", "e.g. NVDA, Nvidia")} autoComplete="off" /></label>
      {!picked && options.length > 0 && <ul className={s.options}>{options.map(option => <li key={option.ticker}><button type="button" onClick={() => { setTicker(option.ticker); setPicked(true); setOptions([]); }}><b>{option.ticker}</b><span>{option.name}</span></button></li>)}</ul>}
      <label>{t("株数", "Shares")}<input inputMode="decimal" value={qty} onChange={event => setQty(event.target.value)} /></label>
      <label>{t("平均取得価額(USD)", "Average cost (USD)")}<input inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)} placeholder={t("例: 112.50", "e.g. 112.50")} /></label>
      <label>{t("取得日", "Purchase date")}<input type="date" max={day} value={bought} onChange={event => setBought(event.target.value)} /></label>
      {/* Optional, so folded away (owner, Dec 2): the form shows only stock / shares / average cost / purchase date. A rate typed here still
          replaces that day's USD/JPY close, as before. */}
      <details className={s.fxMore}><summary>{t("為替を指定する", "Set FX rate")}</summary>
        <label>{t("取得時の為替(USD/JPY)", "FX rate at purchase (USD/JPY)")}<input inputMode="decimal" value={fx} onChange={event => setFx(event.target.value)} placeholder={t("例: 150.20", "e.g. 150.20")} /></label></details>
      <button type="submit" className={`${s.cta} ${s.wide}`} disabled={!valid}>{t("追加する", "Add")}</button>
      <button type="button" className={s.ghost} onClick={onCancel}>{t("やめる", "Cancel")}</button>
    </form>
  </>;
}

/** Lots saved before the purchase day was asked (no yen rate, no day): one date each, defaulting to today, so the yen gain is never missing. */
function PurchaseDays({ ja, lots, day, onSave }: { ja: boolean; lots: Holding[]; day: string; onSave: (days: Record<string, string>) => void }) {
  const key = (lot: Holding) => `${lot.source ?? ""}|${lot.ticker}`;
  const [days, setDays] = useState<Record<string, string>>({});
  const t = pick2(ja);
  const value = (lot: Holding) => days[key(lot)] ?? day;
  const ok = lots.every(lot => ISO_DAY.test(value(lot)) && value(lot) <= day);
  return <section className={s.purchaseDays} aria-labelledby="purchase-days-title">
    <h2 id="purchase-days-title">{t("取得日を入力してください", "Enter the purchase dates")}</h2>
    <p>{t("円の損益は、取得日のドル円レートで計算します。", "Yen gains and losses use the USD/JPY rate on the purchase date.")}</p>
    {lots.map(lot => <label key={key(lot)}><span><b>{lot.ticker}</b>{lot.source ? <small>{lot.source}</small> : null}</span>
      <input type="date" max={day} value={value(lot)} onChange={event => setDays(current => ({ ...current, [key(lot)]: event.target.value }))} /></label>)}
    <button type="button" className={`${s.cta} ${s.wide}`} disabled={!ok} onClick={() => onSave(Object.fromEntries(lots.map(lot => [key(lot), value(lot)])))}>{t("保存する", "Save")}</button>
  </section>;
}

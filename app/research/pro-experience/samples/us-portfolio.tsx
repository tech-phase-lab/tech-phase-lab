"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { valueHoldings, weights } from "@/lib/portfolio/calc";
import { PORTFOLIO_IMAGE, READING_STEPS_MS, portfolioHoldings, portfolioMarket } from "@/lib/research/pro-experience-sample-data";
import { COLORS, List, Reading } from "../../portfolio/screen";
import portfolioStyles from "../../portfolio/portfolio.module.css";
import styles from "./samples.module.css";

type Phase = "idle" | "preparing" | "reading" | "done";
/** The three steps beside the image on a computer (owner pack pro-samples-pc2-1201). */
export const PORTFOLIO_STEPS = [
  { ja: "証券アプリの保有銘柄を撮る", en: "Screenshot your holdings" },
  { ja: "Tech Phaseで画像を選ぶ", en: "Pick the image in Tech Phase" },
  { ja: "読み取った内容を確かめて登録", en: "Check what we read and save" },
] as const;

/** The sample screenshot and 「この画像で試す」: the real reading animation for about two seconds, then the holdings in the real portfolio list.
 * Nothing is uploaded and no reading service is called; there is no field for your own image. */
export default function PortfolioSample({ lang }: { lang: "ja" | "en" }) {
  const ja = lang === "ja";
  const [phase, setPhase] = useState<Phase>("idle");
  const [hide, setHide] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const stop = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  useEffect(() => stop, []);
  const start = () => {
    stop();
    setPhase("preparing");
    timers.current = [setTimeout(() => setPhase("reading"), READING_STEPS_MS[0]), setTimeout(() => setPhase("done"), READING_STEPS_MS[0] + READING_STEPS_MS[1])];
  };
  const { rows, totals } = useMemo(() => valueHoldings(portfolioHoldings, portfolioMarket.quotes, portfolioMarket.usdJpy), []);
  const shares = useMemo(() => weights(rows), [rows]);
  const colorOf = (ticker: string) => COLORS[Math.max(0, portfolioHoldings.findIndex(h => h.ticker === ticker)) % COLORS.length];
  return <div className={`${portfolioStyles.page} ${styles.portfolio}`}>
    <div className={styles.shot}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={PORTFOLIO_IMAGE} alt={ja ? "証券アプリの保有銘柄の画面（サンプル）" : "Sample holdings screenshot (a Japanese broker app)"} width={1206} height={2403} />
      {/* Computers (owner pack pro-samples-pc2-1201, mockup 02): a heading, the line, three steps and the button, level with the image's
          top. Phones keep the one short line. */}
      <div className={styles.shotSide}>
        <h2 className={styles.shotTitle}>{ja ? "スクショを選ぶだけで登録" : "Add holdings from one screenshot"}</h2>
        <p className={styles.shotLead}>{ja ? "証券アプリの保有銘柄の画面を撮って選ぶと、銘柄と株数を読み取って一覧にします。左はサンプルの画面です。"
          : "Take a screenshot of your holdings in your broker's app and pick it. We read the tickers and share counts and list them for you. The image on the left is a sample."}</p>
        <ol className={styles.shotSteps}>{PORTFOLIO_STEPS.map((step, index) => <li key={step.en}><span aria-hidden="true">{index + 1}</span>{ja ? step.ja : step.en}</li>)}</ol>
        <p className={styles.shotPhone}>{ja ? "証券アプリの保有銘柄の画面です（サンプル）" : "Sample holdings screenshot (a Japanese broker app)"}</p>
        <button type="button" className={styles.tryButton} onClick={start} disabled={phase === "preparing" || phase === "reading"}>{ja ? "この画像で試す" : "Try this image"}</button>
      </div>
    </div>
    {(phase === "preparing" || phase === "reading") && <div className={styles.portfolioStage}><Reading ja={ja} stage={phase} sample onCancel={() => { stop(); setPhase("idle"); }} /></div>}
    {phase === "done" && <div className={styles.portfolioStage}>
      <List ja={ja} rows={rows} totals={totals} shares={shares} hide={hide} market={portfolioMarket} marketError={false} onRetry={() => {}} pick={() => {}} onManual={() => {}}
        colorOf={colorOf} onClear={() => {}} sample onToggleHide={() => setHide(value => !value)} />
    </div>}
  </div>;
}

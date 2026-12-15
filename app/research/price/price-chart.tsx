"use client";
import { useEffect, useRef, useState } from "react";
import { movingAverages, plain, compact, easternToIso, type Bar } from "@/lib/research/market-quote";
import { MIN_BODY, axisFormatter, bandSlots, initialWindow, liveBand, preBand, sessionTicks, spacedTicks, volumeBars } from "@/lib/research/market-board-periods";
import { displayParts } from "@/lib/research/display-time";
import styles from "./chart.module.css";

const W = 390, PR = 50;
const UP = "#4fe3a6", DOWN = "#ff7b7b", GOLD = "#f3d98b", MUTED = "#8c98ab";
export const MA_STYLE = [{ period: 5, color: "#f3d98b", ja: "短期", en: "Short" }, { period: 25, color: "#8fb0ff", ja: "中期", en: "Mid" }, { period: 75, color: "#c3a6ff", ja: "長期", en: "Long" }] as const;
/** A bar's New York time ("2026-11-12 15:55:00") as Japan time in the same shape; unchanged when it is not a datetime. */
function jstText(at: string): string {
  const iso = easternToIso(at);
  if (!iso) return at;
  const p = Object.fromEntries(displayParts(iso, "ja", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, "en-CA").map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:00`;
}

/** The chart of the design's F and G sheets: candles (or an area line), volume bars, moving averages, thin grid, a gold crosshair with price
 * and date tags on the axes. `detail` is 390×350 with volume; `market` is 390×260 without. Everything is drawn in a 390-wide frame that scales. */
export default function PriceChart(props: ChartProps) {
  const { bars, before = [] } = props;
  const [saved, setSaved] = useState<{ of: Bar[]; start: number; len: number } | null>(null);
  const win = saved && saved.of === bars ? saved : null; // a new series (other symbol or range) starts unzoomed
  const setWin = (next: { start: number; len: number } | null) => setSaved(next && { of: bars, ...next });
  // Owner, Dec 10 (「細かすぎる、もう少しズームしていい」): an intraday chart opens on its latest bars (initialWindow), the newest bar and the price tag at
  // the right edge; pinching out or 「全体」 shows every bar.
  const total = bars.length, first = initialWindow(total, props.interval);
  const len = Math.min(win?.len ?? first.len, total), start = Math.max(0, Math.min(win?.start ?? first.start, total - len));
  const zoomed = len < total;
  const zoom = (ratio: number, center: number, shift = 0) => {
    // Pinch: `ratio` > 1 spreads the fingers (fewer bars). `center` is the 0–1 place under the fingers; it stays under them. `shift` pans by that fraction of the view.
    const next = Math.max(Math.min(12, total), Math.min(total, Math.round(len / ratio)));
    if (next >= total) { setWin({ start: 0, len: total }); return; }
    const anchor = start + center * len, from = Math.round(anchor - center * next - shift * len);
    setWin({ start: Math.max(0, Math.min(from, total - next)), len: next });
  };
  // The band of the extended hours under way (board): found on the whole series, drawn on the part in view; its empty stretch at the right end (no bar of
  // that part yet) only while the view reaches the last bar.
  const band = props.live ? liveBand(bars, props.live.phase, props.ja) : null;
  const view = band && band.from < start + len ? { from: Math.max(0, band.from - start), label: band.label, reserve: band.from === total && start + len === total } : null;
  // The stock pages (owner, Dec 14): the band's bars stand at their own times and the band runs to now (bandSlots); `place` is each drawn bar's slot.
  const timed = band && view && props.live?.at != null && props.live.barMinutes ? bandSlots(bars, band.from, props.live.phase, props.live.at, props.live.barMinutes) : null;
  let clock: { place: number[]; slots: number } | null = null;
  if (timed && view) {
    const shift = band!.from >= start ? 0 : timed.rel[start - band!.from];
    const place = Array.from({ length: len }, (_, k) => k < view.from ? k : view.from + timed.rel[k + start - band!.from] - shift);
    const last = place.length ? place[place.length - 1] : -1, toNow = start + len === total ? view.from + timed.now - shift : -1;
    clock = { place, slots: Math.max(last, toNow) + 1 };
  }
  // Today's pre-market once the session has opened: its own band and word, like the after-hours band (prod check, Dec 15), on the part in view.
  const pre = props.live ? preBand(bars, props.live.phase, props.ja) : null;
  const preView = pre && pre.to > start && pre.from < start + len ? { from: Math.max(0, pre.from - start), to: Math.min(len, pre.to - start), label: pre.label } : null;
  return <ChartBody {...props} band={view} preBand={preView} clock={clock} bars={bars.slice(start, start + len)} before={[...before, ...bars.slice(0, start)]} zoomed={zoomed} onZoom={zoom} onReset={() => setWin({ start: 0, len: total })} />;
}
type ChartProps = {
  bars: Bar[]; before?: Bar[]; mode: "candles" | "line"; interval: "intraday" | "daily" | "weekly"; variant?: "detail" | "market" | "board"; ja: boolean;
  /** Moving averages to draw (default 5 / 25 / 75); the market board uses 25 / 75. */ maPeriods?: readonly number[];
  /** The crosshair and its tags (gold on the stock pages, mint on the market board). */ accent?: string; lineColor?: string;
  /** Axis times in Japan time (the bars come in New York time). Japanese site only: the English site keeps New York time (owner, Nov 17). */
  jst?: boolean;
  /** The price tag on the right axis (the market board: the same value as the big price above the chart), green / red / grey by the day's change.
   * Axis numbers it would cover are hidden. */
  tag?: { price: number; text?: string; tone: "up" | "down" | "flat" };
  /** The current market phase (market board and stock pages, intraday charts). Only while it is "pre" or "post" the extended-hours part on the right gets a
   * mint band and one word; there is no band per pre-market / after-hours run and no dotted line at their edges (owner, Nov 14 / Nov 15). Since Dec 15
   * (「プレの範囲おかしくない？」) today's pre-market also keeps its band and 「プレ」 during the session and after-hours (preBand). */
  live?: { phase: string; at?: number; barMinutes?: number | null };
  /** Axis times only where pre-market, the session and after-hours begin (the board's 15-minute chart). */
  sessionTicks?: boolean;
  /** A new period's series is on its way (owner, Nov 15): the chart on the screen stays as it is, with only a small spinner at its top right. */
  busy?: boolean;
  /** The volume shown while no bar is marked, when it is not the last bar's (the market board shows the session's volume). */
  defaultVolume?: number | null;
  /** Shown at the right end of the moving-average row (the stock pages' ローソク足 / ライン switch on a phone, owner Dec 14); the row stays in line mode. */
  legendEnd?: React.ReactNode;
  /** Called with the bar under the crosshair (or null), so a header can show its open / high / low / close / volume. */ onActive?: (bar: Bar | null) => void };
function ChartBody({ bars, before = [], mode, interval, variant = "detail", ja, maPeriods, accent = GOLD, lineColor, jst, tag, band, sessionTicks: bySession, legendEnd, busy, preBand: pre = null, defaultVolume, onActive, clock, zoomed, onZoom, onReset }: ChartProps & { band: { from: number; label: string; reserve: boolean } | null; preBand?: { from: number; to: number; label: string } | null; clock?: { place: number[]; slots: number } | null; zoomed: boolean; onZoom: (ratio: number, center: number, shift?: number) => void; onReset: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const touches = useRef(new Map<number, number>()), pinch = useRef<{ gap: number; mid: number } | null>(null);
  const board = variant === "board";
  const H = variant === "detail" ? 350 : board ? 300 : 260, PT = variant === "detail" ? 30 : 24, PB = variant === "detail" ? 250 : board ? 224 : 232, VB = board ? 276 : 324, VH = board ? 44 : 52, SEP = board ? 232 : 258;
  // A series with no volume figures (forex) has no volume bars and no volume label.
  const withVolume = variant !== "market" && bars.some(b => (b.volume ?? 0) > 0);
  const priceBottom = withVolume || variant !== "board" ? PB : 268;
  const [cross, setCross] = useState<number | null>(null);
  // A tap anywhere outside the chart puts the crosshair away.
  useEffect(() => {
    if (cross === null) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setCross(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [cross]);
  useEffect(() => { onActive?.(cross === null ? null : bars[cross] ?? null); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cross]);
  if (bars.length < 2) return <div className={`${styles.frame} ${variant === "detail" ? styles.detail : board ? styles.board : styles.market}`} role="status"><span className={styles.empty}>{ja ? "チャートのデータがありません" : "No chart data"}</span></div>;
  const n = bars.length, pw = W - PR, extPrice = tag ? [tag.price] : [];
  const lo0 = Math.min(...bars.map(b => mode === "candles" ? b.low : b.close), ...extPrice), hi0 = Math.max(...bars.map(b => mode === "candles" ? b.high : b.close), ...extPrice);
  const reserve = band?.reserve ? Math.ceil(n * 0.16) : 0, slots = clock ? Math.max(n, clock.slots) : n + reserve;
  const slot = (k: number) => clock ? clock.place[k] ?? k : k;
  const pad = (hi0 - lo0 || hi0 * 0.02) * (variant === "detail" ? 0.08 : 0.1), lo = lo0 - pad, hi = hi0 + pad, step = pw / slots, bw = Math.max(1.2, Math.min(14, step * 0.7));
  const X = (k: number) => step * (slot(k) + 0.5), Y = (v: number) => PT + (hi - v) / (hi - lo) * (priceBottom - PT);
  const rising = bars[n - 1].close >= bars[0].close;
  // The axis numbers carry as many decimals as the span needs (owner, Dec 6: 「161」 on every line of ドル円).
  const axis = axisFormatter(hi - lo);
  const grid = [0, 1, 2, 3].map(i => { const v = hi - (hi - lo) * (i + 0.5) / 4; return { y: Y(v), label: axis(v) }; });
  // With the band to the clock, the band's own tick stands where the band begins (its part's start), the others at their bars.
  const ticks = bySession ? spacedTicks(sessionTicks(bars, before[before.length - 1], ja ? "ja" : "en").map(tick => clock && band && tick.index === band.from ? tick : { ...tick, index: slot(tick.index) }), step) : null;
  const local = (at: string) => jst && interval === "intraday" ? jstText(at) : at;
  // Four places, not five, when the labels carry a date ("12/6 15:35"): the same test as `label` below, on the times as shown (owner, Dec 6: ユーロ円 5分
  // ran 「12/6 15:3512/6 18:45…」 together, because the New York dates were one day while the Japan-time labels spanned two).
  const twoDays = interval === "intraday" && local(bars[0].at).slice(0, 10) !== local(bars[n - 1].at).slice(0, 10);
  const dateIdx = ticks ? [] : (twoDays ? [0.12, 0.37, 0.62, 0.87] : [0.1, 0.3, 0.5, 0.7, 0.9]).map(f => Math.min(n - 1, Math.round(n * f)));
  const label = (raw: string) => { const at = local(raw); return interval === "intraday" ? (local(bars[0].at).slice(0, 10) === local(bars[n - 1].at).slice(0, 10) ? at.slice(11, 16) : `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))} ${at.slice(11, 16)}`)
    : interval === "weekly" ? `${at.slice(2, 4)}/${Number(at.slice(5, 7))}` : `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}`; };
  const volumes = withVolume ? volumeBars(bars, VH) : [];
  const styleOf = MA_STYLE.filter(m => !maPeriods || maPeriods.includes(m.period));
  const ma = mode === "candles" ? movingAverages(before, bars, styleOf.map(m => m.period)) : [];
  const maPath = (series: (number | null)[]) => series.map((v, k) => v === null ? "" : `${k && series[k - 1] !== null ? "L" : "M"}${X(k).toFixed(1)} ${Y(v).toFixed(1)}`).join(" ");
  const indexAt = (event: React.PointerEvent) => {
    const rect = box.current!.getBoundingClientRect(), s = Math.max(0, Math.floor((event.clientX - rect.left) / rect.width * W / step));
    if (!clock) return Math.min(n - 1, s);
    let best = 0; for (let k = 1; k < n; k++) if (Math.abs(slot(k) - s) <= Math.abs(slot(best) - s)) best = k;
    return best;
  };
  const at = (event: React.PointerEvent) => { if (touches.current.size < 2) setCross(indexAt(event)); };
  const down = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse") { at(event); return; }
    touches.current.set(event.pointerId, event.clientX);
    if (touches.current.size === 2) { const [a, b] = [...touches.current.values()]; const rect = box.current!.getBoundingClientRect(); pinch.current = { gap: Math.abs(a - b), mid: ((a + b) / 2 - rect.left) / rect.width }; setCross(null); return; }
    // A tap on the point already marked takes the crosshair away again.
    const index = indexAt(event);
    setCross(old => event.pointerType === "touch" && old === index ? null : index);
  };
  const move = (event: React.PointerEvent) => {
    if (touches.current.has(event.pointerId)) touches.current.set(event.pointerId, event.clientX);
    if (touches.current.size === 2 && pinch.current) {
      const [a, b] = [...touches.current.values()], gap = Math.abs(a - b), rect = box.current!.getBoundingClientRect(), mid = ((a + b) / 2 - rect.left) / rect.width;
      if (pinch.current.gap > 8 && gap > 8) onZoom(gap / pinch.current.gap, Math.max(0, Math.min(1, mid)), mid - pinch.current.mid);
      pinch.current = { gap, mid }; return;
    }
    at(event);
  };
  const up = (event: React.PointerEvent) => { touches.current.delete(event.pointerId); if (touches.current.size < 2) pinch.current = null; };
  const active = cross === null ? null : bars[cross];
  const line = bars.map((b, k) => `${k ? "L" : "M"}${X(k).toFixed(1)} ${Y(b.close).toFixed(1)}`).join(" ");
  const color = lineColor ?? (rising ? UP : DOWN), gradientId = `area-${variant}`;
  const lastMa = ma.map(series => { for (let k = series.length - 1; k >= 0; k--) if (series[k] !== null) return series[k]; return null; });
  const volumeValue = active ? active.volume : defaultVolume !== undefined ? defaultVolume : bars[n - 1].volume;
  const tagColor = !tag || tag.tone === "flat" ? "#8c98ab" : tag.tone === "up" ? UP : DOWN;
  const bandX = band ? step * band.from : 0;
  // The pre-market band: from its first bar's slot to the session's first bar (or the after-hours band / the right edge when nothing follows in view).
  const preX = pre ? step * slot(pre.from) : 0, preEnd = pre ? (pre.to < n ? step * slot(pre.to) : band ? bandX : pw) : 0;
  const maAt = (i: number) => (board && cross !== null ? ma[i]?.[cross] : lastMa[i]) ?? null;
  const boardVolume = board && mode === "candles" && withVolume;
  return <div>
    {(mode === "candles" || legendEnd) && <div className={styles.legend} data-end-only={mode === "candles" ? undefined : ""}>{mode === "candles" && (() => {
      const items = <>{boardVolume && <span style={{ color: "#c4ccd9" }}><span className={styles.legendName}>{ja ? "出来高" : "Vol"}</span> {volumeValue ? compact(volumeValue) : "—"}</span>}
        {styleOf.map((m, i) => <span key={m.period} style={{ color: board ? (m.period === 25 ? "#8fb0ff" : "#c3a6ff") : m.color }}><span className={styles.legendName}>{board ? `MA ${m.period}` : ja ? m.ja : m.en}</span> {maAt(i) === null ? "—" : plain(maAt(i)!)}</span>)}</>;
      // Prod check, Dec 15 (CRDO, JA at 390px): with ローソク足 / ライン at the row's end, the 短期 / 中期 / 長期 figures take the width that is left
      // (a little closer together), so the switch stays on their row; they wrap among themselves only when they cannot fit.
      return legendEnd ? <span className={styles.legendItems}>{items}</span> : items;
    })()}
      {legendEnd && <span className={styles.legendEnd}>{legendEnd}</span>}</div>}
    <div ref={box} className={`${styles.frame} ${variant === "detail" ? styles.detail : board ? styles.board : styles.market}`} onPointerMove={move} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerLeave={event => { if (event.pointerType === "mouse") setCross(null); }} style={{ touchAction: "pan-y" }}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
        <path d={[...dateIdx.map(k => X(k)), ...(ticks ?? []).map(tick => step * tick.index)].map(x => `M${x.toFixed(1)} 8 V${withVolume ? VB : priceBottom}`).join(" ")} stroke="rgba(217,180,106,.09)" strokeWidth="1" fill="none" />
        <path d={grid.map(g => `M0 ${g.y.toFixed(1)} H${pw}`).join(" ")} stroke="rgba(217,180,106,.13)" strokeWidth="1" strokeDasharray="3 4" fill="none" />
        {withVolume && <><line x1="0" y1={SEP} x2={pw} y2={SEP} stroke="rgba(217,180,106,.22)" strokeWidth="1" />
          {/* One row under the whole chart (owner, Nov 15): a faint baseline across the full width, pre-market / after-hours volume muted. */}
          <line x1="0" y1={VB - 0.5} x2={pw} y2={VB - 0.5} stroke="#8c98ab" strokeOpacity=".5" strokeWidth="1" data-testid="volume-baseline" />
          {bars.map((b, k) => { const { height: h, extended } = volumes[k], up = b.close >= b.open; return h > 0 && <rect key={b.at} x={X(k) - bw / 2} y={VB - h} width={bw} height={h} fill={extended ? MUTED : up ? UP : DOWN} fillOpacity={extended ? ".6" : ".55"} data-extended={extended ? "" : undefined} />; })}</>}
        {pre && preEnd > preX && <rect x={preX} y="0" width={preEnd - preX} height={withVolume ? VB : priceBottom} fill="#8fe3c0" fillOpacity="0.06" data-testid="pre-band" />}
        {band && <rect x={bandX} y="0" width={Math.max(0, pw - bandX)} height={withVolume ? VB : priceBottom} fill="#8fe3c0" fillOpacity="0.06" data-testid="live-band" />}
        {tag && <line x1={X(n - 1)} y1={Y(tag.price)} x2={pw} y2={Y(tag.price)} stroke={tagColor} strokeWidth="1" strokeDasharray="2 3" strokeOpacity=".8" />}
        {mode === "candles" ? <>
          {styleOf.map((m, i) => <path key={m.period} d={maPath(ma[i])} fill="none" stroke={board && m.period === 25 ? "#8fb0ff" : m.color} strokeWidth="1.4" strokeLinejoin="round" />)}
          {bars.map((b, k) => { const up = b.close >= b.open, c = up ? UP : DOWN, yt = Y(Math.max(b.open, b.close)), yb = Math.max(Y(Math.min(b.open, b.close)), yt + MIN_BODY);
            return <g key={b.at}><path d={`M${X(k).toFixed(1)} ${Y(b.high).toFixed(1)} V${Y(b.low).toFixed(1)}`} stroke={c} strokeWidth="1.2" fill="none" /><rect x={X(k) - bw / 2} y={yt} width={bw} height={yb - yt} fill={c} /></g>; })}
        </> : <><path d={`${line} L${X(n - 1).toFixed(1)} ${priceBottom} L${X(0).toFixed(1)} ${priceBottom} Z`} fill={`url(#${gradientId})`} /><path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></>}
        {active && cross !== null && <><line x1={X(cross)} y1="8" x2={X(cross)} y2={withVolume ? VB : priceBottom} stroke={accent} strokeWidth="1.2" strokeOpacity=".9" /><line x1="0" y1={Y(active.close)} x2={pw} y2={Y(active.close)} stroke={accent} strokeWidth="1.2" strokeOpacity=".9" /><circle cx={X(cross)} cy={Y(active.close)} r="3.5" fill={accent} /></>}
      </svg>
      {grid.filter(g => !tag || Math.abs(g.y - Y(tag.price)) >= 13).map(g => <span key={g.y} className={styles.axisLabel} style={{ top: `${g.y / H * 100}%` }}>{g.label}</span>)}
      {busy && <span className={styles.busy} role="status" aria-label={ja ? "チャートを読み込み中" : "Loading the chart"} data-testid="chart-busy" />}
      {zoomed && <button type="button" className={styles.reset} onPointerDown={event => event.stopPropagation()} onClick={onReset}>{ja ? "全体" : "Reset"}</button>}
      {pre && preEnd > preX && <span className={styles.liveLabel} data-testid="pre-label" style={{ left: `${(preX + 4) / W * 100}%`, top: `${14 / H * 100}%` }}>{pre.label}</span>}
      {band && <span className={styles.liveLabel} data-testid="live-label" style={{ left: `${(bandX + 4) / W * 100}%`, top: `${14 / H * 100}%` }}>{band.label}</span>}
      {tag && <span className={styles.priceTag} style={{ top: `${Y(tag.price) / H * 100}%`, background: tagColor }} data-testid="ext-tag">{tag.text ?? plain(tag.price)}</span>}
      {withVolume && !boardVolume && <span className={styles.volume} style={{ top: `${(VB - VH) / H * 100 - 1}%` }}><span className={styles.jp}>{ja ? "出来高" : "Vol"}</span> {volumeValue ? compact(volumeValue) : "—"}</span>}
      {dateIdx.filter(k => cross === null || Math.abs(X(k) - X(cross)) > 42).map(k => <span key={k} className={styles.dateLabel} style={{ left: `${X(k) / W * 100}%` }}>{label(bars[k].at)}</span>)}
      {ticks?.filter(tick => cross === null || Math.abs(step * tick.index + 16 - X(cross)) > 42).map(tick => <span key={tick.index} className={styles.sessionLabel} style={{ left: `${step * tick.index / W * 100}%` }}>{tick.label}</span>)}
      {active && cross !== null && <><span className={styles.priceTag} style={{ top: `${Y(active.close) / H * 100}%`, background: accent }}>{axis(active.close)}</span>
        <span className={styles.dateTag} style={{ left: `${X(cross) / W * 100}%`, background: accent }}>{label(active.at)}</span></>}
    </div>
  </div>;
}

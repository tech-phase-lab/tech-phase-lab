"use client";

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { useResearchLanguage } from "../use-research-language";
import { useMinute } from "../price/use-minute";
import { useMemberDisplay, useOwnerAccount, useResearchOwner } from "../member-display-provider";
import { startPolling } from "../price/polling";
import { sortLeveraged, type LeveragedRow, type LeveragedSort, LEVERAGED_SORTS } from "@/lib/research/leveraged-etfs";
import {
  ALL_TECH, ALL_TECH_LABEL, BOARD_SETS, BOARD_SET_LABEL, BOARD_TICKERS, HEAT_LEGEND, HEAT_THEMES, LEVERAGED_TOP, SHARE_CARD_TITLE, SHARE_TABS, SHARE_TAB_LABEL,
  MEGA_AVERAGE, SHARE_QR_URL, barShare, megaAverage, frameHeights, heatColor, heatGroupsOf, heatLayout, heatLogo, heatSummary, heatChangeText, placeHeat, HEAT_CELL_GAP, readRememberedTab, rememberTab,
  sharePercent, sharePrice, shareVolume, stampParts, tileLabel, tileName,
  SHARE_SHAPES, SHARE_SHAPE_LABEL, readRememberedShape, rememberShape, shareImageSize, shareBadgeAllowed, readBadgeOn, rememberBadge, squareHeatFrames,
  type BoardSet, type BoardTile, type HeatCell, type ShareShape, type ShareTab,
} from "@/lib/research/share-board";
import ShareQr from "./share-qr";
import { paintCard, shareOrDownload } from "./paint-card";
import styles from "./share-board.module.css";

export type ShareBoardData = { at: number | null; tiles: Record<string, BoardTile>; heat: Record<string, HeatCell>; leveraged: LeveragedRow[] };
const EVERY_MS = 60_000;
const storage = () => { try { return window.localStorage; } catch { return null; } };
const noSubscription = () => () => {};
const tone = (value: number | null | undefined) => typeof value !== "number" || value === 0 ? styles.flat : value > 0 ? styles.up : styles.down;
const SORT_LABEL: Record<LeveragedSort, { ja: string; en: string }> = { gainers: { ja: "上昇率", en: "Gainers" }, losers: { ja: "下落率", en: "Losers" }, volume: { ja: "出来高", en: "Volume" } };
const heatTabLabel = (item: string, ja: boolean) => item === ALL_TECH ? ALL_TECH_LABEL[ja ? "ja" : "en"] : (HEAT_THEMES.find(theme => theme.id === item)?.[ja ? "ja" : "en"] ?? item);

/** The Tech Phase mark (the same drawing as the launch screen). */
const Mark = ({ className }: { className?: string }) => <svg className={className} viewBox="0 0 104 104" fill="currentColor" aria-hidden="true"><path d="M2 32 72 2v28L2 60Z" /><path d="m27 56 19-8v50l-19-9Z" /><path d="m72 30 30 17v34l-49 21V65l19-9Z" /></svg>;

/** シェアボード (owner packs share-board-1201, -2-1201 and -3-1201): no site header, bottom menu or left menu. On top the three cards' tabs and
 * 画像で保存, under them the selected card's own tabs (a row that scrolls sideways), then one card; the card shows the selected tab as one chip
 * beside its title, and only the card goes into the saved image. The last card opened is remembered. */
export default function ShareBoardScreen({ initial }: { initial: ShareBoardData | null }) {
  const [lang] = useResearchLanguage();
  const ja = lang === "ja";
  const router = useRouter();
  // The remembered card is read on the device only (null on the server, so nothing flashes the wrong card); a tap wins over it.
  const remembered = useSyncExternalStore(noSubscription, () => readRememberedTab(storage()), () => null);
  const [picked, setTab] = useState<ShareTab | null>(null);
  const tab = picked ?? remembered;
  const [boardSet, setBoardSet] = useState<BoardSet>("mega");
  const [heatTab, setHeatTab] = useState<string>(ALL_TECH);
  const [sort, setSort] = useState<LeveragedSort>("gainers");
  const [data, setData] = useState<ShareBoardData | null>(initial);
  useEffect(() => startPolling(async () => {
    try {
      const response = await fetch("/api/research/market/share-board", { cache: "no-store" });
      const body = await response.json();
      if (response.ok && body.ok) setData({ at: body.at ?? null, tiles: body.tiles ?? {}, heat: body.heat ?? {}, leveraged: Array.isArray(body.leveraged) ? body.leveraged : [] });
    } catch { /* the last data stays on the card */ }
  }, EVERY_MS, initial ? EVERY_MS : 0), [initial]);
  const pick = (next: ShareTab) => { setTab(next); rememberTab(storage(), next); };
  const close = () => { if (window.history.length > 1) router.back(); else router.push("/research/market"); };
  // The PRO badge beside techphase.app (share-board-6-1202 §3): PRO members and the owner's accounts only, unless turned off in the sheet.
  const plan = useMemberDisplay(), ownerAccount = useOwnerAccount(), ownerRole = useResearchOwner();
  const pro = shareBadgeAllowed(plan, ownerAccount, ownerRole);
  const storedBadge = useSyncExternalStore(noSubscription, () => readBadgeOn(storage()), () => true);
  const [badgePick, setBadgePick] = useState<boolean | null>(null);
  const badgeOn = badgePick ?? storedBadge;
  const badge = pro && badgeOn;
  const toggleBadge = (on: boolean) => { setBadgePick(on); rememberBadge(storage(), on); };
  // 画像で保存 (owner pack share-board-2-1201 §3, share-board-6-1202 §2): a sheet with 縦長 (the card as it is now, a 1080px PNG) and 正方形
  // (1080 × 1080, painted from the off-screen square card); the phone's share sheet, else a download. The shape last chosen is remembered.
  const card = useRef<HTMLElement>(null), squareCard = useRef<HTMLElement>(null);
  const storedShape = useSyncExternalStore(noSubscription, () => readRememberedShape(storage()), () => "tall" as ShareShape);
  const [shapePick, setShapePick] = useState<ShareShape | null>(null);
  const shape = shapePick ?? storedShape;
  const [sheet, setSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const save = async (next: ShareShape) => {
    if (saving || !tab) return;
    setShapePick(next); rememberShape(storage(), next); setSheet(false);
    const target = next === "square" ? squareCard.current : card.current;
    if (!target) return;
    setSaving(true);
    try {
      if (next === "square") await settled(target);
      await shareOrDownload(await paintCard(target, shareImageSize(next).width), `techphase-${tab}${next === "square" ? "-square" : ""}.png`);
    }
    catch { /* nothing to show: the card stays as it is and the button can be pressed again */ }
    finally { setSaving(false); }
  };
  const l = ja ? "ja" : "en";
  const sub = tab === "board" ? <SubTabs items={BOARD_SETS} value={boardSet} label={item => BOARD_SET_LABEL[item][l]} onPick={setBoardSet} ja={ja} />
    : tab === "heatmap" ? <SubTabs items={[ALL_TECH, ...HEAT_THEMES.map(theme => theme.id)]} value={heatTab} label={item => heatTabLabel(item, ja)} onPick={setHeatTab} ja={ja} />
    : tab === "leveraged" ? <SubTabs items={LEVERAGED_SORTS} value={sort} label={item => SORT_LABEL[item][l]} onPick={setSort} ja={ja} />
    : null;
  const cardOf = (cardShape: ShareShape, ref: RefObject<HTMLElement | null>) => {
    const props = { ja, data, cardRef: ref, shape: cardShape, badge };
    return tab === "board" ? <BoardCard {...props} set={boardSet} />
      : tab === "heatmap" ? <HeatmapCard {...props} tab={heatTab} />
      : tab === "leveraged" ? <LeveragedCard {...props} sort={sort} />
      : <section className={styles.card} aria-busy="true" />;
  };
  // The top row and the cards' own tabs stay at the top on a phone, under the status bar's safe area (share-board-6-1202 §1).
  return <div className={styles.page} lang={lang}>
    <div className={styles.bar}><div className={styles.barFit}><div className={styles.scaled}>
      <div className={styles.top}>
        <button type="button" className={styles.close} onClick={close} aria-label={ja ? "戻る" : "Back"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        <div className={styles.tabs} role="tablist" aria-label={ja ? "シェアボード" : "Share Board"}>
          {SHARE_TABS.map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => pick(item)}>{SHARE_TAB_LABEL[item][lang]}</button>)}
        </div>
        <button type="button" className={styles.save} onClick={() => setSheet(true)} disabled={!tab} aria-busy={saving || undefined} aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>{ja ? "画像で保存" : "Save image"}
        </button>
      </div>
      <div className={styles.subBar}>{sub}</div>
    </div></div></div>
    <div className={styles.fit}><div className={styles.scaled}>
      <main className={styles.stage}>{cardOf("tall", card)}</main>
    </div></div>
    {/* The square card is built off the screen only while the sheet is open or the image is being made: the card on the screen stays tall. */}
    {tab && (sheet || saving) && <div className={styles.offscreen} aria-hidden="true">{cardOf("square", squareCard)}</div>}
    {sheet && <ShareSheet ja={ja} shape={shape} pro={pro} badgeOn={badgeOn} onBadge={toggleBadge} onPick={next => void save(next)} onClose={() => setSheet(false)} />}
  </div>;
}
/** The square card's logos decoded and its layout measured (two frames) before it is painted. */
async function settled(card: HTMLElement) {
  await Promise.all([...card.querySelectorAll("img")].map(img => img.complete ? null : img.decode().catch(() => null)));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
type CardProps = { ja: boolean; data: ShareBoardData | null; cardRef: RefObject<HTMLElement | null>; shape: ShareShape; badge: boolean };

/** 「画像で保存」's sheet (share-board-6-1202 §2, sample 3): 縦長 / 正方形, the last choice marked; a tap saves at once. PRO members (the owner
 * included) also get 「［PRO］を付ける」 (§3, sample 2). Closed by a tap outside, a swipe down or Esc. */
function ShareSheet({ ja, shape, pro, badgeOn, onBadge, onPick, onClose }: { ja: boolean; shape: ShareShape; pro: boolean; badgeOn: boolean; onBadge: (on: boolean) => void; onPick: (shape: ShareShape) => void; onClose: () => void }) {
  const [drag, setDrag] = useState(0);
  const dragged = useRef(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  // A swipe down: the sheet follows the finger and closes past 60px (no pointer capture, so a tap still reaches its button).
  const down = (event: ReactPointerEvent) => {
    const start = event.clientY;
    dragged.current = false;
    const move = (e: PointerEvent) => { const dy = Math.max(0, e.clientY - start); if (dy > 8) dragged.current = true; setDrag(dy); };
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      if (e.clientY - start > 60) onClose(); else setDrag(0);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  };
  return <div className={styles.sheetLayer}>
    <div className={styles.scrim} onClick={onClose} data-sheet-scrim />
    <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={ja ? "画像の形を選ぶ" : "Choose the image shape"} onPointerDown={down}
      style={drag ? { transform: `translateY(${drag}px)`, transition: "none" } : undefined}>
      <span className={styles.grip} aria-hidden="true" />
      <p className={styles.sheetTitle}>{ja ? "画像の形を選ぶ" : "Choose the image shape"}</p>
      <div className={styles.shapes}>
        {SHARE_SHAPES.map(item => <button key={item} ref={item === shape ? first : undefined} type="button" className={styles.shapeOption} aria-pressed={item === shape} data-shape={item}
          onClick={() => { if (!dragged.current) onPick(item); }}>
          <i className={item === "square" ? styles.shapeSquare : styles.shapeTall} aria-hidden="true" />
          <b>{SHARE_SHAPE_LABEL[item][ja ? "ja" : "en"]}</b><small>{SHARE_SHAPE_LABEL[item][ja ? "noteJa" : "noteEn"]}</small>
        </button>)}
      </div>
      {pro && <button type="button" role="switch" aria-checked={badgeOn} className={styles.badgeSwitch} onClick={() => { if (!dragged.current) onBadge(!badgeOn); }}>
        <span className={styles.badgeLabel}><ProBadge />{ja ? "を付ける" : "Add to the image"}</span>
        <span className={styles.toggle} aria-hidden="true"><i /></span>
      </button>}
    </div>
  </div>;
}
/** The PRO badge (share-board-6-1202 §3): a crown and 「PRO」 in a thin gold rounded frame, no background. */
function ProBadge() {
  return <span className={styles.proBadge} data-pro-badge><svg viewBox="1 1.2 10 7.6" aria-hidden="true"><path d="M1 2.6l2.7 2.5L6 1.2l2.3 3.9L11 2.6 10 8.8H2z" /></svg><span>PRO</span></span>;
}

/** The selected card's own tabs, outside the card (share-board-3-1201 §2): one row that scrolls sideways. */
function SubTabs<T extends string>({ items, value, label, onPick, ja }: { items: readonly T[]; value: T; label: (item: T) => string; onPick: (item: T) => void; ja: boolean }) {
  return <div className={styles.sub} role="tablist" aria-label={ja ? "表示する内容" : "What to show"}>
    {items.map(item => <button key={item} type="button" role="tab" aria-selected={value === item} onClick={() => onPick(item)}>{label(item)}</button>)}
  </div>;
}

/** The frame every card shares (share-board-1201 §2, corrected by -2-1201 §4 and -3-1201 §1–2): the mark and TECH PHASE / RESEARCH on the
 * left, a QR code to techphase.app on the right, the small English heading, the title with the selected tab as one chip, the content, and the
 * techphase.app band (the catchphrase on one line). */
function Card({ ja, cardRef, tab, chip, end, shape, badge, children }: { ja: boolean; cardRef: RefObject<HTMLElement | null>; tab: ShareTab; chip: string; end?: ReactNode; shape: ShareShape; badge: boolean; children: ReactNode }) {
  const title = SHARE_CARD_TITLE[tab];
  return <section ref={cardRef} className={shape === "square" ? `${styles.card} ${styles.cardSquare}` : styles.card} data-card={tab} data-shape={shape}>
    <header className={styles.head}>
      <span className={styles.brand}><span className={styles.brandMark}><Mark /></span><span><b>TECH PHASE</b><small>RESEARCH</small></span></span>
      <span className={styles.qr}><ShareQr value={SHARE_QR_URL} label="techphase.app" /></span>
    </header>
    <p className={styles.eyebrow}>{title.eyebrow}</p>
    <div className={styles.titleRow}>
      <h1 className={styles.title}>{ja ? title.ja : title.en}<span className={styles.chip}>{chip}</span></h1>
      {end}
    </div>
    <div className={styles.body}>{children}</div>
    <footer className={styles.foot}>
      <b>techphase.app</b>{badge && <ProBadge />}<span className={styles.tagline}>{tagline(ja)}</span>
      <small>{ja ? "提供：Twelve Data" : "Data: Twelve Data"}</small>
    </footer>
  </section>;
}
/** The catchphrase in two unbreakable halves: one line wherever it fits; in the tall card with the PRO badge, where it does not, it goes onto
 * two lines between the halves (「米国株の変化を、」「先読みする。」) instead of running into 「提供：Twelve Data」 (share-board-6-1202 §3). */
function tagline(ja: boolean) {
  const parts = ja ? "米国株の変化を、先読みする。".split(/(?<=、)/) : "See where US stocks are heading.".split(/ (?=stocks)/);
  return parts.map((part, i) => <Fragment key={i}>{i && !ja ? " " : ""}<span>{part}</span></Fragment>);
}
/** 「11/30(月) 引け・12/1 06:00 JST」: the U.S. state and the time in Japan, small, at the right end of a row in the card. */
function Stamp({ ja }: { ja: boolean }) {
  const now = useMinute();
  const [state, clock] = now !== null ? stampParts(now, ja) : ["", ""];
  // Two pieces, so a narrow row puts the time under the state instead of running past the card.
  return <span className={styles.stamp}><span>{state}</span><span>{clock}</span></span>;
}

// ---- A 株価ボード ----
/** share-board-5-1201: メガテック is 2 × 4 (seven stocks and メガテック平均, larger tiles and charts); the other tabs 3 × 4. A symbol the
 * provider cannot serve (no price and no line once the data is in) is not shown. */
function BoardCard({ ja, data, cardRef, set, shape, badge }: CardProps & { set: BoardSet }) {
  const shown = BOARD_TICKERS[set].filter(id => !data || data.tiles[id]?.price != null || (data.tiles[id]?.points.length ?? 0) > 1);
  const mega = set === "mega";
  return <Card ja={ja} cardRef={cardRef} tab="board" chip={BOARD_SET_LABEL[set][ja ? "ja" : "en"]} end={<Stamp ja={ja} />} shape={shape} badge={badge}>
    <div className={mega ? `${styles.grid} ${styles.gridMega}` : styles.grid}>
      {shown.map(id => <Tile key={id} id={id} ja={ja} tile={data?.tiles[id]} square={shape === "square"} />)}
      {mega && <Tile id={MEGA_AVERAGE} ja={ja} tile={data ? megaAverage(data.tiles) : undefined} average square={shape === "square"} />}
    </div>
  </Card>;
}
function Tile({ id, ja, tile, average = false, square = false }: { id: string; ja: boolean; tile: BoardTile | undefined; average?: boolean; square?: boolean }) {
  const change = tile?.percentChange ?? null;
  // The square card's name column is narrower (share-board-6-1202 §2): a company name longer than it is drawn a little smaller, never cut.
  const name = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = name.current;
    if (!square || !el) return;
    el.style.fontSize = "";
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (el.scrollWidth > el.clientWidth + 0.5) el.style.fontSize = `${Math.max(6, Math.floor(size * el.clientWidth / el.scrollWidth * 4) / 4)}px`;
  });
  return <article className={average ? `${styles.tile} ${styles.tileAverage}` : styles.tile} data-symbol={id}>
    <div className={styles.tileTop}>
      <span className={styles.tileName}><b className={tileLabel(id, ja).length > 5 ? styles.long : undefined}>{tileLabel(id, ja)}</b><small ref={name}>{tileName(id, ja)}</small></span>
      <span className={`${styles.tileChange} ${tone(change)}`}>{sharePercent(change)}{change !== null && <i>%</i>}</span>
    </div>
    <TileChart tile={tile} percent={average} ja={ja} square={square} />
    {average ? <p className={styles.tileNote}>{ja ? "7銘柄の平均" : "Average of 7 stocks"}</p> : <p className={styles.tilePrice}>{sharePrice(tile?.price)}</p>}
  </article>;
}
/** The day's line (owner pack §3): four faint grid lines, the previous close as a red dotted line, the fill under the line fading downwards
 * in the line's colour, the day's high and low small on the right. Owner, Dec 10–11: the line sits at its time in the window (`xs`: 9:30 to now
 * across the full width while the session runs, 9:30–16:00 after it; lib/research/share-board.ts tileWindow), ends at the price shown, and the high / low are the same bars' with that
 * price included. A tile with no line for the price's session shows no grid and no high / low, only 「チャート更新中」: never a mismatched chart. */
/** `percent`: the line is in % (メガテック平均), and so are its high and low. */
function TileChart({ tile, percent = false, ja, square = false }: { tile: BoardTile | undefined; percent?: boolean; ja: boolean; square?: boolean }) {
  const label = (value: number) => percent ? `${sharePercent(value)}%` : sharePrice(value);
  const id = useId().replace(/:/g, "");
  const points = tile?.points ?? [];
  if (points.length < 2) return <div className={styles.tileChart} data-chart="none">{tile && <span className={styles.tileChartNote}>{ja ? "チャート更新中" : "Chart updating"}</span>}</div>;
  const xs = tile?.xs?.length === points.length ? tile.xs : points.map((_, i) => i / (points.length - 1));
  const prev = tile?.previousClose ?? null;
  const up = (tile?.percentChange ?? 0) >= 0;
  const values = [...points, ...(prev !== null ? [prev] : []), ...(tile?.high != null ? [tile.high] : []), ...(tile?.low != null ? [tile.low] : [])];
  let hi = Math.max(...values), lo = Math.min(...values);
  // The square card (owner pack share-square-final-1217 §B2): the height is at least 0.8% of the previous close (0.8 points for %), widened
  // about its middle, so a small move just after the open does not fill the whole height. The high / low shown stay the data's own.
  if (square) {
    const minSpan = percent ? 0.8 : (prev ?? hi) * 0.008;
    if (hi - lo < minSpan) { const mid = (hi + lo) / 2; hi = mid + minSpan / 2; lo = mid - minSpan / 2; }
  }
  const span = hi - lo || Math.abs(hi) * 0.01 || 1;
  const top = hi + span * 0.08, bottom = lo - span * 0.08;
  const y = (v: number) => (top - v) / (top - bottom) * 60;
  const x = (i: number) => xs[i] * 100;
  // Owner, Dec 11 (訂正版, the 12/2 05:44 card): straight segments through every 5-minute close (the watchlist row's points), never smoothed.
  const line = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join("");
  const svg = <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={`f${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={up ? "#2fd39b" : "#ff5f6f"} stopOpacity=".42" /><stop offset="1" stopColor={up ? "#2fd39b" : "#ff5f6f"} stopOpacity="0" /></linearGradient></defs>
    {[12, 24, 36, 48].map(g => <line key={g} x1="0" x2="100" y1={g} y2={g} className={styles.gridLine} />)}
    {/* The square card (share-square-final-1217 §B3): the fill's lower-left corner moves 16 in, so its left edge slants instead of ending in a
      * thin vertical line (a mask is not kept in the saved image, whose chart is redrawn in its own pixels: paint-card.ts svgImage). */}
    <path d={`${line}L${x(points.length - 1).toFixed(2)} 60L${(x(0) + (square ? 16 : 0)).toFixed(2)} 60Z`} fill={`url(#f${id})`} />
    {prev !== null && <line x1="0" x2="100" y1={y(prev)} y2={y(prev)} className={styles.prevLine} />}
    <path d={line} className={up ? styles.lineUp : styles.lineDown} />
  </svg>;
  // The square card (share-square-final-1217 §B1): a dot on the line's last point, the price now; its glow is its own faint disc (the saved
  // image paints backgrounds and rounding, not shadows). Its centre stays 4px inside the chart's right edge, off the high's label.
  const end = { left: `min(${x(points.length - 1)}%, calc(100% - 4px))`, top: `${y(points[points.length - 1]) / 60 * 100}%`, transform: "translate(-50%,-50%)" };
  const down = up ? "" : ` ${styles.tileDotDown}`;
  return <div className={styles.tileChart} data-chart="line">
    {square ? <div className={styles.tileSvg}>{svg}<span className={styles.tileDotGlow + down} style={end} /><span className={styles.tileDot + down} style={end} /></div> : svg}
    <span className={styles.hilo}><span>{tile?.high != null ? label(tile.high) : ""}</span><span>{tile?.low != null ? label(tile.low) : ""}</span></span>
  </div>;
}

// ---- B ヒートマップ ----
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize(old => { const w = el.clientWidth, h = el.clientHeight; return old && old.w === w && old.h === h ? old : { w, h }; });
    read();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);
  return [ref, size] as const;
}
const FRAME_GAP = 6, FRAME_LABEL = 16, FRAME_PAD = 3, CELL_GAP = HEAT_CELL_GAP / 2;
/** The square card (share-board-6-1202 §2, sample 1): 半導体 on the left half, the other groups stacked on the right, and the counts and the
 * time at the right of the title row. */
function HeatmapCard({ ja, data, cardRef, tab, shape, badge }: CardProps & { tab: string }) {
  const groups = heatGroupsOf(tab);
  const cells = data?.heat ?? {};
  const summary = heatSummary(groups.flatMap(group => group.tickers), cells);
  const [ref, size] = useBoxSize<HTMLDivElement>();
  const square = shape === "square";
  let frames: { group: (typeof groups)[number]; x: number; y: number; w: number; h: number }[] = [];
  if (size && square) frames = squareHeatFrames(groups, size, FRAME_GAP);
  else if (size) {
    const heights = frameHeights(groups, size.h - FRAME_GAP * (groups.length - 1));
    let offset = 0;
    frames = groups.map((group, i) => { const frame = { group, x: 0, y: offset, w: size.w, h: heights[i] }; offset += heights[i] + FRAME_GAP; return frame; });
  }
  const counts = <p className={styles.summary}>
    <span>{ja ? "上昇" : "Up"}</span><b className={styles.up}>{summary.up}</b>
    <span>{ja ? "下落" : "Down"}</span><b className={styles.down}>{summary.down}</b>
    <span>{ja ? "平均" : "Avg"}</span><b className={tone(summary.average)}>{summary.average === null ? "—" : `${sharePercent(summary.average, 1)}%`}</b>
    <Stamp ja={ja} />
  </p>;
  return <Card ja={ja} cardRef={cardRef} tab="heatmap" chip={heatTabLabel(tab, ja)} end={square ? counts : undefined} shape={shape} badge={badge}>
    {!square && counts}
    <div ref={ref} className={styles.heat}>
      {frames.map(({ group, x, y, w, h }) => {
        const body = { x: FRAME_PAD, y: FRAME_LABEL, w: w - FRAME_PAD * 2, h: Math.max(0, h - FRAME_LABEL - FRAME_PAD) };
        const placed = placeHeat(group.tickers, cells, body);
        return <div key={group.id} className={styles.frame} style={{ left: x, top: y, width: w, height: h }} data-group={group.id}>
          <span className={styles.frameLabel}>{group[ja ? "ja" : "en"]}</span>
          {placed.map(cell => <HeatSquare key={cell.item} ticker={cell.item} cell={cells[cell.item]} rect={cell} />)}
        </div>;
      })}
    </div>
    <div className={styles.legend}><span>−6%</span><i data-legend style={{ background: HEAT_LEGEND }} /><span>+6%</span></div>
  </Card>;
}
function HeatSquare({ ticker, cell, rect }: { ticker: string; cell: HeatCell | undefined; rect: { x: number; y: number; w: number; h: number } }) {
  const w = rect.w - CELL_GAP * 2, h = rect.h - CELL_GAP * 2;
  const change = cell?.percentChange ?? null;
  const text = heatChangeText(change);
  const layout = heatLayout(w, h, ticker, text);
  return <div className={`${styles.square} ${styles[layout.mode]}`} data-ticker={ticker} data-layout={layout.mode}
    style={{ left: rect.x + CELL_GAP, top: rect.y + CELL_GAP, width: w, height: h, padding: layout.pad, background: heatColor(change) }}>
    {(layout.mode === "stack" || layout.mode === "row") && <Logo ticker={ticker} size={layout.logo} />}
    {layout.mode !== "none" && <span className={styles.squareText}><b style={{ fontSize: layout.ticker }}>{ticker}</b>{layout.mode !== "ticker" && <small style={{ fontSize: layout.change }}>{text}</small>}</span>}
  </div>;
}
/** The company's logo in a white disc, fitted inside with a margin (object-fit: contain); no logo (TSM, LITE) or a failed image: the ticker's
 * first two letters in the disc. */
function Logo({ ticker, size }: { ticker: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const logo = heatLogo(ticker);
  return <span className={styles.disc} style={{ width: size, height: size }} aria-hidden="true">
    {"src" in logo && !failed
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={logo.src} alt="" onError={() => setFailed(true)} />
      : <span style={{ fontSize: Math.max(10, size * 0.4) }}>{ticker.slice(0, 2)}</span>}
  </span>;
}

// ---- C レバレッジETF ----
function LeveragedCard({ ja, data, cardRef, sort, shape, badge }: CardProps & { sort: LeveragedSort }) {
  const rows = sortLeveraged(data?.leveraged ?? [], sort).slice(0, LEVERAGED_TOP);
  const valueOf = (row: LeveragedRow) => sort === "volume" ? row.volume : row.percentChange;
  const max = Math.max(0, ...rows.map(row => Math.abs(valueOf(row) ?? 0)));
  return <Card ja={ja} cardRef={cardRef} tab="leveraged" chip={SORT_LABEL[sort][ja ? "ja" : "en"]} end={<Stamp ja={ja} />} shape={shape} badge={badge}>
    <ol className={styles.levList}>{rows.map((row, i) => {
      const value = valueOf(row);
      const color = sort === "volume" ? styles.mint : tone(row.percentChange);
      return <li key={row.etf} className={styles.levRow}>
        <span className={styles.rank}>{i + 1}</span>
        <span className={styles.levName}>
          <span><b>{row.etf}</b><em>{ja ? `${row.leverage}倍` : `${row.leverage}x`}</em></span>
          <small>{row.underlying}{row.underlyingChange !== null && ` ${sharePercent(row.underlyingChange, 1)}%`}</small>
        </span>
        <span className={styles.levBar}><i className={color} style={{ width: `${barShare(value, max) * 100}%` }} /></span>
        <b className={`${styles.levValue} ${color}`}>{sort === "volume" ? shareVolume(row.volume) : `${sharePercent(row.percentChange)}%`}</b>
      </li>;
    })}</ol>
  </Card>;
}

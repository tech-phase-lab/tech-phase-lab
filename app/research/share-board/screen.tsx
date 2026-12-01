"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { useResearchLanguage } from "../use-research-language";
import { useMinute } from "../price/use-minute";
import { startPolling } from "../price/polling";
import { sortLeveraged, type LeveragedRow, type LeveragedSort, LEVERAGED_SORTS } from "@/lib/research/leveraged-etfs";
import {
  ALL_TECH, ALL_TECH_LABEL, BOARD_SETS, BOARD_SET_LABEL, BOARD_TICKERS, HEAT_LEGEND, HEAT_THEMES, LEVERAGED_TOP, SHARE_CARD_TITLE, SHARE_TABS, SHARE_TAB_LABEL,
  MEGA_AVERAGE, SHARE_QR_URL, barShare, megaAverage, frameHeights, heatColor, heatGroupsOf, heatLayout, heatLogo, heatSummary, heatChangeText, placeHeat, HEAT_CELL_GAP, readRememberedTab, rememberTab,
  sharePercent, sharePrice, shareVolume, stampParts, tileLabel, tileName,
  type BoardSet, type BoardTile, type HeatCell, type ShareTab,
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
  // 画像で保存 (owner pack share-board-2-1201 §3): the card as it is now, as a 1080px PNG; the phone's share sheet, else a download.
  const card = useRef<HTMLElement>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!card.current || saving || !tab) return;
    setSaving(true);
    try { await shareOrDownload(await paintCard(card.current), `techphase-${tab}.png`); }
    catch { /* nothing to show: the card stays as it is and the button can be pressed again */ }
    finally { setSaving(false); }
  };
  const l = ja ? "ja" : "en";
  const sub = tab === "board" ? <SubTabs items={BOARD_SETS} value={boardSet} label={item => BOARD_SET_LABEL[item][l]} onPick={setBoardSet} ja={ja} />
    : tab === "heatmap" ? <SubTabs items={[ALL_TECH, ...HEAT_THEMES.map(theme => theme.id)]} value={heatTab} label={item => heatTabLabel(item, ja)} onPick={setHeatTab} ja={ja} />
    : tab === "leveraged" ? <SubTabs items={LEVERAGED_SORTS} value={sort} label={item => SORT_LABEL[item][l]} onPick={setSort} ja={ja} />
    : null;
  return <div className={styles.page} lang={lang}>
    <div className={styles.fit}><div className={styles.scaled}>
      <div className={styles.top}>
        <button type="button" className={styles.close} onClick={close} aria-label={ja ? "戻る" : "Back"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        <div className={styles.tabs} role="tablist" aria-label={ja ? "シェアボード" : "Share Board"}>
          {SHARE_TABS.map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => pick(item)}>{SHARE_TAB_LABEL[item][lang]}</button>)}
        </div>
        <button type="button" className={styles.save} onClick={save} disabled={!tab} aria-busy={saving || undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>{ja ? "画像で保存" : "Save image"}
        </button>
      </div>
      <div className={styles.subBar}>{sub}</div>
      <main className={styles.stage}>
        {tab === "board" ? <BoardCard ja={ja} data={data} cardRef={card} set={boardSet} />
          : tab === "heatmap" ? <HeatmapCard ja={ja} data={data} cardRef={card} tab={heatTab} />
          : tab === "leveraged" ? <LeveragedCard ja={ja} data={data} cardRef={card} sort={sort} />
          : <section className={styles.card} aria-busy="true" />}
      </main>
    </div></div>
  </div>;
}
type CardProps = { ja: boolean; data: ShareBoardData | null; cardRef: RefObject<HTMLElement | null> };

/** The selected card's own tabs, outside the card (share-board-3-1201 §2): one row that scrolls sideways. */
function SubTabs<T extends string>({ items, value, label, onPick, ja }: { items: readonly T[]; value: T; label: (item: T) => string; onPick: (item: T) => void; ja: boolean }) {
  return <div className={styles.sub} role="tablist" aria-label={ja ? "表示する内容" : "What to show"}>
    {items.map(item => <button key={item} type="button" role="tab" aria-selected={value === item} onClick={() => onPick(item)}>{label(item)}</button>)}
  </div>;
}

/** The frame every card shares (share-board-1201 §2, corrected by -2-1201 §4 and -3-1201 §1–2): the mark and TECH PHASE / RESEARCH on the
 * left, a QR code to techphase.app on the right, the small English heading, the title with the selected tab as one chip, the content, and the
 * techphase.app band (the catchphrase on one line). */
function Card({ ja, cardRef, tab, chip, end, children }: { ja: boolean; cardRef: RefObject<HTMLElement | null>; tab: ShareTab; chip: string; end?: ReactNode; children: ReactNode }) {
  const title = SHARE_CARD_TITLE[tab];
  return <section ref={cardRef} className={styles.card} data-card={tab}>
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
      <b>techphase.app</b><span className={styles.tagline}>{ja ? "米国株の変化を、先読みする。" : "See where US stocks are heading."}</span>
      <small>{ja ? "提供：Twelve Data" : "Data: Twelve Data"}</small>
    </footer>
  </section>;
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
function BoardCard({ ja, data, cardRef, set }: CardProps & { set: BoardSet }) {
  const shown = BOARD_TICKERS[set].filter(id => !data || data.tiles[id]?.price != null || (data.tiles[id]?.points.length ?? 0) > 1);
  const mega = set === "mega";
  return <Card ja={ja} cardRef={cardRef} tab="board" chip={BOARD_SET_LABEL[set][ja ? "ja" : "en"]} end={<Stamp ja={ja} />}>
    <div className={mega ? `${styles.grid} ${styles.gridMega}` : styles.grid}>
      {shown.map(id => <Tile key={id} id={id} ja={ja} tile={data?.tiles[id]} />)}
      {mega && <Tile id={MEGA_AVERAGE} ja={ja} tile={data ? megaAverage(data.tiles) : undefined} average />}
    </div>
  </Card>;
}
function Tile({ id, ja, tile, average = false }: { id: string; ja: boolean; tile: BoardTile | undefined; average?: boolean }) {
  const change = tile?.percentChange ?? null;
  return <article className={average ? `${styles.tile} ${styles.tileAverage}` : styles.tile} data-symbol={id}>
    <div className={styles.tileTop}>
      <span className={styles.tileName}><b className={tileLabel(id, ja).length > 5 ? styles.long : undefined}>{tileLabel(id, ja)}</b><small>{tileName(id, ja)}</small></span>
      <span className={`${styles.tileChange} ${tone(change)}`}>{sharePercent(change)}{change !== null && <i>%</i>}</span>
    </div>
    <TileChart tile={tile} percent={average} />
    {average ? <p className={styles.tileNote}>{ja ? "7銘柄の平均" : "Average of 7 stocks"}</p> : <p className={styles.tilePrice}>{sharePrice(tile?.price)}</p>}
  </article>;
}
/** The day's line (owner pack §3): four faint grid lines, the previous close as a red dotted line, the fill under the line fading downwards
 * in the line's colour, the day's high and low small on the right. */
/** `percent`: the line is in % (メガテック平均), and so are its high and low. */
function TileChart({ tile, percent = false }: { tile: BoardTile | undefined; percent?: boolean }) {
  const label = (value: number) => percent ? `${sharePercent(value)}%` : sharePrice(value);
  const id = useId().replace(/:/g, "");
  const points = tile?.points ?? [];
  const prev = tile?.previousClose ?? null;
  const up = (tile?.percentChange ?? 0) >= 0;
  const values = [...points, ...(prev !== null ? [prev] : [])];
  const hi = values.length ? Math.max(...values) : 1, lo = values.length ? Math.min(...values) : 0, span = hi - lo || Math.abs(hi) * 0.01 || 1;
  const top = hi + span * 0.08, bottom = lo - span * 0.08;
  const y = (v: number) => (top - v) / (top - bottom) * 60;
  const x = (i: number) => points.length > 1 ? i / (points.length - 1) * 100 : 50;
  const line = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join("");
  return <div className={styles.tileChart}>
    <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={`f${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={up ? "#2fd39b" : "#ff5f6f"} stopOpacity=".42" /><stop offset="1" stopColor={up ? "#2fd39b" : "#ff5f6f"} stopOpacity="0" /></linearGradient></defs>
      {[12, 24, 36, 48].map(g => <line key={g} x1="0" x2="100" y1={g} y2={g} className={styles.gridLine} />)}
      {points.length > 1 && <path d={`${line}L100 60L0 60Z`} fill={`url(#f${id})`} />}
      {prev !== null && points.length > 1 && <line x1="0" x2="100" y1={y(prev)} y2={y(prev)} className={styles.prevLine} />}
      {points.length > 1 && <path d={line} className={up ? styles.lineUp : styles.lineDown} />}
    </svg>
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
function HeatmapCard({ ja, data, cardRef, tab }: CardProps & { tab: string }) {
  const groups = heatGroupsOf(tab);
  const cells = data?.heat ?? {};
  const summary = heatSummary(groups.flatMap(group => group.tickers), cells);
  const [ref, size] = useBoxSize<HTMLDivElement>();
  const heights = size ? frameHeights(groups, size.h - FRAME_GAP * (groups.length - 1)) : [];
  let offset = 0;
  return <Card ja={ja} cardRef={cardRef} tab="heatmap" chip={heatTabLabel(tab, ja)}>
    <p className={styles.summary}>
      <span>{ja ? "上昇" : "Up"}</span><b className={styles.up}>{summary.up}</b>
      <span>{ja ? "下落" : "Down"}</span><b className={styles.down}>{summary.down}</b>
      <span>{ja ? "平均" : "Avg"}</span><b className={tone(summary.average)}>{summary.average === null ? "—" : `${sharePercent(summary.average, 1)}%`}</b>
      <Stamp ja={ja} />
    </p>
    <div ref={ref} className={styles.heat}>
      {size && groups.map((group, i) => {
        const h = heights[i], top = offset;
        offset += h + FRAME_GAP;
        const body = { x: FRAME_PAD, y: FRAME_LABEL, w: size.w - FRAME_PAD * 2, h: Math.max(0, h - FRAME_LABEL - FRAME_PAD) };
        const placed = placeHeat(group.tickers, cells, body);
        return <div key={group.id} className={styles.frame} style={{ top, height: h }} data-group={group.id}>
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
function LeveragedCard({ ja, data, cardRef, sort }: CardProps & { sort: LeveragedSort }) {
  const rows = sortLeveraged(data?.leveraged ?? [], sort).slice(0, LEVERAGED_TOP);
  const valueOf = (row: LeveragedRow) => sort === "volume" ? row.volume : row.percentChange;
  const max = Math.max(0, ...rows.map(row => Math.abs(valueOf(row) ?? 0)));
  return <Card ja={ja} cardRef={cardRef} tab="leveraged" chip={SORT_LABEL[sort][ja ? "ja" : "en"]} end={<Stamp ja={ja} />}>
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

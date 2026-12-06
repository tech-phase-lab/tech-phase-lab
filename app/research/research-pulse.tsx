"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { WATCH_TICKERS } from "@/lib/research/flash-rows";
import { bandItems, bandLead, bandParts } from "@/lib/research/news-band";
import type { Language } from "@/lib/research/data";
import { newsSnapshot, serverNewsSnapshot, subscribeNews } from "@/lib/research/news-snapshot";
import { takeWireStartup } from "@/lib/research/news-startup";
import { homePulseItems, type newsPulseItems } from "@/lib/research/news-pulse-items";
import { parseTopicWire, type CompanyWireItem } from "@/lib/research/company-wire";
import { pulseClock } from "@/lib/research/news-time";
import { publishWire } from "@/lib/research/wire-store";
import { servedAccess, type AlertsAccess } from "@/lib/research/alerts-access";
import { useFullReread } from "./use-full-alerts";
import styles from "./research-pulse.module.css";
const subscribeWide = (callback: () => void) => { const media = window.matchMedia("(min-width: 900px)"); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); };
const subscribe = (callback: () => void) => { const media = window.matchMedia("(prefers-reduced-motion: reduce)"); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); };
/** Most company headlines are longer than the band allows, so the newest 40 stories can hold none that fit (Nov 5: the band went empty).
 * The band looks through a wide pool and keeps the newest stories that have a short headline. */
const PULSE_POOL = 400;
/** A finger that moves at least this far sideways is a swipe; one that moves less than TAP_PX is a tap. */
const SWIPE_PX = 36;
const TAP_PX = 10;
/** One headline every five seconds (owner, Nov 4). */
const ROTATE_MS = 5000;
/** A news answer this soon after the last company-headline request does not ask again. */
const WIRE_REPEAT_MS = 3_000;
/** The headline starts at 14.5px and shrinks by 0.5px to 12.5px. It is never cut with an ellipsis (owner, Nov 18: the whole headline
 * must be readable) and never wraps (owner, Dec 6: 「AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告と発表」 showed on two lines at 390px):
 * the band shows the story's first headline that fits on one line at 12.5px or larger, and skips a story none of whose headlines does. */
const START_PX = 14.5;
const MIN_PX = 12.5;
const STEP_PX = 0.5;
/** Stories the band measures, so that five remain after skipping those that fit on no line (Dec 6). */
const BAND_POOL = 12;
/** How many stories rotate in the band. */
const BAND_SHOWN = 5;
/** Largest size, from the start size down, at which the text fits its box; the minimum when none does. */
export function fitFontSize(fits: (size: number) => boolean) {
  let size = START_PX;
  while (size > MIN_PX && !fits(size)) size -= STEP_PX;
  return size;
}

/** Dec 6: the first headline that fits on one line at some size from 14.5px down to 12.5px, or null when none does (the story is then
 * skipped by the band, never wrapped). `fits(text, size)` says whether `text` fits on one line at `size`. */
export function oneLineHeadline(candidates: readonly string[], fits: (text: string, size: number) => boolean) {
  for (const text of candidates) if (fits(text, fitFontSize(size => fits(text, size)))) return text;
  return null;
}

/** The fit verdicts are kept per story and per list of headlines (a language switch gives other headlines). */
const fitKey = (line: { id: string; bands?: readonly string[]; band: string }) => `${line.id}\u0001${(line.bands ?? [line.band]).join("\u0001")}`;
/** A probe: one candidate headline laid out on one line at its natural width, out of the flow and invisible (Dec 6). */
const PROBE = { position: "absolute", left: 0, top: 0, width: "max-content", whiteSpace: "nowrap", visibility: "hidden", flex: "none" } as const;

type BandLine = { id: string; band: string; bands?: string[]; ticker: string; at: string; kind: string };
/** `sizer`: an invisible copy in the same place, one per story the band may show, so the band keeps one height while it rotates. The sizer
 * also measures the story's headlines (`bands`) and reports, through `onFit`, the first that fits on one line, or null (Dec 6). */
function Line({ line, ja, leaving, sizer, onFit }: { line: BandLine; ja: boolean; leaving?: boolean; sizer?: boolean; onFit?: (key: string, band: string | null) => void }) {
  const element = useRef<HTMLSpanElement>(null);
  const probes = useRef<(HTMLSpanElement | null)[]>([]);
  const candidates = sizer && onFit ? line.bands ?? [line.band] : [];
  const key = fitKey(line);
  // Before the first paint, so a headline never shows for a frame at the wrong size, and a story that fits on no line is never shown.
  useLayoutEffect(() => {
    const target = element.current;
    if (!target) return;
    let frame = 0;
    // Measured on one line and kept on one line: it never wraps (owner, Dec 6).
    const fit = () => {
      frame = 0;
      target.style.whiteSpace = "nowrap"; target.style.overflow = "hidden";
      target.style.fontSize = `${fitFontSize(size => { target.style.fontSize = `${size}px`; return target.scrollWidth <= target.clientWidth; })}px`;
      target.style.overflow = "";
      if (!onFit || !candidates.length) return;
      const room = target.clientWidth;
      onFit(key, oneLineHeadline(candidates, (text, size) => {
        const probe = probes.current[candidates.indexOf(text)];
        if (!probe) return false;
        probe.style.fontSize = `${size}px`;
        return probe.scrollWidth <= room;
      }));
    };
    const request = () => { if (!frame) frame = requestAnimationFrame(fit); };
    fit();
    const observer = new ResizeObserver(request);
    observer.observe(target);
    void document.fonts.ready.then(request);
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [line.band, key, onFit]); // eslint-disable-line react-hooks/exhaustive-deps
  const symbols = [...line.ticker.split(/[\s·]+/), ...WATCH_TICKERS];
  // A headline that does not name its company gets the symbol in front (owner, Nov 12: "which company is this about?").
  const headline = (text: string) => {
    const lead = bandLead(line.ticker, text);
    return <>
      {lead ? <><b className={styles.sym}>{lead}</b>{" "}</> : null}
      {bandParts(text, symbols).map((part, index) => part.symbol ? <b key={index} className={styles.sym}>{part.text}</b> : part.text)}
    </>;
  };
  // Japan time in Japanese and U.S. Eastern time in English, as before.
  const timestamp = pulseClock(line.at, line.kind, ja);
  return <div className={`${styles.item} ${sizer ? styles.sizer : leaving ? styles.out : styles.in}`} aria-hidden={leaving || sizer || undefined}>
    <span className={styles.live}>LIVE</span>
    <span ref={element} className={styles.hd} lang={ja ? "ja" : "en"} title={line.band}>{headline(line.band)}</span>
    {candidates.map((text, index) => <span key={text} ref={node => { probes.current[index] = node; }} className={styles.hd} style={PROBE} lang={ja ? "ja" : "en"}>{headline(text)}</span>)}
    <time className={styles.tm} dateTime={line.at} title={timestamp}>{timestamp}</time>
  </div>;
}

type PulseItem = ReturnType<typeof newsPulseItems>[number];
// Owner, Oct 25: opening on an empty strip and then showing it reads worse than opening on the headlines seen last
// time and letting them change, so the strip remembers its latest headlines on this device (display only).
const PULSE_CACHE_KEY = "tech-phase:pulse-items:v2"; // v2: Stock News API stories only (a saved v1 band may hold Tech Alerts items)
// Remembered headlines are shown only for a quick reload (owner, Oct 28: after a few hours they flashed old news before the new).
const PULSE_CACHE_MS = 60_000;
function readPulseCache(lang: Language): PulseItem[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PULSE_CACHE_KEY) ?? "null") as { lang?: string; savedAt?: number; items?: PulseItem[] } | null;
    return saved?.lang === lang && Number.isFinite(saved.savedAt) && Date.now() - saved.savedAt! < PULSE_CACHE_MS && Array.isArray(saved.items) ? saved.items : [];
  } catch { return []; }
}
function writePulseCache(lang: Language, items: PulseItem[]) {
  try { window.localStorage.setItem(PULSE_CACHE_KEY, JSON.stringify({ lang, savedAt: Date.now(), items: items.slice(0, 8) })); } catch { /* storage may be blocked */ }
}

export default function ResearchPulse({ lang }: { lang: Language }) {
  const snapshot = useSyncExternalStore(subscribeNews, newsSnapshot, serverNewsSnapshot);
  const feed = snapshot?.data;
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia("(min-width: 900px)").matches, () => false);
  const reduced = useSyncExternalStore(subscribe, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => true);
  const [position, setPosition] = useState({first: "", index: 0});
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState<BandLine | null>(null);
  const [flash, setFlash] = useState(0);
  const ja = lang === "ja";
  const [wire, setWire] = useState<Record<string, CompanyWireItem[]>>({});
  // Dec 6: per story (fitKey), the headline that fits on one line on this screen, or null when none does (the story is skipped).
  const [fits, setFits] = useState<Record<string, string | null>>({});
  const [reportFit] = useState(() => (key: string, band: string | null) => setFits(value => value[key] === band ? value : { ...value, [key]: band }));
  // Owner, Oct 25: the strip must not open on the news-only headline and then jump to a newer company headline,
  // so it waits for the first company-wire answer (or a short grace period) before it shows anything.
  const [wireSettled, setWireSettled] = useState(false);
  // Keep the strip's space reserved while it loads so the page below does not jump down when it appears;
  // if nothing ever arrives the space is released after a while.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setGaveUp(true), 8_000); return () => clearTimeout(timer); }, []);
  const checkedAt = snapshot?.checkedAt;
  // When the company headlines last arrived: the band can open on them before the news answer, which it does not use (owner, Nov 15).
  const [wireAt, setWireAt] = useState(0);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Every answer is used unless a later request's answer already was. A news refresh used to throw away the answer still on its way,
  // so a fresh open waited through several rounds before the band appeared (about 7 s, Nov 19).
  const wireRound = useRef({ next: 0, applied: 0, startedAt: -Infinity });
  // A FREE answer to a PRO viewer (the first read raced the sign-in renewal) is read again once PRO is confirmed (PRO audit, Nov 29).
  const [wireKick, setWireKick] = useState(0);
  const kickSeen = useRef(0);
  const noteWireAccess = useFullReread(() => setWireKick(value => value + 1));
  useEffect(() => {
    // Company headlines join the strip, refreshed whenever the news feed is; a failure here never affects the rest.
    const round = wireRound.current;
    // The first news answer comes moments after the page asked for the headlines; asking again then could replace the opening
    // headline a second later (owner, Oct 25: no jump). Later refreshes ask as before.
    const kicked = kickSeen.current !== wireKick;
    kickSeen.current = wireKick;
    if (!kicked && performance.now() - round.startedAt < WIRE_REPEAT_MS) return;
    round.startedAt = performance.now();
    const id = ++round.next;
    const apply = (items: Record<string, CompanyWireItem[]>, access: AlertsAccess | null) => {
      if (!mounted.current || id < round.applied) return;
      round.applied = id; setWire(items); publishWire(items); setWireAt(Date.now()); noteWireAccess(access);
    };
    void (async () => {
      try {
        const started = await takeWireStartup();
        if (started) {
          if (!started.error) apply(parseTopicWire(started.data), started.access ?? null);
          return;
        }
        const response = await fetch("/api/research/company-wire", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
        if (response.ok) apply(parseTopicWire(await response.json()), servedAccess(response.headers));
      } catch { /* keep the previous list */ }
      finally { if (mounted.current) setWireSettled(true); }
    })();
    const grace = setTimeout(() => setWireSettled(true), 2_500);
    return () => clearTimeout(grace);
  }, [checkedAt, wireKick]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stock News API stories only (owner, Nov 15); the previous items only while none of them can be shown yet.
  const now = checkedAt || wireAt;
  const live = now && wireSettled ? homePulseItems(feed, lang, now, wire, PULSE_POOL, pool => bandItems(pool, ja, 1, wide).length > 0) : [];
  const [remembered, setRemembered] = useState<PulseItem[]>([]);
  useEffect(() => { setRemembered(readPulseCache(lang)); }, [lang]);
  const liveKey = live.map(item => item.id).join("|");
  useEffect(() => { if (live.length) writePulseCache(lang, bandItems(live, ja, 8, wide)); }, [lang, liveKey, wide]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only stories with a headline that fits on one line are shown; the rest stay in the news list and the band moves on to the next.
  // A story not measured yet (the first render) shows its first headline; the measuring runs before the first paint.
  const pool = bandItems(live.length ? live : remembered, ja, BAND_POOL, wide);
  const items = pool.flatMap(entry => {
    const band = fits[fitKey(entry)];
    return band === null ? [] : [band === undefined ? entry : { ...entry, band }];
  }).slice(0, BAND_SHOWN);
  const first = items[0]?.id ?? "";
  // Pressing the band holds the headline; letting go resumes. Reduced motion stops everything.
  const stopped = held || reduced;
  const current = items.length ? (position.first === first ? position.index : 0) % items.length : 0;
  const item = items[current];
  const previous = useRef<BandLine | null>(null);
  const pressX = useRef<number | null>(null);
  const shownId = item?.id;
  useEffect(() => {
    const before = previous.current;
    previous.current = item ?? null;
    if (!before || !item || before.id === item.id || reduced) return;
    setLeaving(before); setFlash(value => value + 1);
    const timer = setTimeout(() => setLeaving(null), 500);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownId, reduced]);
  useEffect(() => {
    if (stopped || items.length < 2) return;
    const timer = setInterval(() => { if (!document.hidden) setPosition(value => ({first, index: ((value.first === first ? value.index : 0) + 1) % items.length})); }, ROTATE_MS);
    return () => clearInterval(timer);
  }, [stopped, items.length, first]);
  if (!item) return gaveUp ? null : <div className={styles.slot} aria-hidden="true" />;
  const release = () => setHeld(false);
  // A tap, or a swipe left, shows the next headline; a swipe right shows the one before (owner, Nov 5).
  const go = (step: number) => { if (items.length > 1) setPosition({ first, index: (current + step + items.length) % items.length }); };
  const finish = (x: number) => {
    const start = pressX.current; pressX.current = null; release();
    if (start === null) return;
    const moved = x - start;
    if (Math.abs(moved) >= SWIPE_PX) go(moved < 0 ? 1 : -1); else if (Math.abs(moved) < TAP_PX) go(1);
  };
  return <section className={styles.pulse} aria-label={ja ? "新着ニュース" : "Latest news"} data-paused={stopped}
    onPointerDown={event => { pressX.current = event?.clientX ?? 0; setHeld(true); }} onPointerUp={event => finish(event?.clientX ?? 0)}
    onPointerCancel={() => { pressX.current = null; release(); }} onPointerLeave={() => { pressX.current = null; release(); }}>
    <div className={styles.strip} aria-live="polite">
      {pool.map(entry => <Line key={`size-${entry.id}`} line={{ ...entry, band: fits[fitKey(entry)] || entry.band }} ja={ja} sizer onFit={reportFit} />)}
      {leaving && <Line key={`out-${leaving.id}`} line={leaving} ja={ja} leaving />}
      <Line key={item.id} line={item} ja={ja} />
    </div>
    <div key={flash} className={flash && !reduced ? `${styles.wave} ${styles.flash}` : styles.wave} aria-hidden="true" />
  </section>;
}

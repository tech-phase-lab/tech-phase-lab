"use client";
import { Fragment, type CSSProperties, type ReactNode } from "react";
import ProTag from "../pro-experience/pro-tag";
import AutoDiveHold from "./deep-dive-hold";
import { deepDiveView, type DeepDiveInput, type DeepDiveView, type ResolvedTheme, type Tile } from "@/lib/research/deep-dive";
import styles from "./deep-dive.module.css";

type Lang = "ja" | "en";
/** A figure with its unit is one piece (「+17.3%」「636.1億ドル」「0.75P」 never split); everything else wraps where the line is full
 * (INSTRUCTIONS 3: no manual breaks, the browser's own wrapping). */
const FIGURE = /([+\-−]?(?:約)?[$€₩]?(?:NT\$)?\d[\d,]*(?:\.\d+)?(?:〜\d[\d,]*(?:\.\d+)?)?(?:%|P|億ドル|億ユーロ|億台湾ドル|兆ウォン|ドル|日|週|件|倍|年|[BMT](?![a-z]))?)/;
function Text({ children }: { children: string }) {
  const parts = children.split(FIGURE);
  return <>{parts.map((part, i) => i % 2 ? <span key={i} className={styles.keep}>{part}</span> : <Fragment key={i}>{part}</Fragment>)}</>;
}
function Card({ title, subtitle, children, wide, className }: { title: string; subtitle?: string | null; children: ReactNode; wide?: boolean; className?: string }) {
  return <section className={`${styles.card} ${wide ? styles.wide : ""} ${className ?? ""}`}>
    <h3 className={styles.cardTitle}>{title}</h3>
    {subtitle && <p className={styles.cardSub}><Text>{subtitle}</Text></p>}
    {children}
  </section>;
}
function Readings({ items, first = false }: { items: string[]; first?: boolean }) {
  // `first`: the card has nothing above its readings but the title (現金の使い道 on words alone), so they follow it with no gap or rule
  return items.length ? <div className={`${styles.readings} ${first ? styles.readingsFirst : ""}`}>{items.map((r, i) => <p key={i}><Text>{r}</Text></p>)}</div> : null;
}
function Bullets({ items }: { items: string[] }) {
  return items.length ? <ul className={styles.bullets}>{items.map((b, i) => <li key={i}><Text>{b}</Text></li>)}</ul> : null;
}
function BigTile({ tile }: { tile: Tile }) {
  return <div className={styles.big}>
    <span className={styles.label}>{tile.label}</span>
    <strong className={`${styles.keep} ${tile.key === "outlook" ? styles.gold : ""}`}>{tile.value}{tile.unit && <small>{tile.unit}</small>}</strong>
    {tile.note && <span className={`${styles.note} ${styles[`t_${tile.tone}`]}`}><Text>{tile.note}</Text></span>}
  </div>;
}
function SmallTile({ tile }: { tile: Tile }) {
  return <div className={styles.small}>
    <span className={styles.label}>{tile.short ? <><span className={styles.longLabel}>{tile.label}</span><span className={styles.shortLabel}>{tile.short}</span></> : tile.label}</span>
    <span className={styles.smallValue}><strong className={styles.keep}>{tile.value}{tile.unit && <small>{tile.unit}</small>}</strong>
      {tile.note && <span className={`${styles.note} ${styles[`t_${tile.tone}`]}`}><Text>{tile.note}</Text></span>}</span>
  </div>;
}
function Conclusion({ view, lang }: { view: DeepDiveView; lang: Lang }) {
  const c = view.conclusion;
  return <section className={styles.conclusion} aria-label={lang === "ja" ? "結論" : "Takeaway"}>
    <h3 className={styles.cardTitle}>{lang === "ja" ? "結論" : "Takeaway"}</h3>
    {c.headline && <p className={styles.headline}>{c.headline}</p>}
    {c.bullets.length > 0 && <><p className={styles.pointLabel}>{lang === "ja" ? "ポイント" : "Key points"}</p><Bullets items={c.bullets} /></>}
    <div className={styles.bigRow} style={{ gridTemplateColumns: `repeat(${c.big.length}, minmax(0, auto))` }}>{c.big.map(t => <BigTile key={t.key} tile={t} />)}</div>
    {c.small.length > 0 && <div className={styles.smallRow} style={{ gridTemplateColumns: `repeat(${c.small.length}, minmax(0, 1fr))` }}>{c.small.map(t => <SmallTile key={t.key} tile={t} />)}</div>}
    {c.note && <p className={styles.footnote}>{c.note}</p>}
  </section>;
}
function Growth({ g }: { g: NonNullable<DeepDiveView["growth"]> }) {
  if (g.kind === "trend") return <Card title={g.title} subtitle={g.subtitle}>
    <div className={styles.trend} role="img" aria-label={g.bars.map(b => `${b.label} ${b.value}`).join(", ")}>
      {g.bars.map((b, i) => <div key={i} className={styles.trendCol}><span className={styles.barValue}>{b.value}</span><i className={b.now ? styles.barNow : styles.barPast} style={{ height: `${Math.max(6, b.height * .78)}%` }} /><span className={styles.barLabel}>{b.label}</span></div>)}
    </div>
    <p className={styles.unit}>{g.unit}</p>
  </Card>;
  return <Card title={g.title} subtitle={g.subtitle}>
    <div className={styles.weeks} role="img" aria-label={g.bars.map(b => `${b.label} ${b.sub} ${b.value}`).join(", ")}>
      {g.bars.map((b, i) => <Fragment key={i}>
        {i > 0 && <span className={styles.growTag}>{g.tags[i - 1]}</span>}
        <div className={styles.weekCol}><span className={styles.barValue}>{b.value}</span><i className={b.now ? styles.barNow : styles.barPast} style={{ height: `${Math.max(8, b.height * .72)}%` }} />
          <span className={styles.barLabel}>{b.label}</span><span className={`${styles.barLabel} ${b.longer ? styles.goldText : ""}`}>{b.sub}</span></div>
      </Fragment>)}
    </div>
    <dl className={styles.rows}>{g.rows.map(r => <div key={r.label}><dt>{r.label}</dt><dd className={`${styles.keep} ${r.strong ? styles.upText : ""}`}>{r.value}</dd></div>)}</dl>
    <p className={styles.unit}>{g.unit}</p>
  </Card>;
}
const SEG = [styles.s0, styles.s1, styles.s2, styles.s3, styles.s4, styles.s5];
function Mix({ m }: { m: NonNullable<DeepDiveView["mix"]> }) {
  return <Card title={m.title} subtitle={m.subtitle}>
    <div className={styles.stack} role="img" aria-label={m.segments.map(s => `${s.name} ${s.share}%`).join(", ")}>
      {m.segments.map((s, i) => <span key={s.name} className={SEG[i % SEG.length]} style={{ flexGrow: s.share }}>{s.shareText}</span>)}
    </div>
    <ul className={styles.legend}>{m.segments.map((s, i) => <li key={s.name}><i className={SEG[i % SEG.length]} />{s.name}<b className={styles.keep}>{s.delta}</b></li>)}</ul>
    <Readings items={m.readings} />
  </Card>;
}
function Theme({ th, wide }: { th: ResolvedTheme; wide: boolean }) {
  return <Card title={th.title} subtitle={th.subtitle} wide={wide}>
    {th.kind === "compare2" && <div className={styles.compare}>{th.columns.map(col => <div key={col.title} className={styles.column}>
      <p className={`${styles.colTitle} ${col.tone === "down" ? styles.downText : styles.goldText}`}>{col.title}</p>
      <p className={`${styles.colValue} ${styles.keep}`}>{col.value}</p>
      {col.note && <p className={styles.colNote}><Text>{col.note}</Text></p>}
      {col.rows.map(r => <p key={r.label} className={styles.colRow}><span>{r.label}</span><b className={r.tone === "down" ? styles.downText : r.tone === "up" ? styles.upText : ""}><Text>{r.value}</Text></b></p>)}
      {col.verdict && <p className={`${styles.verdict} ${col.tone === "down" ? styles.downText : styles.upText}`}>{col.verdict}</p>}
    </div>)}</div>}
    {th.kind !== "timeline" && th.kind !== "stats3" && <Bullets items={th.bullets} />}
    {th.kind === "timeline" && <><Bullets items={th.bullets} /><ol className={styles.timeline}>{th.points.map(p => <li key={p.when}><b>{p.when}</b><span>{p.label}</span></li>)}</ol></>}
    {th.kind === "stats3" && <div className={styles.stats}>{th.stats.map(s => <div key={s.label}><span className={styles.label}>{s.label}</span>
      <p><strong className={styles.keep}><Text>{s.value}</Text></strong>{s.note && <small><Text>{s.note}</Text></small>}</p></div>)}</div>}
    {th.kind === "stats3" && <Bullets items={th.bullets} />}
    <Readings items={th.readings} />
  </Card>;
}
function Cycle({ c, wide }: { c: NonNullable<DeepDiveView["cycle"]>; wide: boolean }) {
  return <Card title={c.title} subtitle={c.subtitle} wide={wide}>
    <div className={styles.shift}>{c.rows.map(r => <div key={r.label}><span className={styles.label}>{r.label}</span><p><span className={styles.keep}>{r.before}</span><span className={styles.arrow} aria-hidden="true">→</span><b className={`${styles.keep} ${styles.goldText}`}>{r.after}</b></p></div>)}</div>
    <Readings items={c.readings} />
  </Card>;
}
function Cash({ c, wide }: { c: NonNullable<DeepDiveView["cash"]>; wide: boolean }) {
  return <Card title={c.title} subtitle={c.subtitle} wide={wide}>
    {c.stats.length > 0 && <div className={`${styles.cashStats} ${wide ? styles.cashWide : ""}`} style={wide ? { gridTemplateColumns: `repeat(${c.stats.length}, minmax(0, 1fr))` } : undefined}>{c.stats.map(s => <div key={s.label}><span className={styles.label}>{s.label}</span>
      <p><strong className={styles.keep}>{s.value}<small>{s.unit}</small></strong>{s.note && <small className={styles.cashNote}><Text>{s.note}</Text></small>}</p></div>)}</div>}
    <Readings items={c.readings} first={c.stats.length === 0} />
  </Card>;
}
function Branches({ b }: { b: NonNullable<DeepDiveView["branches"]> }) {
  return <section className={`${styles.card} ${styles.wide}`}>
    <div className={styles.branchHead}><h3 className={styles.cardTitle}>{b.title}</h3><span>{b.note}</span></div>
    <div className={styles.branches}>{b.boxes.map(x => <div key={x.key} className={`${styles.box} ${styles[`case_${x.key}`]}`}>
      <p className={styles.boxTitle}>{x.label}</p>
      <p className={styles.boxLabel}>{x.conditionsLabel}</p><ul>{x.conditions.map(cond => <li key={cond}><Text>{cond}</Text></li>)}</ul>
      <p className={styles.boxLabel}>{x.readingLabel}</p><p className={styles.boxReading}><Text>{x.reading}</Text></p>
    </div>)}</div>
  </section>;
}
function Band({ band }: { band: NonNullable<DeepDiveView["band"]> }) {
  return <section className={styles.band}>
    {band.consensus && <div className={styles.bandRow}><b>{band.consensus.title}</b><div className={styles.bandTags} style={{ "--n": Math.min(band.consensus.tags.length, 3) } as CSSProperties}>{band.consensus.tags.map(t => <span key={t.label}><em>{t.label}</em><i className={t.tone === "up" ? styles.tagUp : styles.tagDown}>{t.value}</i></span>)}</div></div>}
    {band.price && <div className={styles.bandRow}><b>{band.price.title}</b><span className={styles.price}><em>{band.price.closeLabel}</em> <span className={styles.keep}>{band.price.close}</span> <i className={band.price.tone === "up" ? styles.tagUp : styles.tagDown}>{band.price.tag}</i></span></div>}
  </section>;
}

/** The whole new 決算の深掘り section (owner-gated until approval: lib/research/deep-dive-access.ts). */
export default function DeepDive({ input, lang }: { input: DeepDiveInput; lang: Lang }) {
  const view = deepDiveView(input, lang);
  // The theme cards two by two; the cycle card before the figure cards, 現金の使い道 last; an odd last card takes the whole width.
  const order: { key: string; node: (wide: boolean) => ReactNode }[] = [
    ...view.themes.filter(t => t.kind !== "stats3").map(t => ({ key: t.title, node: (wide: boolean) => <Theme th={t} wide={wide} /> })),
    ...(view.cycle ? [{ key: "cycle", node: (wide: boolean) => <Cycle c={view.cycle!} wide={wide} /> }] : []),
    ...view.themes.filter(t => t.kind === "stats3").map(t => ({ key: t.title, node: (wide: boolean) => <Theme th={t} wide={wide} /> })),
    ...(view.cash ? [{ key: "cash", node: (wide: boolean) => <Cash c={view.cash!} wide={wide} /> }] : []),
  ];
  return <section className={styles.dive} data-deep-dive="v2">
    <header className={styles.top}>
      <div className={styles.titleRow}><h2>{view.title}</h2><ProTag />{input.auto && <AutoDiveHold ticker={input.ticker} auto={input.auto} lang={lang} />}</div>
      <p className={styles.sub}>{view.sub}</p>
    </header>
    <Conclusion view={view} lang={lang} />
    {(view.growth || view.mix) && <div className={styles.grid}>
      {view.growth && <Growth g={view.growth} />}
      {view.mix && <Mix m={view.mix} />}
    </div>}
    {order.length > 0 && <div className={styles.grid}>{order.map((item, i) => <Fragment key={item.key}>{item.node(i === order.length - 1 && order.length % 2 === 1)}</Fragment>)}</div>}
    {view.branches && <Branches b={view.branches} />}
    {view.band && <Band band={view.band} />}
  </section>;
}

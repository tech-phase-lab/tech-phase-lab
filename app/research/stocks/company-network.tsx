"use client";

import { plainSourceLabel } from "@/lib/research/source-label";
import { useEffect, useMemo, useRef, useState } from "react";
import { isStockMapCompany, layoutCompanyNetwork, networkEdgePath, networkFocus, networkLayers } from "@/lib/research/company-network";
import type { CompanyNetwork, NetworkEdge, NetworkMode, NetworkNode } from "@/lib/research/company-network";
import styles from "./company-network.module.css";

type Props = { graph: CompanyNetwork; lang: "ja" | "en" };
const businessLabels = [
  { ja: "製造装置・材料", en: "Equipment & materials" },
  { ja: "半導体製造", en: "Chip manufacturing" },
  { ja: "メモリー", en: "Memory" },
  { ja: "半導体設計", en: "Chip design" },
  { ja: "光通信・部品", en: "Optics & components" },
  { ja: "電源・通信設備", en: "Power & networking" },
  { ja: "クラウド・AI", en: "Cloud & AI" },
  { ja: "関連企業", en: "Related company" },
  { ja: "関連業種", en: "Related industry" },
];
const label = (node: NetworkNode, lang: "ja" | "en") => lang === "ja" ? node.nameJa ?? node.name : node.name;

export function CompanyNetworkMap({ graph, lang }: Props) {
  const [mode, setMode] = useState<NetworkMode>(graph.root === "NBIS" ? "direct" : "two");
  const [width, setWidth] = useState(640);
  const board = useRef<HTMLDivElement>(null);
  const [flashed, setFlashed] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  function flash(id: string) {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlashed(id);
    flashTimer.current = setTimeout(() => setFlashed(null), 620);
  }
  const byId = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);
  const selected = byId.get(graph.root)!;
  const focus = useMemo(() => networkFocus(graph, selected.id, mode), [graph, selected.id, mode]);
  // Preserve the approved NVDA presentation. Other maps remove cards outside
  // the selected depth instead of leaving hundreds of dimmed cards behind.
  const namedCompetitors = [...focus.competitors].filter(id => isStockMapCompany(byId.get(id)!));
  const visibleNodes = useMemo(() => graph.nodes.filter(node =>
    (node.id === graph.root || isStockMapCompany(node)) &&
    (graph.root === "NVDA" || mode === "all" || focus.distances.has(node.id) || focus.competitors.has(node.id))), [graph, mode, focus]);
  const layout = useMemo(() => layoutCompanyNetwork(visibleNodes, width), [visibleNodes, width]);
  const visibleEdges = focus.visibleEdges.filter(edge => layout.positions[edge.from] && layout.positions[edge.to]);
  const direct = graph.edges.filter(edge => edge.from === selected.id || edge.to === selected.id);
  const relationships = direct.filter(edge => isStockMapCompany(byId.get(edge.from === selected.id ? edge.to : edge.from)!));
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;

  useEffect(() => {
    const element = board.current;
    if (!element) return;
    const measure = () => setWidth(Math.floor(element.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function edgeTone(edge: NetworkEdge) {
    if (edge.kind === "competition") return "competition";
    if (edge.kind !== "supply") return "partner";
    if (edge.to === selected.id) return "upstream";
    if (edge.from === selected.id) return "downstream";
    return "indirect";
  }

  return <section className={styles.network} aria-label={t("企業の連鎖マップ", "Company relationships")}>
    <div className={styles.toolbar}>
      <div className={styles.titleRow}>
        <h3>{t("企業の連鎖マップ", "Company relationships")}</h3>
        <div className={styles.modes} role="group" aria-label={t("線の表示範囲", "Connection depth")}>
          {([["direct", "直接の関係", "Direct"], ["two", "2段先まで", "2 steps"], ["all", "全体", "All"]] as const).map(([value, ja, en]) => <button type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{t(ja, en)}</button>)}
        </div>
      </div>
      <div className={styles.selection}>
        <div className={styles.selectedName} role="status"><strong>{selected.ticker ?? label(selected, lang)}</strong>{selected.ticker && <span>{label(selected, lang)}</span>}</div>
        <span className={styles.count}>{visibleNodes.length}{t("社", " companies")} · {visibleEdges.length}{t("の関係", " connections")}</span>
      </div>
    </div>

    <div className={styles.legend}>
      <span data-tone="upstream">{t("供給・採用元", "Suppliers")}</span><span data-tone="downstream">{t("納入・採用先", "Recipients")}</span><span data-tone="partner">{t("提携・出資・技術対応", "Partners, investment & compatibility")}</span><span data-tone="indirect">{t("さらに先の関係", "Further connections")}</span><span data-tone="competition">{t("競合", "Competitors")}</span>
    </div>
    <div className={styles.competitors} data-topic="competition">
      <h3><span>05</span>{t("競合は？", "Who competes with it?")}</h3>
      {graph.root === "NBIS" && <p>{t("専業GPUクラウドの上場比較はCoreWeave・IREN。AWS・Google Cloud・Azure・Oracle CloudともGPU計算で競合します。Microsoftは容量顧客でもあり、Metaは容量顧客です。", "Listed specialist GPU-cloud comparisons are CoreWeave and IREN. AWS, Google Cloud, Azure and Oracle Cloud also overlap in GPU compute. Microsoft is also a capacity customer; Meta is a capacity customer.")}</p>}
      <div>{namedCompetitors.map(id => {
        const node = byId.get(id)!;
        return <span key={id} className={styles.competitor}>{graph.root === "NVDA" ? node.ticker ?? label(node, lang) : `${label(node, lang)}${node.ticker ? ` (${node.ticker})` : ""}`}</span>;
      })}{namedCompetitors.length === 0 && <span>{t("競合社名は確認中", "Named competitors are under review")}</span>}</div>
    </div>
    <h3 className={styles.mapHeading}><span>06</span>{t("どこと繋がる？", "Who does it work with?")}</h3>
    <div className={styles.board} ref={board} style={{ height: layout.height }} aria-label={t("事業別の企業マップ", "Companies by business area")}>
      {layout.layers.map(layer => <div key={layer.index} className={styles.layer} style={{ top: layer.y }}>{(graph.layerLabels?.[layer.index] ?? networkLayers[layer.index])[lang]}</div>)}
      <svg className={styles.lines} width="100%" height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true" focusable="false">
        {visibleEdges.map((edge, index) => {
          const from = layout.positions[edge.from], to = layout.positions[edge.to];
          const tone = edgeTone(edge);
          return <path key={edge.id} d={networkEdgePath(from, to, index % 4 * 2)} data-tone={tone} data-direct={edge.from === selected.id || edge.to === selected.id} />;
        })}
      </svg>
      {visibleNodes.map(node => {
        const position = layout.positions[node.id];
        const active = node.id === selected.id;
        const distance = focus.distances.get(node.id);
        const relevant = mode === "all" || distance !== undefined || focus.competitors.has(node.id);
        const tone = active ? "selected" : focus.upstream.has(node.id) ? "upstream" : focus.downstream.has(node.id) ? "downstream" : focus.competitors.has(node.id) ? "competition" : distance === 1 ? "partner" : "indirect";
        return <button type="button" key={node.id} className={styles.node} onClick={() => flash(node.id)} data-flashed={flashed === node.id} style={{ left: position.x, top: position.y, width: position.width, height: position.height }} data-symbol={Boolean(node.ticker)} data-tone={tone} data-relevant={relevant} data-competitor={focus.competitors.has(node.id)} aria-current={active ? "true" : undefined} aria-label={label(node, lang)}>
          <strong>{node.ticker ?? label(node, lang)}</strong><span>{node.businessLabel?.[lang] ?? (node.ticker ? label(node, lang) : businessLabels[node.layer][lang])}</span>
        </button>;
      })}
    </div>
    <div className={styles.inspector}>
      <h3>{t(`${selected.ticker ?? selected.name}との関係`, `Connections with ${selected.ticker ?? selected.name}`)}</h3>
      {graph.root === "BE" && <p className={styles.partnerSummary}>{t("パートナー企業：オラクル、AEP、NBIS、Brookfield。ソフトバンクは旧日本合弁。", "Partners: Oracle, AEP, NBIS and Brookfield. SoftBank: former Japan JV.")}</p>}
      <ul>{relationships.map(edge => {
        const other = byId.get(edge.from === selected.id ? edge.to : edge.from)!;
        const evidence = edge.evidence.find(item => item.about === selected.id) ?? edge.evidence[0];
        return <li key={edge.id} data-tone={edgeTone(edge)}>
          <div className={styles.connectionTitle}><strong>{other.ticker ?? label(other, lang)}</strong><small>{graph.root === "NBIS" && ["Anthropic", "OpenAI"].includes(other.id) ? t("技術対応", "Compatibility") : graph.root === "IREN" && other.id === "Anthropic" ? t("顧客・契約報道", "Reported customer") : edge.kind === "supply" ? (edge.to === selected.id ? t("供給・採用元", "Supplier") : t("納入・採用先", "Recipient")) : edge.kind === "competition" ? t("競合", "Competitor") : edge.kind === "investment" ? t("出資", "Investment") : t("提携・連携", "Collaboration")}</small></div>
          <p className={styles.relationshipText}>{other.businessLabel?.[lang] ?? (other.ticker ? label(other, lang) : businessLabels[other.layer][lang])}</p>
          <details className={styles.relationshipDetails}><summary>{t("関係の詳細", "Relationship details")}</summary><p className={styles.relationshipText}>{evidence.about !== selected.id && <span>{byId.get(evidence.about)?.name ?? evidence.about}: </span>}{evidence.label[lang]}</p></details>
        </li>;
      })}</ul>
      <details className={styles.evidence}><summary>{t("関係の出典", "Relationship sources")}</summary>
        {relationships.map(edge => <div key={edge.id}>{edge.evidence.map((evidence, index) => <div key={index}>
          <span>{byId.get(edge.from)?.name} / {byId.get(edge.to)?.name} · {evidence.reviewedOn}</span>
          {evidence.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{plainSourceLabel(source.label, source.url)}</a>)}
        </div>)}</div>)}
      </details>
    </div>
    <p className={styles.footnote}>{t("線は公表された関係を示します。", "Lines show disclosed relationships.")}</p>
  </section>;
}

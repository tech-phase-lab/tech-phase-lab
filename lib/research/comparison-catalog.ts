import providers from "./providers.json" with { type: "json" };
import type { ComparisonCompany } from "./comparison";
const groups: Record<string, string> = { MU: "memory", SKHY: "memory", SNDK: "nand", NVDA: "compute", AMD: "compute", ARM: "ip", AVGO: "diversified-chips", TSM: "foundry", ASML: "equipment", MRVL: "connectivity", CRDO: "connectivity", ANET: "networking", NBIS: "cloud", CRWV: "cloud", VRT: "cooling", GEV: "generation", BE: "fuel-cell", DELL: "servers", LITE: "optical", ALAB: "connectivity", PLTR: "software", MSFT: "diversified-platform", GOOGL: "advertising-platform", ORCL: "enterprise-cloud",
  // Dec 8: software, semiconductor equipment and the large platforms, and the comparison-only names below.
  CRWD: "software", PANW: "software", NOW: "software", SNOW: "software", CRM: "software", ADBE: "software", NET: "software", DDOG: "software",
  AMAT: "equipment", LRCX: "equipment", KLAC: "equipment", META: "platform", AMZN: "platform", AAPL: "platform",
  SMCI: "servers", CIEN: "networking", WDC: "storage", STX: "storage", SNPS: "eda", CDNS: "eda", TXN: "analog", ADI: "analog" };
const cautions: Record<string, [string, string]> = {
  memory: ["メモリ価格と需給の循環、HBM構成比、設備投資を確認。好況期の利益だけで割安とは判断しません。", "Check memory pricing cycles, HBM mix and capex. Peak-cycle earnings do not establish value."],
  cloud: ["契約額・ARRと売上実績は別物です。稼働率、設備投資、資金調達と希薄化を確認します。", "Contracts and ARR are not realized revenue. Check utilization, capex, funding and dilution."],
  compute: ["顧客の設備投資、輸出規制、競争と製品構成の変化を確認します。", "Watch customer capital spending, export controls, competition, and changes in the product mix."],
  software: ["ARRや受注残は売上実績と別物です。株式報酬、解約率、調整後利益の定義を確認します。", "ARR and backlog are not revenue. Check stock-based pay, churn and how adjusted profit is defined."],
  equipment: ["顧客の設備投資の循環、中国向け比率と輸出規制、受注と出荷の時期のずれを確認します。", "Check customer capex cycles, China exposure, export controls and order-to-shipment timing."],
  platform: ["事業ごとに収益性が大きく異なります。部門別利益、設備投資、規制と訴訟を確認します。", "Profitability differs widely by business. Check segment profit, capex, regulation and litigation."],
};
/** Dec 8: companies offered in the comparison's suggestions only. They are not added to providers.json, which is the research monitor's
 *  roster (news and earnings collection, X, push): the comparison itself reads any SEC-listed company. */
const comparisonOnly: { ticker: string; name: string }[] = [
  { ticker: "SMCI", name: "Super Micro Computer" }, { ticker: "CIEN", name: "Ciena" }, { ticker: "WDC", name: "Western Digital" },
  { ticker: "SNPS", name: "Synopsys" }, { ticker: "CDNS", name: "Cadence Design Systems" }, { ticker: "NET", name: "Cloudflare" },
  { ticker: "DDOG", name: "Datadog" }, { ticker: "APP", name: "AppLovin" }, { ticker: "TXN", name: "Texas Instruments" },
  { ticker: "ADI", name: "Analog Devices" },
];
// Dec 18: companies collected for the Research Note only (scope "notes") are not suggested on that account.
const catalogProviders = providers.filter(p => (p as { scope?: string }).scope !== "notes");
export const comparisonCatalog: ComparisonCompany[] = [...catalogProviders, ...comparisonOnly.filter(c => !catalogProviders.some(p => p.ticker === c.ticker))].map(p => {
  const peer = groups[p.ticker] || p.ticker;
  const [ja, en] = cautions[peer] || ["買収・売却、為替、一時損益、顧客集中、株式報酬の影響は原資料で追加確認が必要です。", "Review acquisitions, disposals, FX, one-offs, customer concentration and stock-based compensation in the filings."];
  return { ticker: p.ticker, name: p.name, peer, caution: { ja, en } };
});

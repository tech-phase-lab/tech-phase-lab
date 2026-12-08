"use client";
import { chainNonUsNames, type ChainMapData } from "@/lib/research/chain-map-core";
import sample from "@/lib/research/pro-experience-samples/relation-map-nvda.json";
import { StockChainMap } from "../../stocks/stock-chain-map";

// audit-fixes-1208 B6: SK hynix by name, not 「SKHY」 (worked out once, so the map's data stays the same object between renders).
const data = chainNonUsNames(sample.data as ChainMapData);

/** The real NVDA relationship map, from its saved copy: tapping a company opens its card, as on the PRO screen.
 * The map already shows the rivals, so the sample leaves out 「05 競合は？」 and the map heading takes 05 (owner, Nov 23). */
export default function RelationMapSample({ lang }: { lang: "ja" | "en" }) {
  return <StockChainMap data={data} lang={lang} sample />;
}

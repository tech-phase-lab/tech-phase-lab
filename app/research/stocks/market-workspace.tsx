"use client";
import type { ReactNode } from "react";
import type { CompanyIntroduction } from "@/lib/research/company-introductions";
import type { CompanyNetwork } from "@/lib/research/company-network";
import { CompanyIntroductionPanel } from "./company-introduction";
import { CompanyNetworkMap } from "./chain-map";
import { MergedSources } from "./source-list";
import QuoteCard from "../price/quote-card";
import QuoteDetail from "../price/quote-detail";
import { useDesktopTable } from "../watchlist/desktop-table";
import { shortName, type CardQuote } from "../price/use-market";
import { isEtf } from "@/lib/research/etf";
import styles from "./market-workspace.module.css";

type MarketWorkspaceProps = {
  ticker: string;
  exchange: string;
  name: string;
  lang: "ja" | "en";
  favoriteControl?: ReactNode;
  network?: CompanyNetwork | null;
  introduction?: CompanyIntroduction | null;
  /** 「15:16 時点」 / "As of 15:16", small at the right end of the card's credit row (stock search, owner Nov 25; one row, owner Dec 8). */
  asOf?: ReactNode;
  /** The chosen result row's quote (stock search, speed Dec 10): the phone card shows it at once while its own read runs. */
  seed?: { quote: CardQuote; at: number } | null;
};

export function MarketWorkspace({ ticker, name, lang, introduction, network, asOf, seed = null }: MarketWorkspaceProps) {
  // PC (1024px+, owner's sample 2, Nov 29): the same price board as the stock page (price and chart, alert and figures); phones keep the card.
  const desktop = useDesktopTable();
  // An ETF (owner, Nov 30): no company profile or relationship map under the price, which a fund never has (lib/research/etf.ts).
  const etf = isEtf(ticker, name);
  // The stock search footer below carries the one note, so neither the profile nor the map repeats it (owner, Nov 25).
  const below = <>
    {!etf && introduction && <CompanyIntroductionPanel introduction={introduction} network={network} lang={lang} note={false} />}
    {!etf && !introduction && network && <MergedSources lang={lang} gatedRoot={network.chained ? network.root : undefined}><CompanyNetworkMap key={network.root} graph={network} lang={lang} /></MergedSources>}
  </>;
  if (desktop) return <section className={styles.workspace} aria-label={`${name} ${ticker}`}>
    <div className={styles.boardSlot}><QuoteDetail ticker={ticker} from="search" title={shortName(name, ticker)} embedded /></div>
    {below}
  </section>;
  // Phones (owner, Dec 14: 「株価ボード自体は独立でいいんじゃないか？」): the price board stands on the page as its own card, outside the frame of
  // the company introduction below it, whose border ran along the board's own (and its gold corners) at the top.
  return <>
    <div className={styles.boardAlone}><QuoteCard ticker={ticker} variant="dial" from="search" name={name} star asOf={asOf} seed={seed} /></div>
    {!etf && (introduction || network) && <section className={styles.workspace} aria-label={`${name} ${ticker}`}>{below}</section>}
  </>;
}

import list from "./us-listed-tickers.json" with { type: "json" };

/** U.S.-listed symbols (Nasdaq, NYSE, Cboe, TXSE and OTC), from the SEC's company_tickers_exchange.json (see the file's `retrieved` date), with a
 * class written with a dot ("BRK.B") as the relationship maps write it. Read on the server only: the relationship map uses it to tell a real ticker
 * from the map's own id for a private company (owner, Nov 29: 「ACTIII」 is Act III Holdings). A symbol listed after the snapshot is shown by name
 * until the list is refreshed, which is never wrong, only less short. */
const LISTED = new Set<string>(list.tickers);
export const isUsListedTicker = (symbol: string) => LISTED.has(symbol.toUpperCase().replace(/-/g, "."));

/** US-stock portfolio arithmetic. Pure: no network, no storage. Money is kept as plain numbers; rounding happens only when shown. */
export type Holding = {
  ticker: string;
  name?: string;
  shares: number;
  /** Average acquisition price in US dollars (what the broker screen shows). Absent on a lot whose screen showed its cost in yen only. */
  avgCostUsd?: number;
  /** Average acquisition price in yen, on a lot whose broker screen showed the cost in yen only (SBI 口座管理). No dollar cost is made from it:
   * today's rate would give a wrong-signed dollar gain (Dec 9: $100 bought at 120 = 12,000円, now $90 at 150 → "cost" $80, +$10 for a $10
   * loss). Such a lot shows its gain in yen only: price × shares × today's USD/JPY − this × shares. */
  avgCostJpy?: number;
  /** JPY per USD when it was bought, if the screen showed the yen cost too (cost in yen / cost in dollars). */
  avgCostFx?: number;
  /** The day it was bought (YYYY-MM-DD, U.S. Eastern trading day). Without a yen rate, the yen gain uses the USD/JPY close of this day
   * (lib/portfolio/fx-history.ts); the screen asks for it, defaulting to today, whenever there is no rate. */
  boughtOn?: string;
  /** The broker this lot was read from (or 手入力). One lot per broker and ticker. */
  source?: string;
  /** The day this lot was last checked against stock splits (YYYY-MM-DD). Splits after it are applied once, then this moves to today. */
  checkedAt?: string;
  /** 2: written by the split-aware screen (from Nov 21 2026): `checkedAt` is an ET day and the numbers are on that day's basis. A lot without
   * it was last written by the old screen, which could apply a split the wrong way round (lib/portfolio/splits.ts). */
  basis?: 2;
  /** The latest split date the reader has confirmed this lot's numbers against (an ambiguous lot, answered once). */
  confirmedSplit?: string;
};
export type Quote = { ticker: string; close: number; asOf: string };
export type Breakdown = { source: string; shares: number };
export type Merged = Holding & { breakdown?: Breakdown[] };
export type Row = {
  breakdown?: Breakdown[];
  ticker: string; name?: string; shares: number; avgCostUsd?: number; avgCostFx?: number;
  /** Set (and avgCostUsd absent) on a yen-cost row: its gain is given in yen only (gainUsd and gainPct are null). */
  avgCostJpy?: number;
  price: number | null; asOf: string | null;
  /** null on a row without a dollar cost (a yen-cost row). */
  costUsd: number | null; valueUsd: number | null; gainUsd: number | null; gainPct: number | null;
  valueJpy: number | null; gainJpy: number | null;
};
/** The dollar cost and gain cover only the rows with a dollar cost: a yen-cost row is never added into a dollar gain (its yen gain is in
 * gainJpy, with every other row's yen gain). The total value covers every row (price × shares needs no cost). */
export type Totals = {
  costUsd: number; valueUsd: number | null; gainUsd: number | null; gainPct: number | null;
  valueJpy: number | null; gainJpy: number | null;
  /** How many rows had no price yet; the totals are only given when every row has one. */
  missingPrices: number;
};

export function valueHoldings(holdings: readonly Merged[], quotes: Readonly<Record<string, Quote | undefined>>, usdJpy: number | null): { rows: Row[]; totals: Totals } {
  const rows: Row[] = holdings.map(h => {
    const quote = quotes[h.ticker];
    const costUsd = h.avgCostUsd === undefined ? null : h.shares * h.avgCostUsd;
    const price = quote && Number.isFinite(quote.close) && quote.close > 0 ? quote.close : null;
    const valueUsd = price === null ? null : h.shares * price;
    const gainUsd = valueUsd === null || costUsd === null ? null : valueUsd - costUsd;
    const valueJpy = valueUsd === null || usdJpy === null ? null : valueUsd * usdJpy;
    // Yen gain needs the rate at the time of purchase, or the yen cost itself (a yen-cost row); without either it is not guessed.
    const gainJpy = valueJpy === null ? null
      : costUsd === null ? (h.avgCostJpy !== undefined ? valueJpy - h.shares * h.avgCostJpy : null)
      : h.avgCostFx !== undefined ? valueJpy - costUsd * h.avgCostFx : null;
    return { breakdown: h.breakdown, ticker: h.ticker, name: h.name, shares: h.shares, ...(h.avgCostUsd !== undefined ? { avgCostUsd: h.avgCostUsd } : {}), avgCostFx: h.avgCostFx,
      ...(h.avgCostUsd === undefined && h.avgCostJpy !== undefined ? { avgCostJpy: h.avgCostJpy } : {}),
      price, asOf: quote?.asOf ?? null, costUsd, valueUsd, gainUsd, gainPct: gainUsd === null || costUsd === null || costUsd <= 0 ? null : gainUsd / costUsd * 100, valueJpy, gainJpy };
  });
  const dollarRows = rows.filter(row => row.costUsd !== null);
  const costUsd = dollarRows.reduce((sum, row) => sum + row.costUsd!, 0);
  const missingPrices = rows.filter(row => row.valueUsd === null).length;
  const complete = missingPrices === 0 && rows.length > 0;
  const valueUsd = complete ? rows.reduce((sum, row) => sum + row.valueUsd!, 0) : null;
  // Only the rows with a dollar cost: a yen-cost row has no dollar gain to add (owner pack 12/9 B).
  const gainUsd = complete && dollarRows.length > 0 ? dollarRows.reduce((sum, row) => sum + row.valueUsd!, 0) - costUsd : null;
  const valueJpy = complete && usdJpy !== null ? valueUsd! * usdJpy : null;
  const gainJpy = complete && rows.every(row => row.gainJpy !== null) ? rows.reduce((sum, row) => sum + row.gainJpy!, 0) : null;
  return { rows, totals: { costUsd, valueUsd, gainUsd, gainPct: gainUsd === null || costUsd <= 0 ? null : gainUsd / costUsd * 100, valueJpy, gainJpy, missingPrices } };
}

/** A yen-cost holding's gain as shown on its card (owner pack 12/9 B): 「＋1,500円」 / 「−1,500円」, in English "+¥1,500". */
export function yenGain(n: number, ja: boolean): string {
  const amount = Math.round(Math.abs(n)).toLocaleString("ja-JP"), rounded = Math.round(n);
  return ja ? `${rounded > 0 ? "＋" : rounded < 0 ? "−" : ""}${amount}円` : `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}¥${amount}`;
}

/** Share of each position in the total value (percent), for the allocation bar. Rows without a price are left out. */
export function weights(rows: readonly Row[]): { ticker: string; percent: number }[] {
  const total = rows.reduce((sum, row) => sum + (row.valueUsd ?? 0), 0);
  if (total <= 0) return [];
  return rows.filter(row => row.valueUsd !== null).map(row => ({ ticker: row.ticker, percent: row.valueUsd! / total * 100 })).sort((a, b) => b.percent - a.percent);
}

/** One row per ticker for the list: shares add up, the average cost is weighted by shares. The yen rate is weighted by cost
 * so the yen cost stays exact; it is only given when every lot has one. The breakdown is given only when 2 or more brokers hold it.
 * Lots with a yen cost only give a yen average cost; a dollar lot of the same ticker then counts in yen at its rate at purchase (no yen
 * cost when it has none). A dollar average is never made from a yen cost. */
export function aggregate(lots: readonly Holding[]): Merged[] {
  const groups = new Map<string, Holding[]>();
  for (const lot of lots) groups.set(lot.ticker, [...(groups.get(lot.ticker) ?? []), lot]);
  return [...groups.values()].map(group => {
    const shares = group.reduce((sum, lot) => sum + lot.shares, 0);
    const name = group.find(lot => lot.name)?.name;
    const sources = group.map(lot => ({ source: lot.source ?? "その他", shares: lot.shares }));
    const head = { ticker: group[0].ticker, ...(name ? { name } : {}), shares };
    const tail = sources.length > 1 ? { breakdown: sources } : {};
    if (group.some(lot => lot.avgCostUsd === undefined)) {
      const yenCost = (lot: Holding) => lot.avgCostUsd === undefined ? lot.avgCostJpy : lot.avgCostFx === undefined ? undefined : lot.avgCostUsd * lot.avgCostFx;
      const known = group.every(lot => yenCost(lot) !== undefined);
      return { ...head, ...(known ? { avgCostJpy: group.reduce((sum, lot) => sum + lot.shares * yenCost(lot)!, 0) / shares } : {}), ...tail };
    }
    const cost = group.reduce((sum, lot) => sum + lot.shares * lot.avgCostUsd!, 0);
    const fxKnown = group.every(lot => lot.avgCostFx !== undefined);
    const fx = fxKnown ? group.reduce((sum, lot) => sum + lot.shares * lot.avgCostUsd! * lot.avgCostFx!, 0) / cost : undefined;
    return { ...head, avgCostUsd: cost / shares, ...(fx !== undefined ? { avgCostFx: fx } : {}), ...tail };
  });
}

/** Reading a broker again replaces that broker's lots only; every other broker is left alone. */
export function replaceSource(existing: readonly Holding[], source: string, incoming: readonly Holding[]): Holding[] {
  return [...existing.filter(lot => (lot.source ?? "その他") !== source), ...incoming.map(lot => ({ ...lot, source }))];
}

export type Status = "new" | "update" | "same";
/** How a row read from a broker compares with what is already saved for that broker. */
export function statusOf(existing: readonly Holding[], source: string, row: Holding): Status {
  const saved = existing.find(lot => (lot.source ?? "その他") === source && lot.ticker === row.ticker);
  if (!saved) return "new";
  const close = (a: number | undefined, b: number | undefined) => a === b || (a !== undefined && b !== undefined && Math.abs(a - b) < 1e-9);
  return close(saved.shares, row.shares) && close(saved.avgCostUsd, row.avgCostUsd) && close(saved.avgCostJpy, row.avgCostJpy) && close(saved.avgCostFx, row.avgCostFx) ? "same" : "update";
}

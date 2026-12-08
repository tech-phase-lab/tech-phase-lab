/** audit-fixes-1208 B6: symbols the site uses for companies that are not U.S. tickers (SK hynix trades in Seoul only). Screens show the
 * company's name instead of the symbol: 「SKハイニックス」 / "SK hynix". */
const NON_US_NAMES: Readonly<Record<string, { ja: string; en: string }>> = Object.freeze({ SKHY: { ja: "SKハイニックス", en: "SK hynix" } });

export const nonUsName = (ticker: string | undefined, ja: boolean): string | null => {
  const names = ticker ? NON_US_NAMES[ticker] : undefined;
  return names ? (ja ? names.ja : names.en) : null;
};

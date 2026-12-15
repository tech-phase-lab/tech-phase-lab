import type { MacroQuote, MacroSource } from "./macro.ts";

/** The sources named under 原油・米国債 (owner, Dec 14: one short line, 「出典：米財務省・Twelve Data」). A source line must be correct, so it
 * names the sources of the values actually shown: FRED appears when a value came from the FRED fallback, and a source with no value shown is
 * left out. Before any value is shown (loading, or nothing read) the usual pair stands. Order: 米財務省, Twelve Data, FRED. */
export function macroSources(quotes: MacroQuote[] | null): MacroSource[] {
  const used = new Set((quotes ?? []).filter(quote => quote.value !== undefined).map(quote => quote.source ?? "fred"));
  if (!used.size) return ["treasury", "board"];
  return (["treasury", "board", "fred"] as const).filter(source => used.has(source));
}

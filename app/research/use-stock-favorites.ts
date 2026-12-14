"use client";

import { toggleFavoriteStock } from "@/lib/research/favorites";
import { setFavoriteListMembership, watchlistSlots } from "@/lib/research/favorite-lists";
import { useFavoriteLists } from "./watchlist/use-favorite-lists";
import { useIdentitySignedIn } from "./identity-provider";
import { announceFirstStar } from "./first-star-prompt";

// Stock-page stars use the first list, including its account-scoped sync/journal.
// Other lists and price-alert settings must remain untouched.
export function useStockFavorites() {
  const { lists, alerts, update, error, status, ready, editable, retry } = useFavoriteLists();
  const primary = lists.find(list => list.id === "default") ?? lists[0];
  const signedIn = useIdentitySignedIn();
  // The first ★ a signed-out visitor taps opens the once-per-device sign-in note (owner, Nov 29).
  const noteAdded = (saved: boolean, adding: boolean) => { if (saved && adding && signedIn === false) announceFirstStar(); return saved; };
  function toggle(ticker: string, name?: string) {
    if (!ready || !editable || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) return false;
    const adding = !primary?.tickers.includes(ticker);
    return noteAdded(update(current => {
      const lists = current.lists.map(list => list.id === "default"
        ? { ...list, tickers: toggleFavoriteStock(list.tickers, ticker) } : list);
      const added = !current.lists.find(list => list.id === "default")?.tickers.includes(ticker)
        && lists.find(list => list.id === "default")?.tickers.includes(ticker);
      const companyName = name?.trim().slice(0, 160);
      return { ...current, lists,
        names: added && companyName ? { ...current.names, [ticker]: companyName } : current.names,
      };
    }), adding);
  }
  function setMembership(listId: string, ticker: string, included: boolean, name?: string) {
    if (!ready || !editable) return false;
    const adding = included && !lists.some(list => list.tickers.includes(ticker));
    return noteAdded(update(current => setFavoriteListMembership(current, listId, ticker, included, name)), adding);
  }
  return { favorites: ready ? primary.tickers : [], toggle,
    lists: ready ? watchlistSlots(lists) : [], setMembership, status, retry,
    error: error || status === "error" || status === "conflict", editable: ready && editable,
    // The stock page's price-alert sheet (owner, Dec 14: it opened in two steps): the same lists, read with the page, so the sheet's first frame
    // already has the saved alert. `update` is the whole document's; the sheet changes only `alerts`.
    alertLists: { alerts: alerts ?? [], update, editable, ready } };
}

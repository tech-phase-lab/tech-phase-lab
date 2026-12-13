"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { favoriteStocksKey } from "@/lib/research/favorites";
import { deviceFavoritesMissing, favoriteListsKey, mergeDeviceFavorites, parseFavoriteLists, type FavoriteLists } from "@/lib/research/favorite-lists";
import { useIdentityRefresh, useIdentitySignedIn } from "../identity-provider";
import { createFavoriteSync, favoriteDisplayDocument, type CloudFavorites, type FavoriteSyncStatus } from "@/lib/research/favorite-sync";
import { saveWatchlistLists, useSignInHint, useWatchlistSnapshot } from "./use-watchlist-snapshot";
import { takeWarmFavorites } from "@/lib/research/watchlist-warm";
import { boundedHandoff } from "@/lib/research/quote-startup";
const eventName = "tech-phase:favorite-lists";
const MERGED_KEY = "tech-phase:favorite-lists-merged:v1";
function snapshot() {
  try { return JSON.stringify([localStorage.getItem(favoriteListsKey), localStorage.getItem(favoriteStocksKey)]); }
  catch { return "[null,null]"; }
}
function subscribe(notify: () => void) {
  const storage = (event: StorageEvent) => { if (!event.key || [favoriteListsKey, favoriteStocksKey].includes(event.key)) notify(); };
  window.addEventListener("storage", storage);
  window.addEventListener(eventName, notify);
  window.addEventListener("tech-phase:favorite-stocks", notify);
  return () => { window.removeEventListener("storage", storage); window.removeEventListener(eventName, notify); window.removeEventListener("tech-phase:favorite-stocks", notify); };
}
/** The server and the hydrating page cannot read this device's storage: "" until the browser's own copy is read (`read: false`). */
function useLocalFavoriteLists() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "");
  const state = useMemo(() => { const [lists, legacy] = JSON.parse(raw || "[null,null]"); return parseFavoriteLists(lists, legacy); }, [raw]);
  const [error, setError] = useState(false);
  function update(change: (current: FavoriteLists) => FavoriteLists) {
    try {
      const [rawLists, legacy] = JSON.parse(snapshot());
      const next = change(parseFavoriteLists(rawLists, legacy));
      const nextRaw = JSON.stringify(next);
      // Write the custom lists first; retain the previous snapshot if the legacy
      // key fails so existing favorites are not silently lost on quota errors.
      localStorage.setItem(favoriteListsKey, nextRaw);
      try { localStorage.setItem(favoriteStocksKey, JSON.stringify(next.lists[0].tickers)); }
      catch (error) { if (rawLists === null) localStorage.removeItem(favoriteListsKey); else localStorage.setItem(favoriteListsKey, rawLists); throw error; }
      window.dispatchEvent(new Event(eventName));
      window.dispatchEvent(new Event("tech-phase:favorite-stocks"));
      setError(false); return true;
    } catch { setError(true); return false; }
  }
  return { ...state, update, error, read: raw !== "" };
}

/** `early` (the watchlist, owner Nov 25: rows at once): while the identity SDK and the saved lists are still loading, show this device's lists
 * when the browser is signed out, or the lists this device last showed for the same sign-in (use-watchlist-snapshot.ts). Nothing can be
 * edited until the real answer arrives. */
export function useFavoriteLists({ early = false }: { early?: boolean } = {}) {
  const local = useLocalFavoriteLists();
  const signedIn = useIdentitySignedIn();
  const [syncedCloud, setCloud] = useState<CloudFavorites | null>(null);
  const [syncStatus, setStatus] = useState<FavoriteSyncStatus>("loading");
  // Signed out: this device's lists, without asking the server (which would only answer 401).
  const cloud = signedIn === true ? syncedCloud : null;
  const status: FavoriteSyncStatus = signedIn === true ? syncStatus : signedIn === false ? "guest" : "loading";
  const sync = useRef<ReturnType<typeof createFavoriteSync> | null>(null);
  // Renew the identity session before asking the server, as the other member screens do. After a long idle the
  // session cookie can be stale while the page still shows the signed-in header: a 401 then made the list fall
  // back to this device's copy until the owner changed screens (owner, Oct 20).
  const refreshIdentity = useIdentityRefresh();
  const identity = useRef(refreshIdentity);
  useEffect(() => { identity.current = refreshIdentity; }, [refreshIdentity]);
  useEffect(() => {
    if (signedIn !== true) return;
    const request = (init?: { body: string }) => fetch("/api/research/favorites", {
      method: init ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(12000),
      ...(init ? { headers: { "Content-Type": "application/json" }, body: init.body } : {}),
    });
    const controller = createFavoriteSync(async init => {
      // The lists read when a watchlist link was touched (lib/research/watchlist-warm.ts), once; a refused read is asked again below.
      const warm = early && !init ? takeWarmFavorites() : null;
      if (warm) {
        // At most HANDOFF_WAIT_MS: a handed-over read that never answers is asked again below (watchlist-toolbar-1214).
        try { const reply = await boundedHandoff(warm); if (reply.status !== 401) return { ok: reply.ok, status: reply.status, json: async () => reply.body }; } catch { /* asked again below */ }
      }
      try { await identity.current(); } catch { /* identity not ready: the server decides */ }
      const first = await request(init);
      if (first.status !== 401) return first;
      try { await identity.current(true); } catch { return first; }
      return request(init);
    }, (next, state) => { setCloud(next); setStatus(state); }, {
      // Account-scoped and tab-local: never mix with signed-out favorites or
      // another tab's pending changes. Survives navigation and reload in this tab.
      load: account => sessionStorage.getItem(`tech-phase:favorite-pending:${account}`),
      save: (account, value) => sessionStorage.setItem(`tech-phase:favorite-pending:${account}`, value),
      clear: account => sessionStorage.removeItem(`tech-phase:favorite-pending:${account}`),
    });
    sync.current = controller;
    void controller.refresh();
    const visible = () => { if (document.visibilityState === "visible") void controller.refresh(); };
    const online = () => { void controller.retry(); };
    const timer = setInterval(visible, 30000);
    const protect = (event: BeforeUnloadEvent) => { if (controller.hasPending()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", protect);
    window.addEventListener("focus", visible);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.dispose(); sync.current = null; clearInterval(timer);
      window.removeEventListener("beforeunload", protect); window.removeEventListener("focus", visible);
      window.removeEventListener("online", online); document.removeEventListener("visibilitychange", visible);
    };
  }, [signedIn, early]);
  function update(change: (state: FavoriteLists) => FavoriteLists) {
    return status === "guest" ? local.update(change) : sync.current?.update(change) ?? false;
  }
  // Signing in keeps this device's watchlist (owner, Nov 29): once the account's lists have loaded, the stocks saved on this device that the
  // account lacks are added to them (lib/research/favorite-lists.ts mergeDeviceFavorites). The device copy itself is never cleared. The same
  // device lists are merged once, so a stock later removed on the account is not brought back; the merge is a union, so a repeat is harmless.
  const deviceKey = JSON.stringify([local.lists, local.names, local.alerts ?? []]);
  useEffect(() => {
    if (signedIn !== true || syncStatus !== "synced" || !syncedCloud || !sync.current) return;
    if (!local.lists.some(list => list.tickers.length) || !deviceFavoritesMissing(syncedCloud.document, local)) return;
    try { if (localStorage.getItem(MERGED_KEY) === deviceKey) return; localStorage.setItem(MERGED_KEY, deviceKey); } catch { return; }
    sync.current.update(current => mergeDeviceFavorites(current, local));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deviceKey stands for `local`
  }, [signedIn, syncStatus, syncedCloud, deviceKey]);
  const hint = useSignInHint();
  const snapshot = useWatchlistSnapshot();
  useEffect(() => {
    if (!early) return;
    if (signedIn === true && syncedCloud && hint && hint !== "out") saveWatchlistLists(hint, syncedCloud.document);
    else if (signedIn === false) saveWatchlistLists(null, null);
  }, [early, signedIn, syncedCloud, hint]);
  const earlyLists = early && status === "loading" ? (hint === "out" ? local : hint && snapshot.owner === hint ? snapshot.lists : null) : null;
  // A visitor known from the first HTML (identity-provider.tsx `visitor`) is a guest before this device's lists can be read: the page keeps
  // its loading rows until then instead of drawing an empty watchlist for a moment (owner, Dec 8: pages that switch while opening).
  const displayed = status === "guest" && !local.read ? null : favoriteDisplayDocument(cloud, status, local) ?? earlyLists;
  return { ...(displayed ?? { lists: [{ id: "default", name: "", tickers: [] }], names: {}, alerts: [] }), ready: displayed !== null, update, error: status === "guest" && local.error, status,
    retry: () => { void sync.current?.retry(); },
    discardPending: () => { void sync.current?.discardPending(); },
    canImport: !!cloud && cloud.revision === 0 && local.lists.some(item => item.tickers.length),
    importLocal: () => update(() => ({ lists: local.lists, names: local.names, alerts: local.alerts })),
    editable: status === "guest" || !!cloud && status !== "conflict" };
}

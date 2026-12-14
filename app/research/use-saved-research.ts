"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { parseAnnotations, type Annotation } from '@/lib/research/annotations';
import { parseSavedIds } from '@/lib/research/saved-collection';
import { emptySavedDocument, hasBrowserResearch, importBrowserResearch, notebookKey, stampIds, validateSavedDocument, type SavedDocument, type StampId } from '@/lib/research/saved-document';
import { createSavedSync, type SavedCloud, type SavedStatus } from '@/lib/research/saved-sync';
import { useIdentitySignedIn } from './identity-provider';
import { signInHint } from '@/lib/research/watchlist-snapshot';
import { parseSavedView, savedViewKey, serializeSavedView } from '@/lib/research/saved-view-cache';
const savedKey = 'tech-phase:research-saved:v1';
const inkPrefix = 'tech-phase:annotations:v1:';
// This browser's stamps (signed out); signed in they live in the account document like the marks.
const stampKey = 'tech-phase:research-stamps:v1';
const changed = 'tech-phase:research-saved';
function localSnapshot() {
  try {
    const keys = Object.keys(localStorage).filter(k => k.startsWith(inkPrefix)).sort();
    return JSON.stringify([localStorage.getItem(savedKey), keys.map(k => [k.slice(inkPrefix.length), localStorage.getItem(k)]), localStorage.getItem(stampKey)]);
  } catch { return '[null,[],null]'; }
}
function parseStamps(raw: string | null | undefined): Record<string, StampId[]> {
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const kept: Record<string, StampId[]> = {};
    for (const [id, list] of Object.entries(value)) if (Array.isArray(list)) { const clean = stampIds.filter(item => list.includes(item)); if (clean.length && id.length <= 300) kept[id] = clean; }
    return kept;
  } catch { return {}; }
}
function subscribe(callback: () => void) {
  const events = ['storage', changed, 'tech-phase:annotations-changed'];
  events.forEach(e => window.addEventListener(e, callback));
  return () => events.forEach(e => window.removeEventListener(e, callback));
}
// リサーチノート (speed, Dec 9): a signed-in member's saved research was asked for only once the identity SDK had loaded, so the page waited
// for the two one after the other (the sample note of an empty notebook appeared about 0.7 s after the page). A browser whose own sign-in
// cookie says it is signed in starts that read as soon as this code arrives; the first read of the sync takes it over. Only a successful
// answer is used (a stale sign-in answers 401 and is simply asked again), and only within a few seconds; nothing is shown before it.
const EARLY_READ_MS = 15_000;
// Dec 14 (owner: 「同期できませんでした」 for about 20 s): a read waited 12 s, and a failed early read was asked again for another 12 s.
// The server gives up on the monitor after 6 s (app/api/research/saved/route.ts), so 9 s is enough; a failed answer is not asked again
// at once (only a stale sign-in's 401 is), and an error is retried every few seconds instead of every 30.
const READ_TIMEOUT_MS = 9_000;
const ERROR_RETRY_MS = 5_000;
let early: { at: number; reply: Promise<Response> } | null = null;
function startEarlyRead() {
  if (typeof window === 'undefined' || early) return;
  let hint: string | null = null;
  try { hint = signInHint(document.cookie); } catch { return; }
  if (!hint || hint === 'out') return;
  const reply = fetch('/api/research/saved', { cache: 'no-store', signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  reply.catch(() => { /* asked again by the sync */ });
  early = { at: Date.now(), reply };
}
function takeEarlyRead() {
  const kept = early; early = null;
  return kept && Date.now() - kept.at < EARLY_READ_MS ? kept.reply : null;
}
startEarlyRead();
export function useSavedResearch() {
  const raw = useSyncExternalStore(subscribe, localSnapshot, () => '[null,[],null]');
  const local = useMemo((): SavedDocument => {
    const [saved, entries, stamps] = JSON.parse(raw) as [string, [string, string][], string | null];
    const parsed = parseStamps(stamps);
    return { saved: parseSavedIds(saved), notebooks: Object.fromEntries(entries.map(([k, v]) => [k, parseAnnotations(v)])), ...(Object.keys(parsed).length ? { stamps: parsed } : {}) };
  }, [raw]);
  const signedIn = useIdentitySignedIn();
  const [syncedCloud, setCloud] = useState<SavedCloud | null>(null);
  const [syncStatus, setStatus] = useState<SavedStatus>('loading');
  // Signed out: this browser's saved research, without asking the server (which would only answer 401).
  const cloud = signedIn === true ? syncedCloud : null;
  const status: SavedStatus = signedIn === true ? syncStatus : signedIn === false ? 'guest' : 'loading';
  const sync = useRef<ReturnType<typeof createSavedSync> | null>(null);
  const importKey = cloud ? `tech-phase:saved-import:v1:${cloud.account}` : '';
  const imported = useSyncExternalStore(subscribe, () => { try { return importKey ? localStorage.getItem(importKey) ?? '' : ''; } catch { return ''; } }, () => '');
  useEffect(() => {
    if (signedIn !== true) return;
    const expected = new Map<string, string | null>();
    const key = (account: string) => `tech-phase:saved-pending:v1:${account}`;
    function start() {
      sync.current?.dispose(); setCloud(null); setStatus('loading');
      const request = (init?: { body: string }) => fetch('/api/research/saved', {
        method: init ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        ...(init ? { headers: { 'Content-Type': 'application/json' }, body: init.body } : {}),
      });
      const controller = createSavedSync(init => {
        const started = init ? null : takeEarlyRead();
        // Only a stale sign-in (401) is asked again at once; a monitor that did not answer is retried by the error timer below.
        return started ? started.then(reply => reply.status === 401 ? request() : reply) : request(init);
      }, (next, state) => { setCloud(next); setStatus(state); }, {
        load(account) { const value = localStorage.getItem(key(account)); expected.set(account, value); return value; },
        save(account, value) {
          if (localStorage.getItem(key(account)) !== (expected.get(account) ?? null)) throw new Error('another-tab');
          localStorage.setItem(key(account), value); expected.set(account, value);
        },
        clear(account) {
          if (localStorage.getItem(key(account)) === expected.get(account)) localStorage.removeItem(key(account));
          expected.set(account, null);
        },
      });
      sync.current = controller; void controller.refresh();
    }
    start();
    const refresh = () => { if (document.visibilityState === 'visible') void sync.current?.refresh(); };
    const retry = () => { void sync.current?.retry(); };
    const protect = (event: BeforeUnloadEvent) => { if (sync.current?.hasPending()) { event.preventDefault(); event.returnValue = ''; } };
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh); window.addEventListener('online', retry);
    window.addEventListener('tech-phase:membership-changed', start);
    window.addEventListener('beforeunload', protect); document.addEventListener('visibilitychange', refresh);
    return () => {
      sync.current?.dispose(); sync.current = null; clearInterval(timer);
      window.removeEventListener('focus', refresh); window.removeEventListener('online', retry);
      window.removeEventListener('tech-phase:membership-changed', start);
      window.removeEventListener('beforeunload', protect); document.removeEventListener('visibilitychange', refresh);
    };
  }, [signedIn]);
  // The last notes this device received for this sign-in, shown (read-only) until the account copy answers.
  const hint = useSyncExternalStore(subscribe, () => { try { return signInHint(document.cookie); } catch { return null; } }, () => null);
  const viewRaw = useSyncExternalStore(subscribe, () => { try { return localStorage.getItem(savedViewKey); } catch { return null; } }, () => null);
  const kept = useMemo(() => signedIn !== false ? parseSavedView(viewRaw, hint) : null, [signedIn, viewRaw, hint]);
  useEffect(() => {
    try {
      if (signedIn === false) { localStorage.removeItem(savedViewKey); return; }
      if (signedIn === true && cloud && hint && hint !== 'out' && (status === 'synced' || status === 'saving')) {
        const next = serializeSavedView(hint, cloud.document);
        if (localStorage.getItem(savedViewKey) !== next) localStorage.setItem(savedViewKey, next);
      }
    } catch { /* The account copy stays authoritative. */ }
  }, [signedIn, cloud, hint, status]);
  useEffect(() => {
    if (signedIn !== true || syncStatus !== 'error') return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void sync.current?.retry(); }, ERROR_RETRY_MS);
    return () => clearInterval(timer);
  }, [signedIn, syncStatus]);
  const displayed = cloud?.document ?? (status === 'guest' ? local : kept ?? emptySavedDocument());
  function update(change: (current: SavedDocument) => SavedDocument) {
    if (status !== 'guest') return sync.current?.update(change) ?? false;
    try {
      // Read again immediately before a device-only write, preserving other tabs.
      const [ids, entries, stampRaw] = JSON.parse(localSnapshot()) as [string, [string, string][], string | null];
      const stamps = parseStamps(stampRaw);
      const before: SavedDocument = { saved: parseSavedIds(ids), notebooks: Object.fromEntries(entries.map(([k, v]) => [k, parseAnnotations(v)])), ...(Object.keys(stamps).length ? { stamps } : {}) };
      const next = validateSavedDocument(change(before));
      if (JSON.stringify(next.stamps ?? {}) !== JSON.stringify(before.stamps ?? {})) localStorage.setItem(stampKey, JSON.stringify(next.stamps ?? {}));
      if (JSON.stringify(before.saved) !== JSON.stringify(next.saved)) localStorage.setItem(savedKey, JSON.stringify(next.saved));
      for (const [key, marks] of Object.entries(next.notebooks)) if (JSON.stringify(marks) !== JSON.stringify(before.notebooks[key] ?? [])) localStorage.setItem(`${inkPrefix}${key}`, JSON.stringify(marks));
      window.dispatchEvent(new Event(changed)); window.dispatchEvent(new Event('tech-phase:annotations-changed')); return true;
    } catch { return false; }
  }
  function commitMarks(articleId: string, lang: string, previous: string, marks: Annotation[]) {
    const key = notebookKey(articleId, lang);
    return update(current => {
      if (JSON.stringify(current.notebooks[key] ?? []) !== previous) throw new Error('stale-marks');
      return { ...current, notebooks: { ...current.notebooks, [key]: marks } };
    });
  }
  /** Turn one stamp of an article on or off (no conflict: the other stamps and devices are untouched). */
  function toggleStamp(articleId: string, stamp: StampId) {
    return update(current => {
      const list = current.stamps?.[articleId] ?? [];
      const next = list.includes(stamp) ? list.filter(item => item !== stamp) : stampIds.filter(item => item === stamp || list.includes(item));
      const stamps = { ...current.stamps, [articleId]: next };
      if (!next.length) delete stamps[articleId];
      return { ...current, stamps };
    });
  }
  return { document: displayed, status, toggleStamp, scope: cloud?.account ?? status, ready: !!cloud || status === 'guest' || !!kept, editable: status === 'guest' || !!cloud && status !== 'conflict', update, commitMarks,
    retry: () => { void sync.current?.retry(); }, discardPending: () => {
      try { if (importKey) localStorage.removeItem(importKey); } catch { /* Original browser data is retained. */ }
      void sync.current?.discardPending();
    },
    canImport: !!cloud && status === 'synced' && imported !== raw && hasBrowserResearch(cloud.document, local),
    importLocal: () => {
      const accepted = update(current => importBrowserResearch(current, local, () => crypto.randomUUID()));
      if (accepted && importKey) {
        // Only suppress repeat prompts after the account draft is durably queued.
        // Discarding a conflicting migration clears this marker and offers it again.
        try { localStorage.setItem(importKey, raw); window.dispatchEvent(new Event(changed)); } catch { /* A repeat import remains idempotent. */ }
      }
      return accepted;
    },
  };
}

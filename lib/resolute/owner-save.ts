/** Saving from the Shock Gauge owner page (owner, Dec 1: 「公開」 and 「下書きを作る」 failed after the page had been open for 12 minutes).
 *
 * Root cause: the page had no ClerkProvider, so nothing refreshed the Clerk session cookie (`__session`, a 60-second token) while the
 * page sat open. A POST with an expired token is never refreshed or handshaked by clerkMiddleware (only GET documents are), so the
 * route saw a signed-out request and answered 401 before resolute-api was called. The page now refreshes the token right before every
 * POST and, on a 401, refreshes it once more and retries once. What the owner typed is kept in localStorage until a save succeeds.
 *
 * Pure parts only (no React, no `@/` imports) so they can be tested directly. */

/** Clerk's getToken: `skipCache` forces a new token, which also rewrites the `__session` cookie the API routes read. */
export type GetToken = (options?: { skipCache?: boolean }) => Promise<string | null>;
export type SaveResult = { ok: true; status: number; value: unknown } | { ok: false; status: number; error: string | null };
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** POST JSON to a same-origin owner route: fresh token first, one retry after a 401 (with another forced refresh). Never throws. */
export async function ownerPost(url: string, body: unknown, { getToken, fetcher = fetch, wait = (ms: number) => new Promise(r => setTimeout(r, ms)) }: { getToken?: GetToken | null; fetcher?: Fetcher; wait?: (ms: number) => Promise<unknown> } = {}): Promise<SaveResult> {
  const text = JSON.stringify(body);
  const refresh = async () => { try { await getToken?.({ skipCache: true }); } catch { /* the request below reports the real state */ } };
  const send = async (): Promise<SaveResult> => {
    let r: Response;
    // redirect:'manual': a redirect (a sign-in handshake) is reported as a status, never thrown away as a network error.
    try { r = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text, credentials: 'same-origin', cache: 'no-store', redirect: 'manual' }); }
    catch { return { ok: false, status: 0, error: 'network' }; }
    let value: unknown = null;
    try { value = await r.json(); } catch { value = null; }
    if (r.type === 'opaqueredirect') return { ok: false, status: 401, error: 'redirect' };
    if (r.ok) return { ok: true, status: r.status, value };
    const error = value && typeof value === 'object' && typeof (value as { error?: unknown }).error === 'string' ? (value as { error: string }).error : null;
    return { ok: false, status: r.status, error };
  };
  await refresh();
  let result = await send();
  if (!result.ok && (result.status === 401 || result.status === 0)) { await refresh(); await wait(400); result = await send(); }
  return result;
}

/** The real reason, short (owner, Dec 1: show 「保存しました」 or the real reason). `until`: the answer deadline (08:00). */
export function failureText(r: { status: number; error: string | null }, until = '08:00'): string {
  if (r.status === 0) return '通信できませんでした。電波を確認して、もう一度押してください（入力は残っています）';
  if (r.status === 401) return 'ログインが切れています。再ログインしてから押してください（入力は残っています）';
  if (r.status === 403) return r.error === 'INVALID_REQUEST' || r.error === 'forbidden' ? 'ブラウザの確認で止まりました。再読み込みしてください（入力は残っています）' : 'オーナーのアカウントではありません';
  if (r.status === 409) return `受付は${until}までです。締め切り後か、別の画面で保存済みです。再読み込みしてください（入力は残っています）`;
  if (r.status === 413) return '画像が大きすぎます。1枚ずつ送ってください';
  if (r.status === 422) return r.error === 'no-draft' ? 'ニュースを読み取れませんでした' : '使えない言葉が入っています';
  if (r.status === 400) return r.error === 'url-unreadable' ? 'このURLは読めませんでした。スクショで送ってください' : '入力を確認してください';
  return `サーバーが応答しません（${r.status}） 少し待ってもう一度押してください（入力は残っています）`;
}

/** What the owner typed, kept until a save succeeds (owner, Dec 1: never lose typed text). */
export type OwnerDraft<T> = { day: string; baseRevision: number; savedAt: string; value: T };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const draftKey = (day: string, part = 'picks') => `resolute-shock-owner:${part}:${day}`;
const storage = (s?: Store | null): Store | null => { if (s !== undefined) return s; try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
export function keepDraft<T>(day: string, baseRevision: number, value: T, { part = 'picks', store, now = new Date() }: { part?: string; store?: Store | null; now?: Date } = {}): boolean {
  const s = storage(store); if (!s) return false;
  try { s.setItem(draftKey(day, part), JSON.stringify({ day, baseRevision, savedAt: now.toISOString(), value } satisfies OwnerDraft<T>)); return true; } catch { return false; }
}
/** The kept draft for `day`. By default only one typed on top of the revision the server still has; with `anyRevision` also an
 * older one (`stale`: the answer was saved elsewhere since), so typed text is never thrown away. */
export function readDraft<T>(day: string, revision: number, { part = 'picks', store, anyRevision = false }: { part?: string; store?: Store | null; anyRevision?: boolean } = {}): (OwnerDraft<T> & { stale: boolean }) | null {
  const s = storage(store); if (!s) return null;
  try {
    const v = JSON.parse(s.getItem(draftKey(day, part)) ?? 'null') as OwnerDraft<T> | null;
    if (!v || v.day !== day || v.value === undefined || v.value === null || !Number.isInteger(v.baseRevision)) return null;
    const stale = v.baseRevision !== revision;
    return stale && !anyRevision ? null : { ...v, stale };
  } catch { return null; }
}
export function dropDraft(day: string, { part = 'picks', store }: { part?: string; store?: Store | null } = {}): void {
  const s = storage(store); try { s?.removeItem(draftKey(day, part)); } catch { /* nothing kept */ }
}

/** Screenshot size (owner, Dec 1: a screenshot draft must go through). The draft route reads the JSON body on Vercel, whose request
 * limit is 4.5 MB; each picture is shrunk until its data URL fits IMAGE_BUDGET, and all of them together BODY_BUDGET. */
export const IMAGE_BUDGET = 900_000, BODY_BUDGET = 3_600_000, MAX_SIDE = 1600;
/** The steps tried, largest first: [longest side, JPEG quality]. Text in a news screenshot stays readable at 1100 px. */
export const SHRINK_STEPS: readonly (readonly [number, number])[] = [[1600, 0.82], [1400, 0.72], [1250, 0.62], [1100, 0.55], [900, 0.5]];
/** True when a draft request body (pictures as data URLs plus text) fits the budget. */
export const fitsBody = (images: readonly string[], rest = 0) => images.every(i => i.length <= IMAGE_BUDGET) && images.reduce((n, i) => n + i.length, 0) + rest <= BODY_BUDGET;
/** A save body for the pick API (lib/resolute/risk-proxy.ts reads at most PROXY_BODY_LIMIT bytes). */
export const PROXY_BODY_LIMIT = 40_000;

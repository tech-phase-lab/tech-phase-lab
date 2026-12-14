import { validateSavedDocument, type SavedDocument } from './saved-document.ts';

/** リサーチノート (owner, Dec 14: 「同期できませんでした」 for about 20 seconds, then the page): a signed-in member's notes came only from the
 * server, so while the research monitor restarted (each deploy; Railway answers "connection refused" / dial timeout for about a minute) the
 * page showed an empty skeleton and the error until both tries had timed out. The last notes this device received for the same sign-in
 * are kept here and shown at once while the account copy is read; they are read-only until it answers (editing still needs the server).
 * `owner` is the sign-in hint (watchlist-snapshot.ts signInHint): another sign-in on this browser never sees them, and signing out
 * removes them. */
export const savedViewKey = 'tech-phase:saved-view:v1';

export function parseSavedView(raw: string | null, owner: string | null): SavedDocument | null {
  if (!raw || !owner || owner === 'out' || raw.length > 2_000_000) return null;
  try {
    const value = JSON.parse(raw) as { owner?: unknown; document?: unknown };
    if (value?.owner !== owner) return null;
    return validateSavedDocument(value.document);
  } catch { return null; }
}

export function serializeSavedView(owner: string, document: SavedDocument): string {
  return JSON.stringify({ owner, document });
}

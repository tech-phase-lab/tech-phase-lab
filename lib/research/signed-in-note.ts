/** The note shown right after signing in (owner, login-check-market-1130): 「ログインしました / 右上の✓がログイン中の印です」, once per device.
 * The device keeps a "shown" mark; the note never names the person (no name, no e-mail address). */
export const SIGNED_IN_NOTE_KEY = "tech-phase:signed-in-note-shown";
/** How long the note stays before it fades by itself (about 4 seconds); any tap closes it sooner. */
export const SIGNED_IN_NOTE_MS = 4000;

export const SIGNED_IN_NOTE_TEXT = {
  ja: { title: "ログインしました", before: "右上の", after: "がログイン中の印です" },
  en: { title: "Signed in", before: "The ", after: " at the top right means you're signed in" },
} as const;

type NoteStorage = Pick<Storage, "getItem" | "setItem">;
/** True only the first time on this device: the mark is written at once, so the note is never shown twice. When the device's storage
 * cannot be read or written (blocked, private mode), the note is not shown at all rather than on every visit. */
export function claimSignedInNote(storage: NoteStorage | null | undefined): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(SIGNED_IN_NOTE_KEY) !== null) return false;
    storage.setItem(SIGNED_IN_NOTE_KEY, String(Date.now()));
    return storage.getItem(SIGNED_IN_NOTE_KEY) !== null;
  } catch {
    return false;
  }
}

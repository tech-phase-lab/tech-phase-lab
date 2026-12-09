/** The glow on a number that changed: the first value shown never glows, a rise glows green, a fall red. `scope` names what the number is (another
 * symbol or period starts over, so switching never glows). The same state object comes back when nothing changed. */
export type Flash = { scope: string; value: number | null; dir: "up" | "down" | null; n: number };
export const startFlash = (scope: string, value: number | null): Flash => ({ scope, value, dir: null, n: 0 });
export function nextFlash(state: Flash, scope: string, value: number | null): Flash {
  if (scope !== state.scope) return startFlash(scope, value);
  if (value === null || value === state.value) return state;
  if (state.value === null) return { ...state, value }; // the first value to arrive is a first display
  return { scope, value, dir: value > state.value ? "up" : "down", n: state.n + 1 };
}

/** The glow's scope names where a price came from ("copy": the server's or this device's snapshot; otherwise the live read that answered).
 * The first live answer replacing the copy, or another of the page's reads taking over the same number, corrects the first screen; it is
 * not a move the reader watched, so it does not glow (startup-followup, Dec 9: the big price glowed red, then green, in the first 3 s).
 * Every later answer of the same read glows as before. */
export const flashScope = (id: string, source: string) => `${id}:${source}`;

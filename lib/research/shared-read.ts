/** One upstream read shared by every request an instance serves (launch, Dec 16: a LINE broadcast sends thousands of visitors within
 * minutes, and every page asked the Railway monitor for the same news once or several times per visitor). No imports, so it is tested
 * directly.
 *
 * - A copy younger than `freshMs` is answered at once: requests in the same moment cost one upstream read, whatever their number.
 * - Only one read per key runs at a time (single-flight). While it runs, a request holding a copy younger than `busyMs` gets that copy at
 *   once instead of queuing behind the read; without one it waits for the read.
 * - A failed read never empties the screen: the last good copy is answered for up to `lastGoodMs`, and only then does the failure show.
 * - A failed read is not cached as a failure: the next request tries again (one at a time). */
export type SharedReadOptions = { freshMs: number; busyMs: number; lastGoodMs: number; maxKeys?: number; now?: () => number };
type Slot<T> = { value?: T; at: number; running?: Promise<T> };

export function createSharedRead<T>({ freshMs, busyMs, lastGoodMs, maxKeys = 32, now = () => Date.now() }: SharedReadOptions) {
  const slots = new Map<string, Slot<T>>();
  const slot = (key: string) => {
    let found = slots.get(key);
    if (!found) {
      found = { at: -Infinity };
      slots.set(key, found);
      if (slots.size > maxKeys) slots.delete(slots.keys().next().value!);
    }
    return found;
  };
  const hasCopy = (s: Slot<T>) => s.at > -Infinity;

  async function read(key: string, load: () => Promise<T>): Promise<T> {
    const s = slot(key), t = now(), age = t - s.at;
    if (hasCopy(s) && age >= 0 && age < freshMs) return s.value as T;
    if (s.running) {
      if (hasCopy(s) && age >= 0 && age < busyMs) return s.value as T;
    } else {
      const running = load().then(value => { s.value = value; s.at = now(); return value; });
      s.running = running;
      running.then(() => { if (s.running === running) s.running = undefined; }, () => { if (s.running === running) s.running = undefined; });
    }
    try {
      return await s.running!;
    } catch (error) {
      // The reading time is now(): a copy older than lastGoodMs is not shown as current news.
      if (hasCopy(s) && now() - s.at <= lastGoodMs) return s.value as T;
      throw error;
    }
  }
  return { read, /** Tests only. */ clear: () => slots.clear() };
}

/** The result of `build(input)` kept for as long as `input` (a shared copy above) is alive: every request answered from the same copy
 * reuses one computation instead of validating and rebuilding a 500 KB feed per request. `build` must not modify its input. */
export function memoByInput<I extends object, O>(build: (input: I) => O): (input: I) => O {
  const done = new WeakMap<I, O>();
  return input => {
    if (done.has(input)) return done.get(input) as O;
    const out = build(input);
    done.set(input, out);
    return out;
  };
}

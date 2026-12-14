/** The site's share of the Twelve Data plan, and the shared cache every price screen reads through (owner, Nov 23: "it must be impossible to
 * break" with 1,000 members on the site). No server-only / Next imports so the logic can be tested and load-simulated directly; the
 * wiring to the real provider and to the Next.js data cache is lib/research/twelve-gateway.ts.
 *
 * Plan: 610 credits a minute and no daily cap, shared by the website (Vercel) and the Railway monitor (price alerts, the comparison's
 * background job, value check, ownership). The provider's own meter (/api_usage) is the only figure that sees all of them, so every
 * decision starts from it and adds this process's spending since it was read.
 *
 * Tiers (the minute's total usage, everyone included, plus the call must stay at or under the tier's ceiling):
 *   critical 600  the monitor's price alerts (a member's notice must not be starved by page views: 480 + its 100 symbols fit, with room for the meter's lag)
 *   user     480  a member's page: quotes, charts, a stock's facts, the comparison's one-credit series
 *   fast     450  the 15-second quote refresh of a viewed stock (the watchlist, a stock's page), at most FAST_PER_MINUTE credits a minute
 *   warm     420  the comparison's daily job (lib/research/comparison-warm.ts)
 *   background 400 the monitor's value check and ownership, the comparison's background fills: they yield first
 * Members first (Nov 25 production log: the daily job took ~455 credits at the start of every minute, leaving members ~25): the warm and
 * background ceilings are further lowered by a member reserve, at least MEMBER_RESERVE_MIN and otherwise twice the most credits members asked
 * for in any of the last five minutes plus the most the 15-second refresh asked for (at most FAST_PER_MINUTE), and the whole user tier after
 * a minute in which a member was refused (memberReserve below; the allocator applies it).
 * The 15-second refresh (production, Nov 27: under the old fast ceiling of 200 it was refused on 4 of 5 calls during the session, because the
 * jobs alone use more than 200 credits a minute): it costs one credit per distinct symbol viewed and 15-second slot, whatever the number of
 * viewers (fastRefresh below), so at most 4 credits a minute per symbol; FAST_PER_MINUTE (160) covers 40 distinct symbols viewed at once.
 * Beyond that, or when the minute is past 450, a symbol keeps its one-minute copy (X-Quote-Refresh: 60s): the refresh degrades first,
 * then the warm and background jobs yield, members' own reads keep 480 and the price alerts 600, all under the plan's 610.
 * Strict (owner, Nov 23): every website instance asks the Railway monitor for each call's credits (scripts/research/twelve_allocator.py,
 * POST /twelve/lease); the monitor is the one place that sees every credit, whatever the number of instances. Only when it cannot be
 * reached does an instance fall back to a tiny emergency allowance under the shared meter (createLeaseGovernor).
 * Every user-facing read goes through a shared cache (one provider read per symbol and time slot for everyone), and when a read is refused
 * the last good copy is shown with its own time instead of an error. */

export const PLAN_CREDITS_PER_MINUTE = 610;
export const CEILING = { critical: 600, user: 480, fast: 450, warm: 420, background: 400 } as const;
/** The 15-second refresh's own cap: credits granted to the fast tier in one minute (40 distinct symbols at 4 slots a minute). The allocator
 * applies it (scripts/research/twelve_allocator.py FAST_PER_MINUTE; a test keeps them equal). */
export const FAST_PER_MINUTE = 160;
/** The allocator's member reserve (scripts/research/twelve_allocator.py, the same constants; a test keeps them equal). */
export const MEMBER_RESERVE_MIN = 60, MEMBER_RESERVE_FACTOR = 2, MEMBER_WINDOW = 5;
const YIELDING: readonly Tier[] = ["warm", "background"];
/** Credits kept free for members above the warm and background jobs, from members' asks (granted or refused), refusals and the 15-second
 * refresh's asks by minute. A refused fast read is not a member's need: it never stops the jobs, it only keeps its own room. */
export function memberReserve(asks: Map<number, number>, refused: Map<number, number>, minute: number, fastAsks: Map<number, number> = new Map()): number {
  const recent = (book: Map<number, number>) => [...book].filter(([m]) => minute - MEMBER_WINDOW < m && m <= minute).map(([, c]) => c);
  if (recent(refused).some(c => c > 0)) return CEILING.user;
  return Math.max(MEMBER_RESERVE_MIN, MEMBER_RESERVE_FACTOR * Math.max(0, ...recent(asks)) + Math.min(FAST_PER_MINUTE, Math.max(0, ...recent(fastAsks))));
}
/** A tier's ceiling now: the warm and background jobs' is lowered by the member reserve. */
export const tierCeiling = (tier: Tier, reserve: number) => YIELDING.includes(tier) ? Math.max(0, Math.min(CEILING[tier], CEILING.user - reserve)) : CEILING[tier];
export type Tier = keyof typeof CEILING;
/** Each server instance's own cap on what it sends, whatever the meter says. The meter is a few seconds old and other instances spend
 * meanwhile, so an instance (1) adds the rate at which everyone else spent between its last two readings, and (2) takes at most SHARE of
 * the room left at the reading before it reads again. Several instances therefore cannot each spend the whole room. */
export const INSTANCE_PER_MINUTE = 120;
export const INSTANCE_BURST = 12;
export const SHARE = 0.15;
/** A call this small may always go while the minute is under its ceiling (one symbol's quote or bars). */
export const MIN_SHARE = 2;
/** When the provider's meter cannot be read, an instance sends at most this much a minute. */
export const UNKNOWN_METER_PER_MINUTE = 60;
export const METER_MAX_AGE_MS = 2_000;

/** Credits one call costs (twelvedata.com/pricing "API credits", Nov 2026). A batched quote or series costs one credit per symbol. */
const PER_CALL: Record<string, number> = { statistics: 50, earnings: 20, splits: 20, income_statement: 100, cash_flow: 100, balance_sheet: 100, dividends: 20, profile: 10, logo: 1, api_usage: 1, symbol_search: 1 };
export function creditCost(path: string, params: Record<string, string> = {}): number {
  const fixed = PER_CALL[path];
  if (fixed !== undefined) return fixed;
  const symbols = (params.symbol ?? "").split(",").filter(Boolean).length;
  return Math.max(1, symbols); // quote, time_series, eod, price: one credit per symbol
}

export type Meter = { used: number | null; at: number };
export type Governor = {
  /** True (and the credits are counted) when the call may be sent now. Never waits. `caller` (the provider path) labels the allocator's
   * per-minute summary only. */
  acquire(cost: number, tier: Tier, caller?: string): Promise<boolean>;
  /** The provider answered 429: nothing more this minute except critical calls. */
  limited(): void;
  /** Credits sent outside acquire (the meter read itself). */
  record(cost: number): void;
  estimate(): number | null;
};

const minuteOf = (t: number) => Math.floor(t / 60_000);

export function createGovernor({ readMeter, now = Date.now, perMinute = INSTANCE_PER_MINUTE, burst = INSTANCE_BURST,
  unknownPerMinute = UNKNOWN_METER_PER_MINUTE, meterMaxAgeMs = METER_MAX_AGE_MS, maxCost = Infinity }: {
  readMeter: () => Promise<Meter | null>; now?: () => number; perMinute?: number; burst?: number; unknownPerMinute?: number; meterMaxAgeMs?: number; maxCost?: number;
}): Governor {
  let tokens = burst, unknownTokens = Math.min(burst, unknownPerMinute), refilledAt = now();
  let meter: (Meter & { checkedAt: number }) | null = null;
  let reading: Promise<void> | null = null;
  let blockedUntil = 0;
  let othersPerMs = 0; // credits a millisecond spent by everyone but this instance (the monitor, other instances), from the last readings
  const spends: { at: number; cost: number }[] = [];

  const refill = () => {
    const t = now(), minutes = Math.max(0, t - refilledAt) / 60_000;
    tokens = Math.min(burst, tokens + minutes * perMinute);
    unknownTokens = Math.min(burst, unknownTokens + minutes * unknownPerMinute);
    refilledAt = t;
  };
  const localSince = (from: number) => {
    const start = minuteOf(now()) * 60_000;
    while (spends.length && spends[0].at < start) spends.shift();
    return spends.reduce((sum, s) => s.at >= Math.max(from, start) ? sum + s.cost : sum, 0);
  };
  const ensureMeter = async () => {
    const t = now();
    if (meter && t - meter.checkedAt < meterMaxAgeMs && minuteOf(meter.at) === minuteOf(t)) return;
    reading ??= readMeter()
      .then(m => {
        const next = { used: m?.used ?? null, at: m?.at ?? now(), checkedAt: now() };
        if (meter && meter.used !== null && next.used !== null && next.at > meter.at && minuteOf(meter.at) === minuteOf(next.at)) {
          const mine = spends.reduce((sum, s) => s.at >= meter!.at && s.at < next.at ? sum + s.cost : sum, 0);
          const observed = Math.max(0, next.used - meter.used - mine) / (next.at - meter.at);
          othersPerMs = 0.5 * othersPerMs + 0.5 * observed;
        }
        if (!meter || next.at >= meter.at) meter = next;
        else meter.checkedAt = next.checkedAt;
      })
      .catch(() => { meter = { used: null, at: now(), checkedAt: now() }; })
      .finally(() => { reading = null; });
    await reading;
  };
  /** The minute's usage now: the last reading (none from an earlier minute: the provider's count starts again each minute), what everyone
   * else is expected to have spent since at their recent rate, and this instance's own spending since. */
  const parts = () => {
    if (!meter || meter.used === null || !Number.isFinite(meter.used)) return null;
    const t = now(), sameMinute = minuteOf(meter.at) === minuteOf(t), since = sameMinute ? meter.at : minuteOf(t) * 60_000;
    return { others: (sameMinute ? meter.used : 0) + othersPerMs * (t - since), mine: localSince(since) };
  };
  const estimate = (): number | null => { const p = parts(); return p ? p.others + p.mine : null; };
  return {
    async acquire(cost, tier) {
      if (cost <= 0) return true;
      if (cost > maxCost) return false;
      if (now() < blockedUntil && tier !== "critical") return false;
      await ensureMeter();
      refill();
      // A call larger than the burst may go once the bucket is full; the debt is paid back before the next one.
      if (tokens < Math.min(cost, burst)) return false;
      const p = parts();
      if (p === null) {
        if (unknownTokens < Math.min(cost, burst)) return false;
        unknownTokens -= cost;
      } else {
        if (p.others + p.mine + cost > CEILING[tier]) return false;
        if (tier !== "critical" && p.mine + cost > Math.max(MIN_SHARE, SHARE * (CEILING[tier] - p.others))) return false;
      }
      tokens -= cost;
      spends.push({ at: now(), cost });
      return true;
    },
    limited() { blockedUntil = (minuteOf(now()) + 1) * 60_000 + 1_000; },
    record(cost) { if (cost > 0) spends.push({ at: now(), cost }); },
    estimate,
  };
}

/** When the monitor's allocator cannot be reached: an instance sends at most this much a minute, one or two symbols at a time, and only
 * while the shared meter leaves room. The site shows its last good copies meanwhile. */
export const EMERGENCY_PER_MINUTE = 4;
export const EMERGENCY_BURST = 2;
export const ALLOCATOR_RETRY_MS = 10_000;
/** lease: asks the central allocator; true / false is its answer, null means it could not be reached (then the emergency fallback
 * decides, and the allocator is asked again after ALLOCATOR_RETRY_MS). */
export function createLeaseGovernor({ lease, fallback, now = Date.now }: {
  lease: (cost: number, tier: Tier, caller?: string) => Promise<boolean | null>; fallback: Governor; now?: () => number;
}): Governor {
  let downUntil = 0, blockedUntil = 0;
  return {
    async acquire(cost, tier, caller) {
      if (cost <= 0) return true;
      if (now() < blockedUntil && tier !== "critical") return false;
      if (now() >= downUntil) {
        const answer = await lease(cost, tier, caller).catch(() => null);
        if (answer !== null) return answer;
        downUntil = now() + ALLOCATOR_RETRY_MS;
      }
      return fallback.acquire(cost, tier);
    },
    limited() { blockedUntil = (minuteOf(now()) + 1) * 60_000 + 1_000; fallback.limited(); },
    record(cost) { fallback.record(cost); },
    estimate: () => fallback.estimate(),
  };
}

/** The allocator's rule, the same as scripts/research/twelve_allocator.py (used by the load simulation): usage = the meter (read at most
 * every 3 s) + every credit granted or spent since 2 s before that reading (for the monitor's own jobs: since the reading); all or
 * nothing under the tier's ceiling. */
export function createAllocatorModel({ readMeter, now }: { readMeter: () => number | null; now: () => number }) {
  let meter: { used: number | null; at: number } | null = null;
  let events: { at: number; cost: number }[] = [];
  const usage = (overlapMs = 2_000) => {
    const t = now(), start = minuteOf(t) * 60_000;
    events = events.filter(e => e.at >= start);
    if (!meter || t - meter.at >= 3_000 || minuteOf(meter.at) !== minuteOf(t)) { meter = { used: readMeter(), at: now() }; if (meter.used !== null) events.push({ at: meter.at, cost: 1 }); }
    if (meter.used === null) return null;
    const same = minuteOf(meter.at) === minuteOf(t), since = same ? Math.max(meter.at - overlapMs, start) : start;
    return (same ? meter.used : 0) + events.reduce((sum, e) => e.at >= since ? sum + e.cost : sum, 0);
  };
  const asks = new Map<number, number>(), refused = new Map<number, number>(), fastAsks = new Map<number, number>(), fastGranted = new Map<number, number>();
  const add = (book: Map<number, number>, m: number, cost: number) => book.set(m, (book.get(m) ?? 0) + cost);
  return {
    usage,
    grant(cost: number, tier: Tier) {
      const used = usage(), m = minuteOf(now());
      if (tier === "user") add(asks, m, cost);
      if (tier === "fast") add(fastAsks, m, cost);
      const ok = used !== null && used + cost <= tierCeiling(tier, memberReserve(asks, refused, m, fastAsks))
        && (tier !== "fast" || (fastGranted.get(m) ?? 0) + cost <= FAST_PER_MINUTE);
      if (!ok) { if (tier === "user") add(refused, m, cost); return false; }
      if (tier === "fast") add(fastGranted, m, cost);
      events.push({ at: now(), cost }); return true;
    },
    record(cost: number) { events.push({ at: now(), cost }); },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The shared reader: fresh copy of this time slot (memory, then the cross-instance store) -> one read for everyone (in-flight shared)
// -> the last good copy (with its own time). A read that is refused or fails is never stored, so the next slot tries again.

export type Entry<T> = { value: T; at: number };
export type Result<T> = Entry<T> & { fresh: boolean };
/** The cross-instance store (the Next.js data cache in production). put keeps the first entry of a slot. */
export type SlotStore = {
  peek(name: string, key: string, slot: number): Promise<Entry<unknown> | null>;
  put(name: string, key: string, slot: number, entry: Entry<unknown>): Promise<void>;
};
/** name: the kind of data; slotMs: how long a copy counts as fresh; staleMs: how old a copy may be when nothing fresher can be had. */
/** `durable`: the copies are also kept by a DurableStore (the monitor, lib/research/twelve-copies.ts) and read back from it when the
 * cross-instance store has lost them (production, Nov 26: Vercel's runtime cache lost costly copies within hours). */
/** `swr` (speed, Nov 26): when this slot has no copy yet but one of the two slots before has, the reader answers with that copy at once and
 * reads the new slot in the background (the same single read the request would have waited for: no extra provider call). */
/** `settled` (watchlist-history-1214): for a key whose data cannot change any more (a stock's quote or bars after the trading day ended),
 * the time from which a stored copy is final. A last good copy taken at or after it counts as this slot's copy: no provider read and no
 * wait. null: the key still changes (it trades now, or trades around the clock). */
export type ReadSpec = { name: string; slotMs: number; staleMs: number; durable?: boolean; swr?: boolean; settled?: (key: string) => number | null };
/** A store that keeps the newest copy per name and key for weeks (a miss or a failure is null; never throws to the reader). */
export type DurableStore = {
  get(name: string, key: string): Promise<Entry<unknown> | null>;
  put(name: string, key: string, entry: Entry<unknown>): Promise<void>;
};
const COARSE_MS = 3_600_000;
/** A daily copy as well (production QA, Nov 24): under load, a chart or a stock page's period change that no instance had read in the last two
 * hours answered 503 although a copy from earlier that day or the day before existed. Kept within staleMs like every other last good copy;
 * it costs one store write per save and no provider call. */
const DAILY_MS = 86_400_000;
/** A fixed offset in [0, slotMs) from the key's text (FNV-1a). */
function offset(text: string, slotMs: number) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h % slotMs; }
const MEMORY_LIMIT = 20_000;

/** `background`: keeps a refresh started for a stale answer running after the answer is sent (the serverless platform's waitUntil). */
export function createReader(store: SlotStore, now: () => number = Date.now, durable: DurableStore | null = null, background: (work: Promise<unknown>) => void = () => {}) {
  const memory = new Map<string, Entry<unknown>>();
  const inflight = new Map<string, Promise<Entry<unknown> | null>>();
  const id = (spec: ReadSpec, key: string) => `${spec.name}|${key}`;
  const slotName = (spec: ReadSpec) => `${spec.name}@${spec.slotMs}`;
  // Each key's slots start at its own offset, the same on every instance: copies do not all expire at :00, so the provider is not asked
  // for every symbol in the same second of every minute (the meter is a few seconds old; a synchronized burst would outrun it).
  const slotOf = (spec: ReadSpec, key: string, t: number) => Math.floor((t + offset(id(spec, key), spec.slotMs)) / spec.slotMs);
  const remember = (spec: ReadSpec, key: string, entry: Entry<unknown>) => {
    const k = id(spec, key), old = memory.get(k);
    if (old && old.at > entry.at) return;
    memory.delete(k); memory.set(k, entry);
    if (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value!);
  };
  const quiet = async <T>(work: Promise<T>): Promise<T | null> => { try { return await work; } catch { return null; } };

  async function fresh<T>(spec: ReadSpec, key: string): Promise<Entry<T> | null> {
    const t = now(), m = memory.get(id(spec, key));
    if (m && t - m.at < spec.slotMs && m.at <= t) return m as Entry<T>;
    const hit = await quiet(store.peek(slotName(spec), key, slotOf(spec, key, t)));
    if (hit && t - hit.at < spec.slotMs) { remember(spec, key, hit); return hit as Entry<T>; }
    if (spec.durable && durable) {
      // Kept in memory either way, so the last-good-copy lookup below finds it without asking again.
      const kept = await quiet(durable.get(spec.name, key));
      if (kept && Number.isFinite(kept.at) && kept.at <= t) {
        remember(spec, key, kept);
        if (t - kept.at < spec.slotMs) return kept as Entry<T>;
      }
    }
    return null;
  }
  async function stale<T>(spec: ReadSpec, key: string): Promise<Entry<T> | null> {
    const t = now(), s = slotOf(spec, key, t), c = Math.floor(t / COARSE_MS), d = Math.floor(t / DAILY_MS);
    const found = [memory.get(id(spec, key)) ?? null, ...await Promise.all([
      quiet(store.peek(slotName(spec), key, s - 1)), quiet(store.peek(slotName(spec), key, s - 2)),
      quiet(store.peek(`${spec.name}~h`, key, c)), quiet(store.peek(`${spec.name}~h`, key, c - 1)),
      quiet(store.peek(`${spec.name}~d`, key, d)), quiet(store.peek(`${spec.name}~d`, key, d - 1)),
    ])].filter((e): e is Entry<unknown> => !!e && t - e.at <= spec.staleMs).sort((a, b) => b.at - a.at)[0];
    if (found) remember(spec, key, found);
    return (found as Entry<T>) ?? null;
  }
  async function save(spec: ReadSpec, key: string, entry: Entry<unknown>) {
    remember(spec, key, entry);
    await Promise.all([
      ...(spec.durable && durable ? [quiet(durable.put(spec.name, key, entry))] : []),
      quiet(store.put(slotName(spec), key, slotOf(spec, key, entry.at), entry)),
      quiet(store.put(`${spec.name}~h`, key, Math.floor(entry.at / COARSE_MS), entry)),
      quiet(store.put(`${spec.name}~d`, key, Math.floor(entry.at / DAILY_MS), entry)),
    ]);
  }
  const startFetch = <T>(spec: ReadSpec, key: string, run: () => Promise<Entry<T> | null>) => {
    const k = id(spec, key), running = inflight.get(k);
    if (running) return running as Promise<Entry<T> | null>;
    const promise = run().catch(() => null).finally(() => inflight.delete(k));
    inflight.set(k, promise);
    return promise;
  };

  return {
    /** One key. `fetch` null: never call the provider (a cached or last good copy only). */
    async read<T>(spec: ReadSpec, key: string, fetch: (() => Promise<T>) | null): Promise<Result<T> | null> {
      const f = await fresh<T>(spec, key);
      if (f) return { ...f, fresh: true };
      const since = spec.settled?.(key) ?? null;
      if (since !== null) { const s = await stale<T>(spec, key); if (s && s.at >= since) return { ...s, fresh: true }; }
      if (fetch || inflight.has(id(spec, key))) {
        const run = () => startFetch<T>(spec, key, async () => {
          if (!fetch) return null;
          // Another instance may have read this slot meanwhile (a background refresh starts a moment after the miss).
          const filled = await fresh<T>(spec, key);
          if (filled) return filled;
          const entry = { value: await fetch(), at: now() };
          await save(spec, key, entry);
          return entry;
        });
        if (spec.swr) {
          // Only the previous slot or the one before (a copy at most two slots old); an older one waits for the read as before.
          const earlier = await stale<T>(spec, key);
          if (earlier && earlier.at >= now() - 2 * spec.slotMs) { background(run()); return { ...earlier, fresh: false }; }
        }
        const got = await run();
        if (got) return { ...got, fresh: true };
      }
      const s = await stale<T>(spec, key);
      return s ? { ...s, fresh: false } : null;
    },
    /** Many keys, fetched together in chunks (one multi-symbol call each) and at most `maxFetch` of them for this request, never-read and
     * oldest first; a key the provider does not return is stored as null (asked again next slot, not on every request). */
    async readMany<T>(spec: ReadSpec, keys: string[], fetchMany: ((keys: string[]) => Promise<Map<string, T | null>>) | null,
      { chunk = 12, maxFetch = Infinity }: { chunk?: number; maxFetch?: number } = {}): Promise<Record<string, Result<T | null>>> {
      const out: Record<string, Result<T | null>> = {};
      const wanted = [...new Set(keys)];
      const hits = await Promise.all(wanted.map(k => fresh<T | null>(spec, k)));
      const unread = wanted.filter((k, i) => { if (hits[i]) { out[k] = { ...hits[i]!, fresh: true }; return false; } return true; });
      // A key whose data is final (`settled`) is answered with a stored copy taken after it became final, without a read.
      const settledCopies = await Promise.all(unread.map(async k => { const since = spec.settled?.(k) ?? null; if (since === null) return null; const s = await stale<T | null>(spec, k); return s && s.at >= since ? s : null; }));
      const missing = unread.filter((k, i) => { const s = settledCopies[i]; if (s) { out[k] = { ...s, fresh: true }; return false; } return true; });
      // swr: a key with an earlier copy is answered with it at once; its read (already running, or started below) continues in the background.
      const earlier = spec.swr ? await Promise.all(missing.map(k => stale<T | null>(spec, k))) : [];
      const answered = new Set<string>();
      const recent = now() - 2 * spec.slotMs;
      if (spec.swr) missing.forEach((k, i) => { const e = earlier[i]; if (e && e.at >= recent) { out[k] = { ...e, fresh: false }; answered.add(k); } });
      const waiting = missing.filter(k => inflight.has(id(spec, k)) && !answered.has(k));
      const age = (k: string) => memory.get(id(spec, k))?.at ?? -Infinity;
      const toFetch = fetchMany ? missing.filter(k => !inflight.has(id(spec, k))).sort((a, b) => age(a) - age(b)).slice(0, Math.max(0, maxFetch)) : [];
      const jobs: Promise<unknown>[] = waiting.map(k => inflight.get(id(spec, k))!.then(e => { if (e) out[k] = { ...e as Entry<T | null>, fresh: true }; }));
      const later: Promise<unknown>[] = [];
      for (let i = 0; i < toFetch.length; i += chunk) {
        const group = toFetch.slice(i, i + chunk);
        const batch = (async () => {
          const values = await fetchMany!(group);
          const at = now();
          await Promise.all(group.map(k => save(spec, k, { value: values.get(k) ?? null, at })));
          return at;
        })();
        batch.catch(() => undefined);
        for (const k of group) {
          const job = startFetch<T | null>(spec, k, async () => {
            const at = await batch;
            return memory.get(id(spec, k)) as Entry<T | null> ?? { value: null, at };
          });
          if (answered.has(k)) later.push(job); else jobs.push(job.then(e => { if (e) out[k] = { ...e, fresh: true }; }));
        }
      }
      if (later.length) background(Promise.all(later));
      await Promise.all(jobs);
      await Promise.all(wanted.filter(k => !out[k]).map(async k => { const s = await stale<T | null>(spec, k); if (s) out[k] = { ...s, fresh: false }; }));
      return out;
    },
    /** Stores a copy read outside the reader (the optional 15-second refresh). */
    save: (spec: ReadSpec, key: string, entry: Entry<unknown>) => save(spec, key, entry),
    /** The age of this instance's last copy (Infinity when none). */
    age: (spec: ReadSpec, key: string) => now() - (memory.get(id(spec, key))?.at ?? -Infinity),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// How long a copy counts as fresh. Prices move from 4:00 to 20:00 New York time on weekdays (pre-market and after-hours included);
// outside those hours a stock's quote and bars do not change, so they are read four times an hour at most. Currencies, crypto and
// metals (symbols with a "/") trade around the clock.

const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function stocksTrading(now: number): boolean {
  const parts = Object.fromEntries(NY.formatToParts(new Date(now)).map(p => [p.type, p.value]));
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 4 * 60 && minutes < 20 * 60;
}
export const QUOTE_SLOT_MS = 60_000;
export const CLOSED_SLOT_MS = 15 * 60_000;
/** Watchlist-history-1214 (owner: the watchlist was no faster on Dec 14): outside stock hours a stock's quote and bars no longer change, yet
 * a list no one had opened in the last half hour waited ~1.5–2.8 s on production for the provider to read the same close again (quotes and
 * the rows' 5-minute bars, each copy kept 15 minutes). This is when the last trading stretch ended (at most 15 minutes late, plus two
 * minutes for the provider to settle); a copy taken after it is final until trading starts again. null while stocks trade. */
export function stocksClosedSince(now: number): number | null {
  if (stocksTrading(now)) return null;
  const step = 15 * 60_000;
  let t = Math.floor(now / step) * step;
  for (let i = 0; i < 4 * 96 && !stocksTrading(t); i++) t -= step;
  return stocksTrading(t) ? t + step + 2 * 60_000 : null;
}
export const quoteSlotMs = (symbol: string, now: number) => symbol.includes("/") || stocksTrading(now) ? QUOTE_SLOT_MS : CLOSED_SLOT_MS;
/** Bars: intraday candles one minute (the live price comes from the quote), daily and longer ten minutes; closed hours fifteen / sixty. */
export function barSlotMs(symbol: string, interval: string, now: number): number {
  const intraday = /min|h$/.test(interval);
  const open = symbol.includes("/") || stocksTrading(now);
  return intraday ? (open ? 60_000 : CLOSED_SLOT_MS) : (open ? 10 * 60_000 : 60 * 60_000);
}
/** The optional 15-second quote refresh (the watchlist and a stock's page, fast=1): a copy older than 15 seconds is read again through
 * the shared reader with its own 15-second slot, so one provider read per symbol and slot serves every member and instance (before, each
 * request read its own up to 12 symbols again). The instance that reads also stores the quote as the one-minute copy, so the minute's
 * readers do not read it again. At most FAST_MAX_PER_REQUEST symbols a request. `granted`: every symbol asked got this slot's copy. */
export const FAST_SLOT_MS = 15_000;
/** Speed (watchlist-speed-1213, owner: 「お気に入りを開くのが遅い」): outside U.S. stock hours (20:00–04:00 ET and weekends) a stock's quote cannot
 * change, yet the first answer still waited up to FAST_REFRESH_WAIT_MS (~1.2 s on production, Dec 13) for a 15-second refresh that only
 * re-read the same close. The refresh now runs only while stocks trade, or for a symbol that trades around the clock (the same rule as
 * quoteSlotMs: forex, crypto and metals). Outside those hours the answer is the shared copy at once, as for any request without `fast`. */
export const fastRefreshUseful = (tickers: readonly string[], now: number) => stocksTrading(now) || tickers.some(symbol => symbol.includes("/"));
export const FAST_MAX_PER_REQUEST = 12;
export const fastQuoteSpec: ReadSpec = { name: "md-quote-fast-v1", slotMs: FAST_SLOT_MS, staleMs: 60_000 };
export async function fastRefresh<T>(reader: ReturnType<typeof createReader>, mainSpec: ReadSpec, got: Record<string, Result<T | null>>,
  fetchFast: (keys: string[]) => Promise<Map<string, T | null>>, now: () => number = Date.now): Promise<{ got: Record<string, Result<T | null>>; granted: boolean }> {
  const older = Object.keys(got).filter(t => got[t].fresh && got[t].value && now() - got[t].at >= FAST_SLOT_MS).slice(0, FAST_MAX_PER_REQUEST);
  if (!older.length) return { got, granted: true };
  const read = await reader.readMany<T>(fastQuoteSpec, older, async keys => {
    const values = await fetchFast(keys), at = now();
    await Promise.all(keys.map(k => { const value = values.get(k); return value ? reader.save(mainSpec, k, { value, at }) : null; }));
    return values;
  }, { chunk: FAST_MAX_PER_REQUEST, maxFetch: FAST_MAX_PER_REQUEST });
  const out = { ...got };
  let granted = true;
  for (const t of older) {
    const hit = read[t];
    if (hit?.fresh && hit.value && now() - hit.at < FAST_SLOT_MS) { if (hit.at > out[t].at) out[t] = { value: hit.value, at: hit.at, fresh: true }; }
    else granted = false;
  }
  return { got: out, granted };
}
/** Speed audit (Dec 8, 「ウォッチリストの株価が出るまで数秒」): a member's own list is a URL no one else asks for, so the shared edge cache
 * never answers it, and the 15-second refresh (above) made the first answer wait for the allocator and the provider: ~3 s on production
 * while the minute copy was ready in ~0.15 s. The route now waits at most FAST_REFRESH_WAIT_MS for the refresh; when it takes longer, the
 * answer carries the minute copy (its own time, X-Quote-Refresh: 60s, kept by the shared cache one second only) and the same refresh keeps
 * running after the response (`background`), so the next 15-second poll finds its copy. No extra provider read: the refresh is the same one. */
export const FAST_REFRESH_WAIT_MS = 1_000;
const LATE = Symbol("late");
/** `work`'s result when it settles within `ms`; otherwise null, with `work` handed to `background` to finish after the response. */
export async function withinWait<T>(work: Promise<T>, ms: number, background: (work: Promise<unknown>) => void): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>(resolve => { timer = setTimeout(() => resolve(LATE), ms); });
  try {
    const result = await Promise.race([work, late]);
    if (result !== LATE) return result as T;
    background(work);
    return null;
  } finally { clearTimeout(timer); }
}
/** At most this many quote symbols / bar series a single request may send to the provider; the rest show their last good copy. */
export const MAX_QUOTES_PER_REQUEST = 24;
export const MAX_SPARKLINES_PER_REQUEST = 8;
export const STALE_LIMIT_MS = 3 * 86_400_000;

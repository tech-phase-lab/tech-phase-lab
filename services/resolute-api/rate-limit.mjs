// The RESOLUTE API's own limiter (no external paid limiter, no growing cache).
//
// Production QA, Dec 5: the old limits (60 requests a minute per member, 8 requests in flight for everyone together, 1,000 members a
// minute) answered 429 to a buyer moving through the pages at a normal pace, and the shared 8 would have been reached by launch traffic.
// One page asks for about 5 to 15 answers at once (access, plan, settings, risk, today's plan, ...), so the limits are:
// - per member: a bucket of BURST requests that refills at PER_MINUTE a minute (a burst of pages is fine, a loop is not);
// - per member: at most PER_USER_ACTIVE requests in flight, so one account cannot hold the shared slots;
// - for everyone: at most MAX_ACTIVE requests in flight (the database pool and memory stay bounded);
// - at most MAX_IDENTITIES members tracked; a member whose bucket is full again is forgotten.

export const PER_MINUTE = 300;
export const BURST = 60;
export const PER_USER_ACTIVE = 16;
export const MAX_ACTIVE = 64;
export const MAX_IDENTITIES = 20000;

export function createRateLimiter({ perMinute = PER_MINUTE, burst = BURST, perUserActive = PER_USER_ACTIVE, maxActive = MAX_ACTIVE,
  maxIdentities = MAX_IDENTITIES, now = Date.now } = {}) {
  const perMs = perMinute / 60000;
  const members = new Map(); // userId -> {tokens, at, active}
  let active = 0;
  const refill = (m, t) => { m.tokens = Math.min(burst, m.tokens + (t - m.at) * perMs); m.at = t; };
  const prune = t => {
    for (const [id, m] of members) { refill(m, t); if (m.active === 0 && m.tokens >= burst) members.delete(id); }
  };
  const busy = retryAfter => ({ ok: false, retryAfter });
  return {
    get active() { return active; },
    get identities() { return members.size; },
    /** Without an identity (the service-to-service mail stop): only the shared slots. */
    enterShared() {
      if (active >= maxActive) return busy(1);
      active++;
      let left = false;
      return { ok: true, leave() { if (!left) { left = true; active--; } } };
    },
    /** {ok:true, leave()} when the member's request may run now; {ok:false, retryAfter} (whole seconds) otherwise. */
    enter(userId) {
      const t = now();
      if (active >= maxActive) return busy(1);
      let m = members.get(userId);
      if (!m) {
        if (members.size >= maxIdentities) prune(t);
        if (members.size >= maxIdentities) return busy(1);
        m = { tokens: burst, at: t, active: 0 };
        members.set(userId, m);
      } else refill(m, t);
      if (m.active >= perUserActive) return busy(1);
      if (m.tokens < 1) return busy(Math.max(1, Math.ceil((1 - m.tokens) / perMs / 1000)));
      m.tokens -= 1; m.active++; active++;
      let left = false;
      return { ok: true, leave() { if (!left) { left = true; m.active--; active--; } } };
    },
  };
}

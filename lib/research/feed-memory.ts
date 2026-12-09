/** The last full answers of /api/research/news and /api/research/company-wire this tab read (speed-1209, owner: 監視22銘柄's 「新着 N」 tags
 * appeared about a second after the list): the menus' alert check (app/research/use-alerts-unread.ts) already reads both feeds on every page,
 * so the 監視22銘柄 list opened later in the same tab counts its new items from that answer at once, then reads the feeds itself as before.
 * Memory only, never stored; a FREE answer (a read that raced the sign-in renewal) is never kept. */
export const FEED_MEMORY_MS = 120_000;
type Feeds = { at: number; news: unknown; wire: unknown };
let kept: Feeds | null = null;
export function rememberFeeds(news: unknown, wire: unknown, at = Date.now()) {
  if (news && typeof news === "object" && wire && typeof wire === "object") kept = { at, news, wire };
}
export function recentFeeds(now = Date.now(), maxAge = FEED_MEMORY_MS): Feeds | null {
  return kept && now - kept.at >= 0 && now - kept.at < maxAge ? kept : null;
}
export function forgetFeeds() { kept = null; }

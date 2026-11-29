/** Which view a 速報 answer carries (`full` or `free`), sent beside it so the page can tell a FREE answer apart (PRO audit, Nov 29).
 * Kept free of other imports: the home page's first script reads it. */
export const ALERTS_ACCESS_HEADER = "X-Tech-Alerts-Access";
export type AlertsAccess = "full" | "free";
export const alertsAccessHeader = (full: boolean): Record<string, AlertsAccess> => ({ [ALERTS_ACCESS_HEADER]: full ? "full" : "free" });
export function servedAccess(headers: Pick<Headers, "get"> | null | undefined): AlertsAccess | null {
  const value = headers?.get(ALERTS_ACCESS_HEADER);
  return value === "full" || value === "free" ? value : null;
}
/** PRO audit, Nov 29: a PRO member opening 速報 got FREE answers (2 pages instead of 9) because the first reads reached the server
 * before the browser had renewed its sign-in; the company headlines then stayed FREE for a whole minute. Once the membership check
 * confirms full access, an answer that came back FREE is read again at once, at most `FULL_REREAD_LIMIT` times in a row. */
export const FULL_REREAD_LIMIT = 3;
export function needsFullReread(viewerFull: boolean, membershipSettled: boolean, served: AlertsAccess | null, rereads: number): boolean {
  return viewerFull && membershipSettled && served === "free" && rereads < FULL_REREAD_LIMIT;
}

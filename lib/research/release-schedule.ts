import { calendarEvents, claimsReleases, dateOnlyEvents, indicatorReleases } from "./calendar.ts";

export type ReleaseWatchEvent = {
  id: string; kind: "earnings" | "economic"; ticker?: string; indicator?: string;
  /** "release": results are due at `at`; "call": results are due before the call at `at`. */
  phase: "release" | "call"; at: string; titleJa: string;
  /** The time is an estimate (U.S. market close); the "not published" alert waits longer. */
  approximate?: true;
};

/** The monitor's release watch mirrors every timed calendar event. */
/** 16:00 Eastern on the day of `startsAt`, as an instant. */
function marketClose(startsAt: string): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(startsAt));
  for (const offset of ["-04:00", "-05:00"]) {
    const candidate = new Date(`${day}T16:00:00${offset}`);
    const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hour12: false }).format(candidate);
    if (hour === "16") return candidate.toISOString();
  }
  throw new Error("market-close-unresolved");
}

export function releaseSchedule(): ReleaseWatchEvent[] {
  return calendarEvents.flatMap(event => {
    const indicator = event.kind === "economic" ? event.id.split("-")[0] : undefined;
    const phase = /-(?:call|webcast)$/.test(event.id) ? "call" as const : "release" as const;
    const base: ReleaseWatchEvent = {
      id: event.id, kind: event.kind,
      ...(event.ticker ? { ticker: event.ticker } : {}),
      ...(indicator ? { indicator } : {}),
      phase, at: new Date(event.startsAt).toISOString(), titleJa: event.title.ja,
    };
    // Oct 15: after-close companies are watched from the market close, not only from the call.
    return event.afterClose && event.ticker
      ? [base, { id: `${event.id}-close`, kind: "earnings" as const, ticker: event.ticker, phase: "release" as const,
          at: marketClose(event.startsAt), titleJa: `${event.title.ja.replace(/ 決算説明会.*$/, "")} 決算（米国市場終了後）`, approximate: true as const }]
      : [base];
  }).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

const alertTitles: Record<string, string> = {
  claims: "米国新規失業保険申請件数", gdp: "米国GDP", retail: "米国小売売上高", ism: "ISM製造業景況指数", ismsvc: "ISM非製造業景況指数", fomc: "FOMC 声明発表",
};
/** 14:00 Eastern on `day` (the FOMC statement's usual time), as an instant. */
function easternTwoPm(day: string): string {
  for (const offset of ["-04:00", "-05:00"]) {
    const candidate = new Date(`${day}T14:00:00${offset}`);
    const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hour12: false }).format(candidate);
    if (hour === "14") return candidate.toISOString();
  }
  throw new Error("fomc-time-unresolved");
}

/** Dec 2 (owner: ADP's November result never appeared and nobody was told): the indicators whose releases are not timed calendar rows
 * (weekly claims, GDP, retail sales, ISM manufacturing and services, and the FOMC meetings, which the calendar shows by date only) are watched by the monitor for the
 * 「【異常】結果が未掲載」 alert only. Kept apart from `events`, which the weekly issue reads as next week's agenda. */
export function indicatorAlertSchedule(): ReleaseWatchEvent[] {
  const timed = [...indicatorReleases, ...claimsReleases].map(({ id, at }) => {
    const indicator = id.split("-")[0];
    return { id, kind: "economic" as const, indicator, phase: "release" as const, at: new Date(at).toISOString(), titleJa: alertTitles[indicator] };
  });
  const fomc = dateOnlyEvents.filter(event => event.id.startsWith("fomc-")).map(event => ({
    id: `${event.id}-statement`, kind: "economic" as const, indicator: "fomc", phase: "release" as const, at: easternTwoPm(event.date), titleJa: alertTitles.fomc,
  }));
  return [...timed, ...fomc].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

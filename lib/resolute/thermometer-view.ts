import { bandOf, type Temperature, type ThermometerIndex } from './thermometer.ts';
import type { BigDrop, SimilarHistory } from './similar-days.ts';

export type ThermometerSnapshot = {
 asOf: string;
 validUntil?: number;
 nas100: Temperature | {status: 'unavailable'; reason: string};
 sox: Temperature | {status: 'unavailable'; reason: string};
 vix: {status: 'ready'; asOf: string; level: number; percentile: number} | {status: 'unavailable'; reason: string};
 /** Close-to-close basket moves on asOf (Shock Gauge stars). Absent on snapshots stored before Nov 2026. */
 moves?: {nas100: DailyMoveReading | null; sox: DailyMoveReading | null};
 /** Shock Gauge inputs for the last sessions up to asOf (Nov 25): typical move, constituents up/down, fear index. */
 /** About three months of each basket's daily level up to asOf (home chart line, Nov 25). Absent on older snapshots. */
 trail?: {nas100: {date: string; close: number}[] | null; sox: {date: string; close: number}[] | null};
 shock?: Record<string, {nas100: ShockReadingView | null; sox: ShockReadingView | null; fear: {date: string; level: number; previousLevel: number} | null}>;
 /** 今夜のひと息「今日と似た日」(Nov 25): days in the past ten years that moved like asOf, per basket (similar-days.ts). */
 history?: {nas100: SimilarHistory | null; sox: SimilarHistory | null};
 /** The past ten years' big falls and the time each took to recover (first open of 今夜のひと息). */
 drops?: {nas100: BigDrop[] | null; sox: BigDrop[] | null};
};
export type DailyMoveReading = {date: string; previousDate: string; changePercent: number};
export type ShockReadingView = DailyMoveReading & {typicalPercent: number; up: number; down: number; total: number};
export const temperatureLabels = {
 ja: ['冷えている', 'やや冷えている', '平常', 'やや熱い', '熱い'],
 en: ['Cool', 'Slightly cool', 'Normal', 'Slightly hot', 'Hot'],
} as const;
/** Only the selected index may populate its gauge. Missing data never borrows another index. */
export function gaugeReading(snapshot: ThermometerSnapshot | undefined, index: ThermometerIndex) {
 const reading = snapshot?.[index];
 if (!reading || reading.status !== 'ready' || reading.index !== index || reading.asOf !== snapshot?.asOf ||
     !Number.isFinite(reading.score) || reading.score < 0 || reading.score > 100 ||
     reading.band !== bandOf(reading.version, reading.score) ||
     !Number.isFinite(reading.drawdownPercent) || !Number.isFinite(reading.deviationPercent)) return null;
 return reading;
}
export function gaugeStatus(snapshot: ThermometerSnapshot | undefined, index: ThermometerIndex, en: boolean) {
 const reading = snapshot?.[index];
 if (!reading || reading.status === 'unavailable' && reading.reason === 'not-configured') return en ? 'Coming soon.' : '準備中です。';
 if (reading.status === 'unavailable' && reading.reason === 'insufficient-history') return en ? 'Waiting for sufficient history.' : '判定に必要な履歴が不足しています。';
 if (reading.status === 'unavailable' && reading.reason === 'stale-data') return en ? 'Waiting for confirmed closing data.' : '確定終値の更新を待っています。';
 return en ? 'The reading is currently unavailable.' : '現在の判定を取得できません。';
}

/** The same boundary clears all readings on both screens, without inventing a date. */
export function expireThermometerSnapshot(snapshot: ThermometerSnapshot | undefined, now: number): ThermometerSnapshot | undefined {
 if (!snapshot || snapshot.validUntil === undefined || Number.isFinite(snapshot.validUntil) && now < snapshot.validUntil) return snapshot;
 const absent = {status:'unavailable' as const,reason:'stale-data'};
 return {asOf:snapshot.asOf,validUntil:snapshot.validUntil,nas100:absent,sox:absent,vix:absent};
}

/** Coming back to the home (owner, Dec 14: after 衝撃度チェッカー the 相場の温度 card stayed at 「準備中」). A page drawn without a
 * snapshot from the server (e.g. the sign-in cookie still refreshing) asks the server again unless this tab still holds one that has
 * not expired; a snapshot from the server is used as it is. */
export function thermometerNeedsReload(server: ThermometerSnapshot | undefined, kept: ThermometerSnapshot | undefined, now: number): boolean {
 if (server) return false;
 if (!kept) return true;
 return kept.validUntil !== undefined && !(Number.isFinite(kept.validUntil) && now < kept.validUntil);
}

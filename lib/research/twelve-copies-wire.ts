import { gunzipSync, gzipSync } from "node:zlib";

/** How a durable copy travels to the Railway monitor (lib/research/twelve-copies.ts; no server-only import, so it can be tested directly).
 * A value over COMPRESS_AT bytes of JSON is sent gzip-compressed and base64-encoded ({"$gz": ...}); one over PART_BYTES even then is sent in
 * parts the monitor puts together (its gateway takes 64 KB request bodies; scripts/research/twelve_copies.py MAX_VALUE_BYTES = 48 KB). */
export const COMPRESS_AT = 16 * 1024, PART_BYTES = 40 * 1024, MAX_PARTS = 32;

/** How long one request of the comparison's copies may take (lib/research/twelve-copies.ts). Dec 8 (PRO check, 08:22 and 09:55 UTC): with
 *  1.5 seconds, AAPL's and MSFT's price series were lost although the monitor held them. At 09:55:36 five reads took the monitor 1.55-1.57 s
 *  (four logged as 499, client gone); at 08:22 the monitor answered every read in under 0.3 s, so the 1.5 s ran out inside the site's own
 *  function, busy with the SEC's multi-megabyte figures of both companies at the same moment. A few seconds cost a member nothing next to
 *  a "—". */
export const READ_TIMEOUT_MS = 4_000, WRITE_TIMEOUT_MS = 6_000;
/** A comparison copy (price series, statistics, statements) is asked this many times while the monitor does not answer. */
export const COMPARE_READ_ATTEMPTS = 3;
/** A copy the background job writes is sent this many times while the monitor does not answer (Dec 8, 00:02:09 and 08:20:05 UTC: two
 *  writes timed out at 1.5 s and were lost). The monitor keeps the newest copy per key, so a copy sent twice changes nothing. */
export const WRITE_ATTEMPTS = 3;
export type Wire = { value: unknown } | { chunks: string[] };
export function encodeValue(value: unknown): Wire | null {
  const text = JSON.stringify(value ?? null);
  if (text.length < COMPRESS_AT) return { value: value ?? null };
  const packed = gzipSync(Buffer.from(text, "utf8")).toString("base64");
  if (packed.length <= PART_BYTES) return { value: { $gz: packed } };
  const chunks: string[] = [];
  for (let i = 0; i < packed.length; i += PART_BYTES) chunks.push(packed.slice(i, i + PART_BYTES));
  return chunks.length <= MAX_PARTS ? { chunks } : null;
}
export function decodeValue(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as { $gz?: unknown }).$gz === "string")
    return JSON.parse(gunzipSync(Buffer.from((value as { $gz: string }).$gz, "base64")).toString("utf8"));
  return value;
}

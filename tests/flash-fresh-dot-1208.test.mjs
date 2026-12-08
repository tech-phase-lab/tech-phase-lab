import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Owner, Dec 8: 「30分以内のニュースは光る」 — a 速報 row published within 30 minutes keeps its mint dot even after the page was opened.
test('速報: rows published within 30 minutes are marked, besides those new since the last visit', () => {
  const page = readFileSync(new URL('../app/research/news/flash-page.tsx', import.meta.url), 'utf8');
  assert.match(page, /const FRESH_DOT_MS = 30 \* 60_000;/);
  assert.match(page, /withinHalfHour\(row\) \|\| \(seenAtLoad !== null && isFreshItem\(/);
  assert.match(page, /age < FRESH_DOT_MS && !lateDetection\(row\.at, row\.observedAt\)/);
});

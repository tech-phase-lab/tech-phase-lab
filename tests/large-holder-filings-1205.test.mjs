import test from 'node:test';
import assert from 'node:assert/strict';
import { wireStories, isNotNews } from '../lib/research/wire-stories.ts';
import { flashRows } from '../lib/research/flash-rows.ts';
import { parseCompanyWire } from '../lib/research/company-wire.ts';

// Owner, Dec 3: a Schedule 13G / 13D on a watched company is a company headline (scripts/research/large_holder_filings.py, source "sec").
// The monitor writes the Japanese title itself; the site shows it where company headlines appear (監視22銘柄 and ハイテク速報).
const row = (id, titleEn, titleJa, publishedAt = '2026-12-02T21:08:40+00:00') => ({ id, titleEn, titleJa, shortJa: null,
  publisher: 'SEC EDGAR (Schedule 13G)', origin: 'third-party', url: `https://www.sec.gov/Archives/edgar/data/1513845/${id}/xslSCHEDULE_13G_X02/primary_doc.xml`,
  publishedAt, source: 'sec' });

test('a large-holder filing row passes the company headline checks and reaches ハイテク速報 in both languages', () => {
  const feed = parseCompanyWire({ ok: true, items: { NBIS: [row('000159588826000174', 'Jane Street discloses 5.8% stake in Nebius (NBIS)', 'ジェーン・ストリートがNBIS株を5.8%保有')] } });
  assert.equal(feed.items.NBIS[0].source, 'sec');
  for (const [lang, title] of [['ja', 'ジェーン・ストリートがNBIS株を5.8%保有'], ['en', 'Jane Street discloses 5.8% stake in Nebius (NBIS)']]) {
    assert.deepEqual(wireStories(feed.items, lang).map(story => story.title), [title], lang);
    assert.deepEqual(flashRows(null, feed.items, lang).map(r => r.title), [title], lang);
  }
});

test('every title shape the monitor writes is news to the site', () => {
  for (const title of ['Jane Street discloses 5%+ stake in NVIDIA (NVDA)', "Vanguard's NVIDIA (NVDA) stake now 9.32%",
    "Goldman Sachs' Nebius (NBIS) stake falls below 5% (4.2%)", 'SK hynix discloses 9.1% stake in NVIDIA (NVDA) (13D)',
    'Vanguard amends large-holder filing on NVIDIA (NVDA)', 'ジェーン・ストリートがNVDA株を5%超保有', 'バンガードのNVDA株保有比率が9.32%に',
    'ゴールドマン・サックスのNBIS株保有比率が5%未満に（4.2%）', 'SKハイニックスがNVDA株を9.1%保有（13D）']) {
    assert.equal(isNotNews(title), false, title);
  }
});

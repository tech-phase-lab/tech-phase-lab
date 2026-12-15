// Owner, Dec 15 (「いらないニュース結構入ってる」「外してよ」): Google's own blog (blog.google, publisher "Alphabet / Google") follows the
// company-blog rule: ハイテク速報 lists its posts only when they announce something.
import assert from 'node:assert/strict';
import test from 'node:test';
import { blogWithoutAnnouncement } from '../lib/research/news-presentation.ts';

const item = (title, url = 'https://blog.google/company-news/outreach-and-initiatives/x/') => ({ id: title, title, publisher: 'Alphabet / Google', url, tickers: ['GOOGL'] });

test('blog.google posts without an announcement are left out', () => {
  for (const title of ['3 things we learned from 60 million AI interactions', 'We’re supporting Georgia’s working forests and building with local timber.', '14 of the top Nano Banana trends of 2026'])
    assert.equal(blogWithoutAnnouncement(item(title)), true, title);
});

test('blog.google announcements stay, and Google pages off the blog are not affected', () => {
  for (const title of ['Google announces Gemini 4 series', 'Alphabet to acquire Wiz for $32 billion']) assert.equal(blogWithoutAnnouncement(item(title)), false, title);
  assert.equal(blogWithoutAnnouncement(item('3 things we learned from 60 million AI interactions', 'https://abc.xyz/investor/news/x/')), false);
});

// 決算の深掘り, new design (owner, Dec 18, deep-dive-all-1218): the view built from the code's facts, the owner-only gate, dive-thin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deepDiveView, parseDeepCopy, parseDeepFacts, derive, factsFromDive, mergeFacts } from '../lib/research/deep-dive.ts';
import { autoDiveMemberAllowed, deepDiveAllowed, ownerViewer, DEEP_DIVE_PRO_VISIBLE } from '../lib/research/deep-dive-access.ts';
import { diveDepth, oldShape } from '../lib/research/company-earnings-live.ts';
import { validateCompanyDive, DIVE_TICKERS } from '../lib/research/company-dive.ts';
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../lib/membership/entitlements.ts';

const read = path => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const labels = { margin: { ja: '調整後粗利益率', en: 'Adj. gross margin' }, eps: { ja: '調整後EPS', en: 'Adjusted EPS' } };
const muFacts = parseDeepFacts(read('lib/research/deep-dive/facts/MU.json'));
const muCopy = parseDeepCopy(read('lib/research/deep-dive/authored/MU.json').copy);
const mu = lang => deepDiveView({ ticker: 'MU', name: 'Micron', period: muFacts.period, releasedOn: '2026-12-17', facts: muFacts, copy: muCopy, band: null, labels }, lang);
const company = (ticker, copy = null) => {
  const dive = validateCompanyDive(read(`lib/research/dives/${ticker}.json`), ticker);
  const facts = mergeFacts(factsFromDive(dive), parseDeepFacts(read(`lib/research/deep-dive/facts/${ticker}.json`)));
  return deepDiveView({ ticker, name: dive.name, period: dive.period, releasedOn: dive.releasedOn, facts, copy, band: null, labels: dive.labels }, 'ja');
};

test('MU: the six numbers and their notes are the values of INSTRUCTIONS 4-2 / 4-3', () => {
  const c = mu('ja').conclusion;
  assert.deepEqual(c.big.map(t => [t.label, t.value + t.unit, t.note]), [
    ['売上高', '636.1億ドル', '予想を3.4%上回る'], ['調整後EPS', '39.93ドル', '予想を4.7%上回る'], ['次期の売上見通し', '665〜695億ドル', '中央値680億ドル 前期比 +6.9%']]);
  assert.deepEqual(c.small.map(t => [t.label, t.value + t.unit, t.note, t.tone]), [
    ['営業キャッシュフロー', '482.5億ドル', '前期比 +9.7%', 'up'], ['調整後フリーキャッシュフロー', '365.2億ドル', '過去最高', 'gold'], ['調整後粗利益率', '87.0%', '予想を0.75P上回る', 'up']]);
  assert.equal(c.small[1].short, '調整後FCF');
  assert.equal(c.note, '予想との比較は 前回の決算で会社が示した範囲の中央値が基準');
  assert.equal(c.headline, '売上とEPSは予想超え 伸びは加速');
  assert.equal(mu('en').conclusion.note, 'Compared with the midpoint of the range the company gave last quarter');
});

test('MU: 伸びは鈍ったのか, 伸びの中身, the cycle and the cash card carry the chapter 5 values', () => {
  const v = mu('ja');
  assert.equal(v.growth.kind, 'weeks');
  assert.deepEqual(v.growth.bars.map(b => [b.label, b.sub, b.value]), [['2026年度3Q', '13週', '31.9'], ['4Q', '14週', '38.7'], ['2027年度1Q', '13週', '48.9']]);
  assert.deepEqual(v.growth.tags, ['+21.5%', '+26.3%']);
  assert.deepEqual(v.growth.rows.map(r => r.value), ['+30.8% → +17.3%', '+21.5% → +26.3%']);
  assert.equal(v.mix.subtitle, '売上の増加分 93.8億ドルの部門別の内訳(前期比)');
  assert.deepEqual(v.mix.segments.map(s => [s.name, s.delta, s.shareText]), [
    ['クラウドメモリー', '+46.3億ドル', '49%'], ['コアデータセンター', '+28.9億ドル', '31%'], ['車載・組み込み', '+15.0億ドル', '16%'], ['モバイル・PC', '+3.7億ドル', null]]);
  assert.deepEqual(v.cycle.rows.map(r => [r.before, r.after]), [['今期 +17.3%', '次期の見通し +6.9%'], ['前期 19.9%', '今期 18.4%'], ['前期 129日', '今期 115日']]);
  assert.deepEqual(v.cash.stats.map(s => s.value + s.unit), ['1,191.5億ドル', '+360億ドル', '0.15ドル']);
  assert.deepEqual(v.themes.map(t => t.title), ['DRAMとNAND', 'メモリー需給 2027〜2028年', '顧客が前払いで供給を押さえている']);
  assert.deepEqual(v.branches.boxes.map(b => b.label), ['想定どおり', '上振れ', '見直し']);
  const d = derive(muFacts);
  assert.deepEqual([d.vsPrior.revenue, d.vsPrior.eps, d.vsPrior.grossMarginPoints, d.outlook.qoq, d.operatingQoq, d.revenueQoq], [3.4, 4.7, 0.75, 6.9, 9.7, 17.3]);
});

test('a calendar-quarter company shows 売上の推移 instead of 伸びは鈍ったのか; 13 weeks after 13 weeks too', () => {
  for (const ticker of ['GOOGL', 'NVDA']) {
    const v = company(ticker);
    assert.equal(v.growth.kind, 'trend', ticker);
    assert.equal(v.growth.title, '売上の推移');
    assert.equal(v.growth.bars.length, 5);
    assert.ok(v.parts.some(p => p.name === '伸びは鈍ったのか' && !p.shown));
  }
  assert.deepEqual(company('GOOGL').mix.segments.map(s => s.name), ['グーグルクラウド', 'グーグルサービス']);
});

test('a part without its figures is left out whole, never empty; the conclusion numbers always stay', () => {
  const bare = { ...muFacts, cash: null, inventoryDays: null, priorGuidance: null, segments: null, quarters: muFacts.quarters.slice(-2) };
  const v = deepDiveView({ ticker: 'MU', name: 'Micron', period: bare.period, releasedOn: '2026-12-17', facts: bare, copy: null, band: null, labels }, 'ja');
  assert.equal(v.conclusion.big.length, 3);
  assert.equal(v.conclusion.big[0].note, '前期比 +17.3%');  // no previous range: the note becomes the change from last quarter
  assert.equal(v.conclusion.big[1].note, null);
  assert.equal(v.conclusion.note, null);
  assert.deepEqual(v.conclusion.small.map(t => t.key), ['margin']);
  for (const part of ['growth', 'mix', 'cycle', 'cash', 'branches', 'band']) assert.equal(v[part], null, part);
  assert.deepEqual(v.themes, []);
});

test('words with the banned comparisons, triangles, manual breaks or cut text are not shown', () => {
  const copy = parseDeepCopy({ headline: { ja: '売上は今回比で増加', en: 'x' }, bullets: [{ ja: '見通しの上限を6.1億ドル上回る', en: 'x' }, { ja: '前期比 ▲0.8%', en: 'x' },
    { ja: '改行\nあり', en: 'x' }, { ja: '途中で…', en: 'x' }, { ja: '予想を3.4%上回る', en: 'Beat by 3.4%' }], themes: [], branches: [] });
  assert.equal(copy.headline, null);
  assert.deepEqual(copy.bullets.map(b => b.ja), ['予想を3.4%上回る']);
});

test('the new section: the owner accounts always (not in the FREE preview); PRO members for the companies the switch lists (MU now)', () => {
  const until = Date.now() + 3_600_000;
  for (const userId of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    for (const ticker of ['MU', 'NVDA']) assert.equal(deepDiveAllowed({ status: 'signed-in', plan: 'pro', userId, accessExpiresAt: until }, ticker), true);
    assert.equal(deepDiveAllowed({ status: 'signed-in', plan: 'free', userId, testing: true }, 'MU'), false);
    assert.equal(ownerViewer({ status: 'signed-in', plan: 'pro', userId }), true);
  }
  const member = { status: 'signed-in', plan: 'pro', userId: 'user_member', accessExpiresAt: until };
  assert.equal(deepDiveAllowed(member, 'MU'), true);
  assert.equal(deepDiveAllowed(member, 'NVDA'), false);
  assert.equal(deepDiveAllowed({ ...member, accessExpiresAt: Date.now() - 1 }, 'MU'), false);
  assert.equal(deepDiveAllowed({ status: 'signed-out', plan: 'free' }, 'MU'), false);
  assert.equal(deepDiveAllowed({ status: 'signed-in', plan: 'free', userId: 'user_free' }, 'MU'), false);
  assert.equal(ownerViewer(member), false);
  assert.deepEqual(read('lib/research/deep-dive/release.json'), { proVisible: ['MU'] });
  assert.deepEqual([...DEEP_DIVE_PRO_VISIBLE], ['MU']);
});

test('members read only the approved words: the loader puts the approved sample first and gives a model\'s words to the owner only', () => {
  const server = fs.readFileSync(new URL('../lib/research/deep-dive.server.ts', import.meta.url), 'utf8');
  assert.match(server, /copy = approved \?\? \(owner \|\| published \? copy : null\);/);
  assert.match(server, /deepDiveAllowed\(member, ticker, now\)/);
  // a company not listed opens to members only through an automatic draft the monitor published (auto_dive.py), with its words
  assert.match(server, /if \(!listed && !autoDiveMemberAllowed\(member, now\)\) return null;/);
  assert.match(server, /if \(!listed && !\(published && copy\)\) return null;/);
  assert.match(server, /published = fromMonitor\.memberVisible;/);
  assert.equal(muCopy.headline.ja, '売上とEPSは予想超え 伸びは加速');
});

test('dive-thin: three cards, or a segment the previous quarter had, is thin; every committed dive passes the old rule', () => {
  const dive = validateCompanyDive(read('lib/research/dives/AMD.json'), 'AMD');
  const thick = oldShape(dive);
  assert.equal(diveDepth(thick, null), true);
  assert.equal(diveDepth(thick, thick), true);
  const three = { ...thick, old: { ...thick.old, cards: { ...thick.old.cards, next: undefined } } };
  assert.equal(diveDepth(three, null), false);
  assert.equal(diveDepth({ ...thick, items: { ...thick.items, segments: 2 } }, thick), false);
  assert.equal(diveDepth({ ...thick, items: { ...thick.items, guidance: false } }, thick), false);
  const fresh = { old: null, fresh: { headline: true, bullets: 2, numbers: 6, themes: 3, branches: 3 }, items: thick.items };
  assert.equal(diveDepth(fresh, fresh), true);
  assert.equal(diveDepth({ ...fresh, fresh: { ...fresh.fresh, themes: 1 } }, null), false);
  assert.equal(diveDepth({ ...fresh, fresh: { ...fresh.fresh, numbers: 4 } }, fresh), false);
  for (const ticker of DIVE_TICKERS) assert.equal(diveDepth(oldShape(validateCompanyDive(read(`lib/research/dives/${ticker}.json`), ticker)), null), true, ticker);
  // Dec 18 incident: the monitor's generated draft carries no segment table (segments: null) and is not judged against the file's segments
  const avgo = validateCompanyDive(read('lib/research/dives/AVGO.json'), 'AVGO');
  assert.ok(avgo.numbers.segments.length >= 1);
  const generated = oldShape({ ...avgo, numbers: { ...avgo.numbers, segments: null } });
  assert.equal(generated.items.segments, null);
  assert.equal(diveDepth(generated, oldShape(avgo)), true);
  assert.equal(diveDepth({ ...generated, items: { ...generated.items, guidance: false } }, oldShape(avgo)), false);
  // the new design takes up to eight theme cards (MAX_THEMES), not four
  assert.equal(diveDepth({ ...fresh, fresh: { ...fresh.fresh, themes: 8 } }, fresh), true);
  assert.equal(diveDepth({ ...fresh, fresh: { ...fresh.fresh, themes: 9 } }, fresh), false);
});

test('no manual breaks or position fixing in the new section, and the banned wording is nowhere in the site copy', () => {
  const tsx = fs.readFileSync(new URL('../app/research/companies/deep-dive.tsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../app/research/companies/deep-dive.module.css', import.meta.url), 'utf8');
  assert.doesNotMatch(tsx, /<br|\\n/);
  assert.doesNotMatch(css, /nowrap|text-wrap\s*:\s*balance|letter-spacing\s*:\s*-/);
  const draft = JSON.stringify(read('lib/research/deep-dive/authored/MU.json'));
  assert.doesNotMatch(draft, /今回比|見通しの上限を/);
});

test('PC: the section takes the content column like the cards above it, never a narrow fixed column (owner, Dec 19)', () => {
  const css = fs.readFileSync(new URL('../app/research/companies/deep-dive.module.css', import.meta.url), 'utf8');
  const dive = css.match(/\n\.dive\{([^}]*)\}/);
  assert.ok(dive, '.dive rule');
  assert.doesNotMatch(dive[1], /max-width|(?:^|;)width\s*:/);
  // the phone layout keeps its own block (one card per row)
  assert.match(css, /@media\(max-width:600px\)\{\s*\.grid\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test('hand-written words (deep-dive/authored): the site keeps every part of every file, and only MU reaches members', async () => {
  const { STORED_AUTHORED } = await import('../lib/research/deep-dive-stored.ts');
  const dir = new URL('../lib/research/deep-dive/authored/', import.meta.url);
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.replace('.json', '')).sort();
  assert.equal(files.length, 22);
  assert.deepEqual(Object.keys(STORED_AUTHORED).sort(), files);
  for (const ticker of files) {
    const raw = read(`lib/research/deep-dive/authored/${ticker}.json`);
    assert.equal(raw.ticker, ticker);
    const copy = parseDeepCopy(raw.copy);
    assert.ok(copy.headline, `${ticker} headline`);
    assert.equal(copy.bullets.length, raw.copy.bullets.length, `${ticker} bullets`);
    assert.equal(copy.themes.length, raw.copy.themes.length, `${ticker} themes`);
    raw.copy.themes.forEach((theme, i) => {
      const kept = copy.themes[i];
      assert.equal(kept.title.ja, theme.title.ja, `${ticker} theme ${i}`);
      for (const k of ['columns', 'points', 'stats', 'readings']) assert.equal(kept[k].length, (theme[k] ?? []).length, `${ticker} theme ${i} ${k}`);
      assert.equal(kept.bullets.length, (theme.bullets ?? []).length, `${ticker} theme ${i} bullets`);
    });
    assert.equal(copy.branches.length, 3, `${ticker} branches`);
    raw.copy.branches.forEach((b, i) => assert.equal(copy.branches[i].conditions.length, b.conditions.length, `${ticker} branch ${i}`));
    if (raw.copy.cash) assert.equal(copy.cash.readings.length + copy.cash.notes.length, raw.copy.cash.readings.length + raw.copy.cash.notes.length, `${ticker} cash`);
    if (raw.copy.cycle) assert.equal(copy.cycle.readings.length, raw.copy.cycle.readings.length, `${ticker} cycle`);
    if (raw.copy.mix) assert.equal(copy.mix?.readings.length, raw.copy.mix.readings.length, `${ticker} mix`);
  }
  // owner, Dec 18: the 21 others stay owner-only until the owner approves them
  assert.deepEqual(DEEP_DIVE_PRO_VISIBLE, ['MU']);
});

test('automatic drafts (auto_dive.py): only PRO members, never FREE, signed-out or the owner\'s FREE preview, and the monitor decides when', () => {
  const pro = { status: 'signed-in', plan: 'pro', userId: 'user_member', accessExpiresAt: Date.now() + 3_600_000 };
  assert.equal(autoDiveMemberAllowed(pro), true);
  assert.equal(autoDiveMemberAllowed({ ...pro, accessExpiresAt: Date.now() - 1 }), false);
  assert.equal(autoDiveMemberAllowed({ status: 'signed-in', plan: 'free', userId: 'user_free' }), false);
  assert.equal(autoDiveMemberAllowed({ status: 'signed-out', plan: 'free' }), false);
  assert.equal(autoDiveMemberAllowed({ status: 'signed-in', plan: 'pro', userId: OWNER_ACCOUNT_ID, testing: true }), false);
  const server = fs.readFileSync(new URL('../lib/research/deep-dive.server.ts', import.meta.url), 'utf8');
  assert.match(server, /memberVisible: auto && it\?\.memberVisible === true/);
  assert.match(server, /\["deep-analysis-drafts", \{ subject: ticker \}, true\]/);
});

test('現金の使い道: the card stands on checked words alone, with one figure or none, and never shows an empty tile row', () => {
  for (const ticker of ['ANET', 'ASML', 'MSFT', 'SNDK', 'TSM']) {
    const raw = read(`lib/research/deep-dive/authored/${ticker}.json`);
    const view = company(ticker, parseDeepCopy(raw.copy));
    assert.ok(view.cash, ticker);
    assert.equal(view.cash.readings.length, raw.copy.cash.readings.length, ticker);
    assert.ok(view.cash.stats.length <= 3, ticker);
  }
  const bare = company('ANET', null);
  assert.equal(bare.cash, null);  // no words and fewer than two figures: no card
  const tsx = fs.readFileSync(new URL('../app/research/companies/deep-dive.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /c\.stats\.length > 0 && <div/);
  assert.match(tsx, /repeat\(\$\{c\.stats\.length\}, minmax\(0, 1fr\)\)/);
});

test('the automatic draft\'s hold button: owner accounts only, on the automatic draft only, through an origin-checked owner route', () => {
  const server = fs.readFileSync(new URL('../lib/research/deep-dive.server.ts', import.meta.url), 'utf8');
  assert.match(server, /if \(approved \|\| !owner \|\| !copy\) auto = null;/);
  const tsx = fs.readFileSync(new URL('../app/research/companies/deep-dive.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /\{input\.auto && <AutoDiveHold /);
  const route = fs.readFileSync(new URL('../app/api/research/auto-dive/hold/route.ts', import.meta.url), 'utf8');
  assert.match(route, /request\.headers\.get\("origin"\) !== new URL\(request\.url\)\.origin/);
  assert.match(route, /!member\.isAdmin \|\| !member\.ownerAccount \|\| member\.testing === true/);
  assert.match(route, /\/admin\/auto-dive\/hold/);
  assert.match(route, /RESEARCH_EDITOR_TOKEN/);
  assert.match(route, /typeof input\.release !== "boolean"/);
});

test('more theme cards (owner, Dec 18): up to eight themes reach the page in order, and a figure card keeps its bullets', () => {
  const raw = read('lib/research/deep-dive/authored/GEV.json');
  assert.equal(raw.copy.themes.length, 8);
  const view = company('GEV', parseDeepCopy(raw.copy));
  assert.deepEqual(view.themes.map(t => t.title), raw.copy.themes.map(t => t.title.ja));
  const nvda = parseDeepCopy(read('lib/research/deep-dive/authored/NVDA.json').copy);
  const china = company('NVDA', nvda).themes.find(t => t.kind === 'stats3' && t.bullets.length);
  assert.ok(china, 'a figure card with bullets');
  const page = fs.readFileSync(new URL('../app/research/companies/deep-dive.tsx', import.meta.url), 'utf8');
  assert.match(page, /th\.kind === "stats3" && <Bullets items=\{th\.bullets\} \/>/);
  assert.match(page, /order\.length - 1 && order\.length % 2 === 1/, 'an odd last card takes the whole width');
});

// Owner, Dec 18: 「とりあえず新しくしたMUはそのまま公開して、考察を作り直したバージョンもみてみたい どっちも見ないと分からないから」.
// The MU analysis written again with Micron's prepared remarks is a draft for the owner accounts only: members never receive it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { draftAnswer, draftSubject, parseDeepAnalysisDrafts } from '../lib/research/deep-analysis-draft.ts';
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../lib/membership/entitlements.ts';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const REMARKS = 'https://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf';
const draft = { id: '0123456789abcdef', kind: 'earnings', subject: 'MU', sourceUrl: 'https://www.sec.gov/Archives/edgar/data/723125/x.htm',
  sourceTitle: 'Micron results', publishedAt: '2026-12-18T02:00:00+00:00', releasedAt: '2026-12-17T21:00:00+00:00', draft: true,
  remarksUrl: REMARKS, headline: { ja: '需給の逼迫は続くか', en: 'Will supply stay tight?' },
  sections: [{ heading: { ja: 'HBM', en: 'HBM' }, ja: 'HBMは完売した。', en: 'HBM is sold out.' }], scenarios: [], unknowns: [], next: [] };
const later = Date.now() + 86_400_000;
const members = {
  pro: { status: 'signed-in', plan: 'pro', accessExpiresAt: later, userId: 'user_member' },
  free: { status: 'signed-in', plan: 'free', userId: 'user_free' },
  signedOut: { status: 'signed-out', plan: 'free', userId: null },
  unavailable: { status: 'unavailable', plan: 'free' },
  ownerPreviewingFree: { status: 'signed-in', plan: 'free', userId: PRODUCTION_OWNER_ACCOUNT_ID, testing: true },
};

test('members, FREE, signed-out readers and the owner previewing FREE get 404 and the monitor is never asked', async () => {
  for (const [name, member] of Object.entries(members)) {
    const answer = await draftAnswer(member, new URLSearchParams('subject=MU'), async () => assert.fail(`${name} reached the monitor`));
    assert.deepEqual(answer, { status: 404, body: { error: 'not-found' } }, name);
    assert.doesNotMatch(JSON.stringify(answer), /下書き|draft"|remarks/i, name);
  }
});

test('either owner account gets the draft, marked as a draft, with the remarks link on the IR file host only', async () => {
  for (const userId of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    const asked = [];
    const answer = await draftAnswer({ status: 'signed-in', plan: 'free', userId }, new URLSearchParams('subject=MU'),
      async subject => { asked.push(subject); return { status: 200, body: { ok: true, items: [draft, { ...draft, id: 'bad' }] } }; });
    assert.equal(answer.status, 200);
    assert.deepEqual(asked, ['MU']);
    const [item] = answer.body.items;
    assert.equal(answer.body.items.length, 1);
    assert.equal(item.draft, true);
    assert.equal(item.remarksUrl, REMARKS);
    assert.equal(item.headline.ja, '需給の逼迫は続くか');
  }
  const [foreign] = parseDeepAnalysisDrafts({ items: [{ ...draft, remarksUrl: 'https://evil.example/x.pdf' }] });
  assert.equal(foreign.remarksUrl, null);
});

test('the site tolerates a monitor without the drafts endpoint (404: no drafts) and a failing one (503); the question is one ticker', async () => {
  const owner = { status: 'signed-in', plan: 'pro', accessExpiresAt: later, userId: PRODUCTION_OWNER_ACCOUNT_ID };
  assert.deepEqual(await draftAnswer(owner, new URLSearchParams('subject=MU'), async () => ({ status: 404, body: null })), { status: 200, body: { items: [] } });
  assert.equal((await draftAnswer(owner, new URLSearchParams('subject=MU'), async () => ({ status: 500, body: null }))).status, 503);
  for (const bad of ['', 'subject=mu', 'subject=MU&kind=earnings', 'subject=TOOLONG']) {
    assert.equal(draftSubject(new URLSearchParams(bad)), null, bad);
    assert.equal((await draftAnswer(owner, new URLSearchParams(bad), async () => assert.fail('asked'))).status, 400, bad);
  }
});

test('the draft has its own route without a shared copy; the members route and its parser never mention drafts', () => {
  const route = read('app/api/research/deep-analysis-draft/route.ts');
  assert.match(route, /draftAnswer\(member/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.match(route, /\/deep-analysis-drafts/);
  assert.doesNotMatch(route, /sharedReader/);
  for (const file of ['app/api/research/deep-analysis/route.ts', 'lib/research/deep-analysis.ts'])
    assert.doesNotMatch(read(file), /draft/i, file);
});

test('the panel shows the draft below the published analysis to the owner only, on the MU page only, labelled 下書き（説明原稿あり）', () => {
  const panel = read('app/research/deep-analysis-panel.tsx');
  assert.match(panel, /下書き（説明原稿あり）/);
  assert.match(panel, /const owner = useOwnerAccount\(\);[\s\S]*if \(!owner\) return;[\s\S]*\/api\/research\/deep-analysis-draft/);
  assert.match(panel, /if \(!owner \|\| !items\.length\) return null;/);
  assert.match(panel, /data-deep-analysis="">[\s\S]*\{ownerDraft && ticker && <OwnerDraft/);
  assert.match(read('app/research/companies/mu-watch.tsx'), /<DeepAnalysisPanel lang=\{lang\} ticker="MU" kind="earnings" embedded ownerDraft\/>/);
  assert.doesNotMatch(read('app/research/companies/company-watch.tsx'), /ownerDraft/);
  assert.doesNotMatch(read('app/research/deep-analysis-panel.module.css'), /draft/i, 'no new styles');
});

test('the monitor approves only Micron prepared-remarks PDFs on its IR file host', () => {
  const mu = JSON.parse(read('lib/research/providers.json')).find(provider => provider.ticker === 'MU');
  assert.ok(mu.allowedHosts.includes('s25.q4cdn.com'));
  const rule = mu.articleRules.find(item => item.host === 's25.q4cdn.com');
  assert.equal(rule.pattern, '^/621799436/files/doc_financials/\\d{4}/q[1-4]/[^/]+\\.pdf$');
});

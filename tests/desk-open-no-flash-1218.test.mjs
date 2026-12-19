// Owner, Dec 18: 「RIZEL'S DESK開くと一瞬だけ書き込みするところに1/6000みたいな昔使ってた文字が出てくる」. Reproduced in Chromium: the device
// still remembered the owner view (member hint) while the account was in another view (FREE preview), so the desk drew the owner's post box
// with its 「0 / 6,000」 counter from that memory and removed it when the page's own membership check answered. The editor (and its counter)
// is now drawn only once this page's check has confirmed the owner view; until then the box is the same empty frame the loading screen uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'https://example.test/research/notes' });
for (const key of ['window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'DOMParser', 'requestAnimationFrame', 'cancelAnimationFrame']) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import('react-dom/client');
const tick = () => new Promise(resolve => setTimeout(resolve, 25));

// Providers, shell and the post box's editor are replaced: the member display reads globalThis.__desk, and the post box is a marker
// carrying the counter text the owner saw.
const stubs = { name: 'desk-stubs', setup(b) {
  b.onResolve({ filter: /^react$/, namespace: 'desk-stub' }, () => ({ path: 'react', external: true }));
  b.onResolve({ filter: /^next\/(image|link)$|\/(identity-provider|research-tool-shell|use-research-language|member-display-provider|notes\/composer|weekly\/composer|text-editor)$/ }, args => ({ path: args.path, namespace: 'desk-stub' }));
  b.onLoad({ filter: /.*/, namespace: 'desk-stub' }, args => ({ loader: 'js', contents:
    args.path === 'next/image' ? `import React from 'react';export default function Image(p){return React.createElement('img',{src:p.src,alt:p.alt})}`
    : args.path === 'next/link' ? `import React from 'react';export default function Link(p){return React.createElement('a',{href:p.href},p.children)}`
    : args.path.endsWith('research-tool-shell') ? `import React from 'react';export default function Shell(p){return React.createElement('main',null,React.createElement('h1',null,p.title),p.children)}`
    : args.path.endsWith('notes/composer') ? `import React from 'react';export default function NoteComposer(){return React.createElement('form',{id:'note-composer'},'0 / 6,000')}`
    : args.path.endsWith('weekly/composer') || args.path.endsWith('text-editor') ? `export default function None(){return null}`
    : `const refresh=async()=>{};export const useIdentityRefresh=()=>refresh,useResearchLanguage=()=>['ja',()=>{}],useMemberDisplay=()=>globalThis.__desk.plan,useMemberSettled=()=>globalThis.__desk.settled,useMemberVerified=()=>globalThis.__desk.verified,useOwnerMode=()=>globalThis.__desk.ownerMode,useOwnerAccount=()=>globalThis.__desk.ownerMode;` }));
  b.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default new Proxy({}, {get: (_, key) => key})', loader: 'js' }));
} };
async function load(path) {
  const dir = await mkdtemp(new URL('../.desk-no-flash-', import.meta.url));
  try {
    const outfile = `${dir}/page.mjs`;
    await build({ entryPoints: [new URL(path, import.meta.url).pathname], bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', outfile, plugins: [stubs] });
    return (await import(pathToFileURL(outfile).href)).default;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const okJson = data => ({ ok: true, status: 200, json: async () => data });
async function mount(Component, props, display, fetch) {
  globalThis.__desk = { plan: 'pro', settled: true, ...display };
  const original = globalThis.fetch;
  globalThis.fetch = async url => fetch(String(url));
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  await act(async () => { root.render(React.createElement(Component, props)); await tick(); });
  return {
    host,
    // A new membership answer: the providers change and the page renders again.
    async set(next) { Object.assign(globalThis.__desk, next); await act(async () => { root.render(React.createElement(Component, { ...props })); await tick(); }); },
    unmount: async () => { await act(async () => root.unmount()); host.remove(); globalThis.fetch = original; },
  };
}
const note = { id: 'note-0000000000000001', kind: 'notes', status: 'published', version: 1, translationStatus: 'ready', titleJa: '', titleEn: '', introJa: '', introEn: '', bodyJa: '今日のひとりごとです。', bodyEn: '', sources: [], publishedAt: '2026-12-18T01:00:00.000Z', updatedAt: '2026-12-18T01:00:00.000Z' };
const initial = { items: [note], access: 'pro', status: 'ready', validUntil: Date.now() + 600_000, reactions: {} };
const posts = async () => okJson({ ok: true, items: [note], access: globalThis.__desk.plan === 'pro' ? 'pro' : 'free', validUntil: Date.now() + 600_000 });

test('ひとりごと: a remembered owner view draws only the empty frame; the counter appears only after the check confirms the owner', async () => {
  const ColumnsPage = await load('../app/research/columns/columns.tsx');
  const page = await mount(ColumnsPage, { initialKind: 'notes', initial }, { ownerMode: true, verified: false }, posts);
  try {
    assert.ok(!page.host.textContent.includes('6,000'), 'no counter from the remembered view alone');
    assert.equal(page.host.querySelector('#note-composer'), null);
    assert.ok(page.host.querySelector('div.slot[aria-hidden="true"]'), "the post box's space is held at its final size");
    // The check answers: the owner view is confirmed.
    await page.set({ verified: true });
    assert.ok(page.host.querySelector('#note-composer'), 'the post box appears');
    assert.ok(page.host.textContent.includes('0 / 6,000'));
    assert.equal(page.host.querySelector('div.slot'), null);
    // A later re-check that clears the confirmation for a moment does not take the editor away (Nov 16: the keyboard stayed up over an
    // empty editor when it was unmounted).
    await page.set({ verified: false, settled: false });
    assert.ok(page.host.querySelector('#note-composer'), 'the open editor stays during a re-check');
  } finally { await page.unmount(); }
});

test('ひとりごと: an out-of-date owner memory (the account is in another view) never shows the post box or its counter', async () => {
  const ColumnsPage = await load('../app/research/columns/columns.tsx');
  const page = await mount(ColumnsPage, { initialKind: 'notes', initial }, { ownerMode: true, verified: false }, posts);
  try {
    assert.ok(!page.host.textContent.includes('6,000'));
    // The check answers: this is not the owner view (FREE preview).
    await page.set({ ownerMode: false, verified: true, plan: 'free' });
    assert.ok(!page.host.textContent.includes('6,000'));
    assert.equal(page.host.querySelector('#note-composer'), null);
    assert.equal(page.host.querySelector('div.slot'), null, 'the frame goes with the rest of the waiting state');
  } finally { await page.unmount(); }
});

test('ひとりごと: a confirmed owner still gets the post box at once (no extra step)', async () => {
  const ColumnsPage = await load('../app/research/columns/columns.tsx');
  const page = await mount(ColumnsPage, { initialKind: 'notes', initial }, { ownerMode: true, verified: true }, posts);
  try { assert.ok(page.host.querySelector('#note-composer')); assert.ok(page.host.textContent.includes('0 / 6,000')); } finally { await page.unmount(); }
});

const question = { id: 'q-1', createdAt: '2026-12-17T01:00:00.000Z', status: 'pending', body: 'NVDAの決算はいつですか？', bodyJa: 'NVDAの決算はいつですか？', bodyEn: '', isMine: false };
const board = { ok: true, items: [question], hasNext: false, limit: null, left: null };

test('リゼルに聞く: an unsent answer reopens only after the check confirms the owner view (the draft is kept until then)', async () => {
  window.localStorage.clear();
  window.localStorage.setItem('tech-phase:qa-draft:answer:q-1', '下書きの回答です。');
  const Questions = await load('../app/research/qa/questions.tsx');
  const page = await mount(Questions, { initial: { items: [question], hasNext: false, limit: null, left: null } }, { ownerMode: true, verified: false }, async () => okJson(board));
  try {
    assert.equal(page.host.querySelector('textarea[aria-label="回答"]'), null, 'no editor from the remembered view alone');
    assert.equal(window.localStorage.getItem('tech-phase:qa-draft:answer:q-1'), '下書きの回答です。');
    await page.set({ verified: true });
    assert.equal(page.host.querySelector('textarea[aria-label="回答"]')?.value, '下書きの回答です。', 'the editor reopens with the draft');
  } finally { await page.unmount(); }
});

test('the membership display reports when its own check has answered', () => {
  const provider = read('../app/research/member-display-provider.tsx');
  assert.match(provider, /const \[verified, setVerifiedNow\] = useState\(initial !== undefined \|\| openSeed\?\.fresh === true\);/, 'a remembered display counts only when confirmed within the hour');
  assert.match(provider, /retries = 0; signedOutAnswers = 0;\n\s+setVerified\(true\);/, 'set only by a real answer');
  assert.match(provider, /setSettled\(false\); setVerified\(false\); \}/, 'cleared with the display when the membership changes');
  assert.match(provider, /export function useMemberVerified\(\) \{ return useContext\(MemberVerified\); \}/);
});

// The same out-of-date memory also showed 「RESEARCH · Owner」 in the header for a moment before 「FREE」 or 「PRO」.
const headerStubs = { name: 'header-stubs', setup(b) {
  b.onResolve({ filter: /^react$|^react-dom$/, namespace: 'header-stub' }, args => ({ path: args.path, external: true }));
  b.onResolve({ filter: /^next\/(link|navigation)$|\/(identity-provider|member-display-provider|header-pro)$/ }, args => ({ path: args.path, namespace: 'header-stub' }));
  b.onLoad({ filter: /.*/, namespace: 'header-stub' }, args => ({ loader: 'js', contents:
    args.path === 'next/link' ? `import React from 'react';export default function Link(p){return React.createElement('a',{href:p.href,className:p.className},p.children)}`
    : args.path === 'next/navigation' ? `export const usePathname=()=>'/research/notes',useRouter=()=>({push(){},replace(){},prefetch(){}});`
    : args.path.endsWith('identity-provider') ? `export const useIdentitySignedIn=()=>true,useIdentityRefresh=()=>async()=>{};`
    : args.path.endsWith('header-pro') ? `export const useProIntroduction=()=>({toggle(){}});`
    : `export const useMemberDisplay=()=>globalThis.__desk.plan,useMemberSettled=()=>true,useMemberVerified=()=>globalThis.__desk.verified,useOwnerAccount=()=>globalThis.__desk.ownerAccount;` }));
  b.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default new Proxy({}, {get: (_, key) => key})', loader: 'js' }));
} };
async function loadHeader() {
  const dir = await mkdtemp(new URL('../.desk-no-flash-', import.meta.url));
  try {
    const outfile = `${dir}/header.mjs`;
    await build({ entryPoints: [new URL('../app/research/site-header.tsx', import.meta.url).pathname], bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', outfile, plugins: [headerStubs], alias: { '@': new URL('..', import.meta.url).pathname } });
    return (await import(pathToFileURL(outfile).href)).default;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const label = host => host.querySelector('.planName');

test('header: a remembered owner view keeps the 「運営者」 label hidden (same place) until the check confirms it', async () => {
  const SiteHeader = await loadHeader();
  const page = await mount(SiteHeader, { lang: 'ja', setLang() {} }, { plan: 'pro', ownerAccount: true, verified: false }, async () => okJson({}));
  try {
    assert.equal(label(page.host).textContent, '運営者', 'the label keeps its width');
    assert.equal(label(page.host).style.visibility, 'hidden', 'but is not drawn from the memory alone');
    // Confirmed owner: shown as before.
    await page.set({ verified: true });
    assert.equal(label(page.host).textContent, '運営者');
    assert.equal(label(page.host).style.visibility, '');
  } finally { await page.unmount(); }
});

test('header: when the check answers FREE, 「Owner」 was never drawn; PRO members are unchanged', async () => {
  const SiteHeader = await loadHeader();
  const page = await mount(SiteHeader, { lang: 'en', setLang() {} }, { plan: 'pro', ownerAccount: true, verified: false }, async () => okJson({}));
  try {
    assert.equal(label(page.host).style.visibility, 'hidden');
    await page.set({ plan: 'free', ownerAccount: false, verified: true });
    assert.equal(label(page.host).textContent, 'FREE');
    assert.equal(label(page.host).style.visibility, '');
  } finally { await page.unmount(); }
  const pro = await mount(SiteHeader, { lang: 'en', setLang() {} }, { plan: 'pro', ownerAccount: false, verified: false }, async () => okJson({}));
  try { assert.equal(label(pro.host).textContent, 'PRO'); assert.equal(label(pro.host).style.visibility, '', 'a remembered PRO label is drawn at once, as before'); } finally { await pro.unmount(); }
});

// The owner's usual opening must not wait: a memory the check confirmed within the hour is drawn at once (first paint included); only
// an older one waits for this page's check (another device may have switched the view in between).
test('a remembered display confirmed within the hour counts as current, on the server and before the first paint', async () => {
  const first = await import('../lib/research/member-first-paint.ts');
  const now = Date.now(), later = now + 7 * 86_400_000;
  const owner = { plan: 'pro', owner: true, ownerMode: true, ownerAccount: true, accessExpiresAt: later };
  // Older cookies (no time) still read as before, and are not current.
  assert.deepEqual(first.decodeMemberHint(first.encodeMemberHint(owner), now), owner);
  const recent = first.decodeMemberHint(first.encodeMemberHint({ ...owner, verifiedAt: now - 10 * 60_000 }), now);
  assert.equal(recent.fresh, true);
  assert.equal(recent.verifiedAt, now - 10 * 60_000);
  assert.equal(first.decodeMemberHint(first.encodeMemberHint({ ...owner, verifiedAt: now - 2 * 3_600_000 }), now).fresh, false, 'older than the hour waits');
  assert.equal(first.memberHintFresh({ verifiedAt: now + 10 * 60_000 }, now), false, 'a time in the future is not trusted');
  const { memberHintBoot } = await import('../lib/research/member-hint-boot.ts');
  const run = hint => {
    const root = { dataset: {} }, written = [];
    const doc = { documentElement: root, get cookie() { return ''; }, set cookie(value) { written.push(value); } };
    new Function('localStorage', 'document', 'location', memberHintBoot)({ getItem: () => JSON.stringify(hint) }, doc, { protocol: 'https:' });
    return { root, written };
  };
  const fresh = run({ ...owner, verifiedAt: now - 60_000 });
  assert.equal(fresh.root.dataset.memberHint, 'owner');
  assert.equal(fresh.root.dataset.memberChecked, '1');
  assert.match(fresh.written[0], new RegExp(`^tp-member-hint=pro\\.1\\.1\\.1\\.${later}\\.${now - 60_000};`), 'the server reads the same time');
  const old = run({ ...owner, verifiedAt: now - 2 * 3_600_000 });
  assert.equal(old.root.dataset.memberHint, 'owner');
  assert.equal(old.root.dataset.memberChecked, undefined);
  assert.equal(run(owner).root.dataset.memberChecked, undefined);
  const provider = read('../app/research/member-display-provider.tsx');
  assert.match(provider, /useState\(initial !== undefined \|\| openSeed\?\.fresh === true\)/, 'the first paint uses the server\'s decision');
  assert.match(provider, /if \(memberHintFresh\(hint\)\) setVerified\(true\);/);
  assert.match(provider, /accessExpiresAt: ownerHint \? [^\n]*, verifiedAt: Date\.now\(\) \} : null\);/, 'every answer records when it was checked');
  const css = read('../app/research/site-header.module.css');
  assert.match(css, /\.hintHold \{ visibility:hidden; \}\n:global\(html\[data-member-checked\]\) \.hintHold \{ visibility:visible; \}/);
});

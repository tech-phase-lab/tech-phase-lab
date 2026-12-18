// Owner, Dec 18: a long answer typed in リゼルに聞く was lost when the board's background refresh failed while the research monitor
// redeployed (the list was replaced by 「接続できませんでした」). The board now stays as it is, and unsent text is kept on the device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';


const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'https://example.test/research/qa' });
for (const key of ['window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'DOMParser']) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Loaded after the DOM globals exist, so React sees a browser (text input events).
const { createRoot } = await import('react-dom/client');
const tick = () => new Promise(resolve => setTimeout(resolve, 25));

// The page is mounted with its providers replaced: the shell renders its title and children, and the member display reads globalThis.__desk.
const stubs = { name: 'desk-stubs', setup(b) {
  b.onResolve({ filter: /^react$/, namespace: 'desk-stub' }, () => ({ path: 'react', external: true }));
  b.onResolve({ filter: /^next\/(image|link)$|\/(identity-provider|research-tool-shell|use-research-language|member-display-provider)$/ }, args => ({ path: args.path, namespace: 'desk-stub' }));
  b.onLoad({ filter: /.*/, namespace: 'desk-stub' }, args => ({ loader: 'js', contents:
    args.path === 'next/image' ? `import React from 'react';export default function Image(p){return React.createElement('img',{src:p.src,alt:p.alt})}`
    : args.path === 'next/link' ? `import React from 'react';export default function Link(p){return React.createElement('a',{href:p.href},p.children)}`
    : args.path.endsWith('research-tool-shell') ? `import React from 'react';export default function Shell(p){return React.createElement('main',null,React.createElement('h1',null,p.title),p.children)}`
    : `export const useIdentityRefresh=()=>globalThis.__desk.refresh,useResearchLanguage=()=>['ja',()=>{}],useMemberDisplay=()=>'pro',useMemberSettled=()=>globalThis.__desk.settled,useMemberVerified=()=>globalThis.__desk.verified ?? true,useOwnerMode=()=>globalThis.__desk.ownerMode,useOwnerAccount=()=>globalThis.__desk.ownerMode;` }));
  b.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default new Proxy({}, {get: (_, key) => key})', loader: 'js' }));
} };
const refresh = async () => {};
async function load(path) {
  const dir = await mkdtemp(new URL('../.qa-draft-', import.meta.url));
  try {
    const outfile = `${dir}/page.mjs`;
    await build({ entryPoints: [new URL(path, import.meta.url).pathname], bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', outfile, plugins: [stubs] });
    return (await import(pathToFileURL(outfile).href)).default;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
async function mount(Component, props, { ownerMode = false, settled = true, fetch, identity = refresh } = {}) {
  globalThis.__desk = { ownerMode, settled, refresh: identity };
  const calls = [], original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => { calls.push({ url: String(url), method: options.method ?? 'GET', body: options.body }); return fetch ? fetch(String(url), options) : { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  let first = '';
  act(() => { root.render(React.createElement(Component, props)); });
  first = host.textContent;
  await act(async () => { await tick(); });
  return { host, calls, first, unmount: async () => { await act(async () => root.unmount()); host.remove(); globalThis.fetch = original; } };
}

const items = [{ id: 'q-1', body: 'NVDAの決算はいつですか？', status: 'pending', answerPostId: null, createdAt: '2026-11-20T00:00:00.000Z' }];
const board = { ok: true, audience: 'pro-board', items, hasNext: false, limit: null, left: null };
const okJson = value => ({ ok: true, status: 200, json: async () => value });
const type = (field, value) => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set;
  act(() => { setter.call(field, value); field.dispatchEvent(new window.Event('input', { bubbles: true })); });
};
const button = (page, label) => [...page.host.querySelectorAll('button')].find(node => node.textContent.includes(label));
const answerKey = 'tech-phase:qa-draft:answer:q-1', questionKey = 'tech-phase:qa-draft:question';

test('リゼルに聞く: a failed background refresh after the board loaded keeps the list and an open answer with its text', async () => {
  window.localStorage.clear();
  const Questions = await load('../app/research/qa/questions.tsx');
  let down = false;
  const page = await mount(Questions, { initial: { items, hasNext: false, limit: null, left: null } }, { ownerMode: true, fetch: async () => down ? { ok: false, status: 503, json: async () => ({ ok: false, error: 'questions-unavailable' }) } : okJson(board) });
  try {
    act(() => { button(page, '回答する').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    type(page.host.querySelector('textarea[aria-label="回答"]'), '長い回答を書いている途中です。');
    // A successful refresh does not touch the open editor.
    await act(async () => { window.dispatchEvent(new window.Event('focus')); await tick(); });
    assert.equal(page.host.querySelector('textarea[aria-label="回答"]').value, '長い回答を書いている途中です。');
    // The monitor redeploys: the refresh fails, and nothing on the page changes.
    down = true;
    const before = page.calls.length;
    await act(async () => { window.dispatchEvent(new window.Event('focus')); await tick(); });
    assert.ok(page.calls.length > before, 'the refresh did run');
    assert.ok(!page.host.textContent.includes('接続できませんでした'));
    assert.ok(page.host.textContent.includes('NVDAの決算はいつですか？'));
    assert.equal(page.host.querySelector('textarea[aria-label="回答"]').value, '長い回答を書いている途中です。');
  } finally { await page.unmount(); }
});

test('リゼルに聞く: the board still shows the error when nothing has loaded yet', async () => {
  window.localStorage.clear();
  const Questions = await load('../app/research/qa/questions.tsx');
  const page = await mount(Questions, {}, { fetch: async () => ({ ok: false, status: 503, json: async () => ({ ok: false }) }) });
  try { assert.ok(page.host.textContent.includes('質問機能に接続できませんでした')); } finally { await page.unmount(); }
});

test('リゼルに聞く: an unsent answer survives a remount (reload) and is cleared only after it is published', async () => {
  window.localStorage.clear();
  const Questions = await load('../app/research/qa/questions.tsx');
  let fail = true;
  const fetch = async (url, options) => options.method === 'POST' ? (fail ? { ok: false, status: 503, json: async () => ({ ok: false }) } : okJson({ ok: true })) : okJson(board);
  const first = await mount(Questions, { initial: { items, hasNext: false, limit: null, left: null } }, { ownerMode: true, fetch });
  try {
    act(() => { button(first, '回答する').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    type(first.host.querySelector('textarea[aria-label="回答"]'), '下書きの回答です。');
    assert.equal(window.localStorage.getItem(answerKey), '下書きの回答です。');
    // A failed publish keeps the text on screen and in storage.
    await act(async () => { button(first, '回答を公開').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(); });
    assert.ok(first.host.textContent.includes('公開できませんでした'));
    assert.equal(first.host.querySelector('textarea[aria-label="回答"]').value, '下書きの回答です。');
    assert.equal(window.localStorage.getItem(answerKey), '下書きの回答です。');
  } finally { await first.unmount(); }
  const second = await mount(Questions, { initial: { items, hasNext: false, limit: null, left: null } }, { ownerMode: true, fetch });
  try {
    assert.equal(second.host.querySelector('textarea[aria-label="回答"]')?.value, '下書きの回答です。', 'the editor reopens with the draft');
    fail = false;
    await act(async () => { button(second, '回答を公開').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(); });
    assert.equal(window.localStorage.getItem(answerKey), null);
    assert.equal(second.host.querySelector('textarea[aria-label="回答"]'), null);
  } finally { await second.unmount(); }
});

test('リゼルに聞く: an unsent new question survives a remount and is cleared after it is posted', async () => {
  window.localStorage.clear();
  const Questions = await load('../app/research/qa/questions.tsx');
  const fetch = async (url, options) => options.method === 'POST' ? okJson({ ok: true, item: { id: 'q-2' }, left: 1 }) : okJson({ ...board, limit: 2, left: 2 });
  const first = await mount(Questions, { initial: { items, hasNext: false, limit: 2, left: 2 } }, { fetch });
  try {
    act(() => { button(first, 'リゼルに質問する').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    type(first.host.querySelector('textarea[aria-label="質問"]'), 'HBMの需給について教えてください。');
    assert.equal(window.localStorage.getItem(questionKey), 'HBMの需給について教えてください。');
  } finally { await first.unmount(); }
  const second = await mount(Questions, { initial: { items, hasNext: false, limit: 2, left: 2 } }, { fetch });
  try {
    assert.equal(second.host.querySelector('textarea[aria-label="質問"]')?.value, 'HBMの需給について教えてください。');
    await act(async () => { button(second, '投稿').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(); });
    assert.ok(second.host.textContent.includes('投稿しました。'));
    assert.equal(window.localStorage.getItem(questionKey), null);
  } finally { await second.unmount(); }
});

test('リゼルに聞く: every draft storage access is guarded', () => {
  const source = read('../app/research/qa/questions.tsx');
  assert.equal((source.match(/localStorage/g) ?? []).length, 3);
  assert.match(source, /const readDraft = \(id\?: string\) => \{ try \{/);
  assert.match(source, /const writeDraft = \(value: string, id\?: string\) => \{ try \{/);
});

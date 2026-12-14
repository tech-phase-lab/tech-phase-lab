// Owner, Dec 2: on purchase screens, 利用規約 / プライバシーポリシー / 特定商取引法 open in a sheet over the page instead of
// leaving it, so the buyer keeps their place and their tick. One shared sheet (app/legal/legal-doc-sheet.tsx) renders the same
// source as the /terms, /privacy and /commerce pages; each link keeps its real address as the fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { legalHref, LEGAL_PATH } from '../lib/legal/docs.ts';
import { isOwnerAccount, OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../lib/membership/entitlements.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

async function withDom(path, run) {
  const dir = await mkdtemp(join(process.cwd(), '.legal-sheet-')), require = createRequire(import.meta.url);
  const React = require('react'), { createRoot } = require('react-dom/client');
  const dom = new JSDOM('<div id="root"></div>', { url: `https://site.test${path}` });
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'navigator'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  let root;
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom.window });
    Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: dom.window.navigator });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const entry = join(dir, 'entry.tsx'), outfile = join(dir, 'entry.cjs');
    await writeFile(entry, `import { createElement as h } from "react";
import { ConsentCheck, useConsent } from "../app/legal/consent-check";
export { default as LegalLink } from "../app/legal/legal-link";
export function Consent({ en }: { en: boolean }) { const consent = useConsent(); return h("main", null, h("p", null, "page"), h(ConsentCheck, { en, consent })); }
`);
    await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react-dom', 'react/jsx-runtime'], loader: { '.css': 'empty' }, logLevel: 'silent' });
    const mod = require(outfile);
    root = createRoot(document.getElementById('root'));
    const render = el => React.act(async () => root.render(el));
    const settle = async () => { for (let i = 0; i < 20; i++) await React.act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
    const click = (el, init = {}) => { let result; React.act(() => { result = el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })); }); return result; };
    await run({ React, dom, mod, render, settle, click });
  } finally {
    if (root) await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, { recursive: true, force: true });
  }
}

test('consent line: the links open the document in a sheet without leaving, and the tick, the page and the scroll stay', async () => {
  await withDom('/research/account', async ({ React, dom, mod, render, settle, click }) => {
    await render(React.createElement(mod.Consent, { en: false }));
    const box = document.querySelector('input[type=checkbox]');
    const [terms, privacy] = document.querySelectorAll('label[data-consent] a');
    // The real addresses stay: without JavaScript (or with ctrl/cmd-click) they open the pages in a new tab.
    assert.deepEqual([terms, privacy].map(a => [a.getAttribute('href'), a.getAttribute('target')]), [['/terms', '_blank'], ['/privacy', '_blank']]);
    await React.act(async () => { box.click(); });
    assert.equal(box.checked, true);
    let notified = 0; document.addEventListener('keydown', e => { if (e.key === 'Escape') notified++; });
    // A plain click: no navigation, the sheet opens over the page.
    const href = dom.window.location.href;
    assert.equal(click(terms), false, 'the click must not navigate');
    await settle();
    const dialog = document.querySelector('[role=dialog]');
    assert.ok(dialog, 'the sheet opens');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, '利用規約');
    assert.match(dialog.textContent, /第1条\(適用\)/);
    assert.equal(document.querySelector('[data-legal-sheet]').dataset.theme, 'site');
    assert.equal(dom.window.location.href, href);
    assert.equal(document.documentElement.style.overflow, 'hidden', 'the page behind does not scroll');
    assert.equal(box.checked, true, 'the tick stays while the sheet is open');
    assert.equal(document.activeElement, dialog.querySelector('[data-legal-close]'), 'focus moves into the sheet');
    assert.equal(dialog.querySelector('[data-legal-close]').getAttribute('aria-label'), '閉じる');
    // Tab stays inside the sheet (focus trap).
    const last = dialog.querySelector('[tabindex="0"]'); last.focus();
    await React.act(async () => { last.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); });
    assert.ok(dialog.contains(document.activeElement));
    // × closes it; focus returns to the link; the tick and the page are untouched.
    await React.act(async () => { dialog.querySelector('[data-legal-close]').click(); });
    assert.equal(document.querySelector('[role=dialog]'), null);
    assert.equal(document.activeElement, terms);
    assert.equal(box.checked, true);
    assert.equal(document.documentElement.style.overflow, '');
    // Esc closes only the sheet: a purchase sheet listening for Esc underneath does not hear it.
    click(privacy); await settle();
    assert.equal(document.getElementById(document.querySelector('[role=dialog]').getAttribute('aria-labelledby')).textContent, 'プライバシーポリシー');
    await React.act(async () => { document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    assert.equal(document.querySelector('[role=dialog]'), null);
    assert.equal(notified, 0);
    assert.equal(document.activeElement, privacy);
    // A tap on the dimmed backdrop closes it too; a tap inside the sheet does not.
    click(terms); await settle();
    click(document.querySelector('[role=dialog] h2'));
    assert.ok(document.querySelector('[role=dialog]'));
    click(document.querySelector('[data-legal-sheet]'));
    assert.equal(document.querySelector('[role=dialog]'), null);
    assert.equal(box.checked, true, 'clicks in the sheet never reach the consent label');
    // ctrl/cmd/shift-click and middle click are left to the browser (a new tab), and open no sheet.
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      assert.equal(click(terms, init), true, JSON.stringify(init));
      await settle();
      assert.equal(document.querySelector('[role=dialog]'), null);
    }
  });
});

test('English pages open the English text, and RESOLUTE pages get RESOLUTE\'s sheet', async () => {
  await withDom('/resolute/lp/en', async ({ React, mod, render, settle, click }) => {
    await render(React.createElement('div', null, React.createElement(mod.Consent, { en: true }), React.createElement(mod.LegalLink, { doc: 'commerce', en: true }, 'Legal Notice')));
    const [terms, privacy] = document.querySelectorAll('label[data-consent] a');
    assert.deepEqual([terms.getAttribute('href'), privacy.getAttribute('href')], ['/terms?lang=en', '/privacy?lang=en']);
    click(privacy); await settle();
    const dialog = document.querySelector('[role=dialog]');
    assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Privacy Policy');
    assert.equal(dialog.querySelector('[data-legal-close]').getAttribute('aria-label'), 'Close');
    assert.equal(document.querySelector('[data-legal-sheet]').dataset.theme, 'resolute');
    await React.act(async () => { dialog.querySelector('[data-legal-close]').click(); });
    const commerce = document.querySelector('a[data-legal-link=commerce]');
    assert.equal(commerce.getAttribute('href'), '/commerce?lang=en');
    click(commerce); await settle();
    assert.match(document.querySelector('[role=dialog]').textContent, /Legal Notice|Specified Commercial Transactions/);
  });
});

test('one source: the sheet renders the same generated texts as the pages, loaded on demand', () => {
  const docs = read('../lib/legal/docs.ts');
  for (const name of ['terms', 'privacy', 'commerce']) for (const lang of ['ja', 'en']) {
    assert.ok(docs.includes(`import("./${name}-${lang}")`), `${name}-${lang}`);
    assert.match(read(`../app/${name}/page.tsx`), new RegExp(`import ${name}${lang === 'en' ? 'En' : ''} from "@/lib/legal/${name}-${lang}"`));
  }
  assert.deepEqual(LEGAL_PATH, { terms: '/terms', privacy: '/privacy', commerce: '/commerce' });
  assert.equal(legalHref('commerce', false), '/commerce'); assert.equal(legalHref('terms', true), '/terms?lang=en');
  const sheet = read('../app/legal/legal-doc-sheet.tsx');
  assert.match(sheet, /import LegalDocument from "\.\/legal-document";/);
  assert.doesNotMatch(sheet + docs, /<iframe|fetch\(/);
  // The neutral sheet has no gold; only RESOLUTE's does.
  const css = read('../app/legal/legal-doc-sheet.module.css');
  const site = css.match(/\.site \{[^}]*\}/)[0];
  assert.doesNotMatch(site, /#d[89][b-c]|#e2c783|#685c3d|216, 179, 106/i);
  assert.match(css, /max-height: 85dvh/); assert.match(css, /width: min\(720px, 100%\)/);
});

test('every purchase flow and its 特定商取引法 link use the sheet', () => {
  const consent = read('../app/legal/consent-check.tsx');
  assert.match(consent, /<LegalLink doc="terms" en=\{en\} target="_blank" rel="noopener" style=\{linkStyle\}>/);
  assert.match(consent, /<LegalLink doc="privacy" en=\{en\} target="_blank" rel="noopener" style=\{linkStyle\}>/);
  assert.doesNotMatch(consent, /<a href/);
  // The consent line is the one used by every agree-checkbox flow (RESOLUTE LP, checkout, PRO card, upgrade sheet).
  for (const file of ['../app/resolute/lp/buy-button.tsx', '../app/resolute/checkout/live-screen.tsx', '../app/resolute/checkout/screen.tsx', '../app/research/pro-offer-card.tsx'])
    assert.match(read(file), /from "(\.\.\/)+legal\/consent-check"/, file);
  for (const [file, en] of [['../app/resolute/lp/landing.tsx', '\\{false\\}'], ['../app/resolute/lp/landing-en.tsx', '']]) {
    const lp = read(file);
    for (const doc of ['commerce', 'terms', 'privacy']) assert.match(lp, new RegExp(`<LegalLink doc="${doc}" en${en ? '=' + en : ''}>`), `${file} ${doc}`);
    assert.doesNotMatch(lp, /<Link href="\/(commerce|terms|privacy)/);
  }
  const live = read('../app/resolute/checkout/live-screen.tsx');
  assert.doesNotMatch(live, /href=\{`\/commerce|href=\{termsHref/);
  // Home footer (owner, 12/14): 特定商取引法 opens its page like 利用規約 and プライバシーポリシー next to it, not a sheet.
  const home = read('../app/research/research-dashboard.tsx');
  for (const path of ['terms', 'privacy', 'commerce']) assert.match(home, new RegExp(`<Link href="/${path}">`), path);
  assert.doesNotMatch(home, /<LegalLink /);
});

test('owner access: the legal sheet is open to everyone, the owner accounts included, and gates nothing', () => {
  assert.ok(isOwnerAccount(OWNER_ACCOUNT_ID)); assert.ok(isOwnerAccount(PRODUCTION_OWNER_ACCOUNT_ID));
  for (const file of ['../app/legal/legal-link.tsx', '../app/legal/legal-doc-sheet.tsx', '../lib/legal/docs.ts'])
    assert.doesNotMatch(read(file), /membership|entitlement|useAuth|useUser|isPro|plan ===/i, file);
  assert.doesNotMatch(read('../proxy.ts'), /\/terms|\/privacy|\/commerce/);
});

// お振込のご案内 touch-up (owner pack pay-wait-1214): §1 the 「変更」 sheet drawn outside the account table, §2 the preparing box
// (spinner and two lines) and the 2-second first look. Screens only: amounts, mails, receipts and contracts are not touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {BANK_COPY} from '../lib/resolute/bank-order.ts';
import {PRO_BANK_COPY} from '../lib/membership/pro-bank.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

async function bundle(t, entry, stubs = {}) {
  const dir = await mkdtemp(join(process.cwd(), '.pay-wait-1214-')); t.after(() => rm(dir, {recursive: true, force: true}));
  const outfile = join(dir, 'out.cjs');
  const stub = {name: 'stubs', setup(b) {
    for (const id of Object.keys(stubs)) b.onResolve({filter: new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`)}, () => ({path: id, namespace: 'stub'}));
    b.onLoad({filter: /.*/, namespace: 'stub'}, a => ({contents: stubs[a.path], loader: 'js'}));
    b.onLoad({filter: /\.module\.css$/}, () => ({contents: 'export default new Proxy({}, {get: (_, k) => String(k)});', loader: 'js'}));
  }};
  await build({entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom'], plugins: [stub], alias: {'@': '.'}, logLevel: 'silent'});
  return require(outfile);
}

test('§1 「変更」 draws the e-mail sheet on document.body, outside the account table, only while open', async t => {
  const mod = await bundle(t, 'app/research/pro/bank/change-email.tsx', {
    'next/navigation': 'exports.useRouter = () => ({refresh() {}});',
    '@/lib/membership/pro-guest-client': 'exports.giveGuestEmail = async () => {};',
  });
  const dom = new JSDOM('<!doctype html><dl id="t"><div><dt>送信先</dt><dd id="r"></dd></div></dl>', {pretendToBeVisual: true});
  const keep = {window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
  t.after(() => { Object.assign(globalThis, keep); dom.window.close(); });
  const React = require('react'), {createRoot} = require('react-dom/client'), {act} = React;
  const root = createRoot(dom.window.document.getElementById('r'));
  await act(async () => root.render(React.createElement(mod.ChangeEmail, {current: 'aws.7144.aws@gmail.com'})));
  const $ = s => dom.window.document.querySelector(s);
  assert.equal($('[data-pay-sheet]'), null, 'closed: nothing drawn');
  await act(async () => $('[data-change-email]').click());
  assert.ok($('[data-pay-sheet]'));
  assert.equal($('#t [data-pay-sheet]'), null, 'never inside the table');
  assert.equal($('[data-pay-sheet] input').value, 'aws.7144.aws@gmail.com');
  await act(async () => root.unmount());
  const src = read('../app/research/pro/bank/change-email.tsx');
  assert.match(src, /open && typeof document !== "undefined" && createPortal\(<PaySheet/);
  assert.match(src, /, document\.body\)\}/);
});

test('§2 the preparing box: spinner and two lines (PRO and RESOLUTE share them), status kept, gone once the account is in', async t => {
  assert.equal(BANK_COPY.preparing, '振込先を準備しています');
  assert.equal(BANK_COPY.preparingNote, '20秒ほどかかることがあります');
  assert.equal(PRO_BANK_COPY.preparing, BANK_COPY.preparing); assert.equal(PRO_BANK_COPY.preparingNote, BANK_COPY.preparingNote);
  const React = require('react'), {renderToStaticMarkup} = require('react-dom/server');
  const stubs = {'next/navigation': 'exports.useRouter = () => ({refresh() {}});', '@clerk/nextjs': 'exports.SignIn = () => null;'};
  const pro = await bundle(t, 'app/research/pro/bank/guide.tsx', {...stubs, './change-email': 'exports.ChangeEmail = () => null;'});
  const res = await bundle(t, 'app/resolute/bank/guide.tsx', stubs);
  const box = '<div class="preparing" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span><b>振込先を準備しています</b><small>20秒ほどかかることがあります</small></div>';
  const view = {status: 'preparing', amount: 29800, payBy: null, account: null};
  for (const Guide of [pro.default, res.default]) {
    assert.ok(renderToStaticMarkup(React.createElement(Guide, {view})).includes(box));
    const ready = renderToStaticMarkup(React.createElement(Guide, {view: {...view, status: 'waiting', account: {bankCode: '0010', bankName: 'B', branchCode: '001', branchName: 'S', type: '普通', number: '1234567', holder: 'H'}}}));
    assert.doesNotMatch(ready, /preparing|spinner/);
  }
  const css = read('../app/resolute/bank/styles.module.css');
  assert.match(css, /\.preparing\{display:flex;flex-direction:column;align-items:center;gap:10px;margin:12px 0 0;padding:26px 12px;border:1px solid #232838;border-radius:12px\}/);
  assert.match(css, /\.preparing b\{font-size:13\.5px;font-weight:700;color:#d8b36a\}/);
  assert.match(css, /\.preparing small\{font-size:11\.5px;color:#8c95a8\}/);
  assert.match(css, /\.spinner\{width:26px;height:26px;border:3px solid #3a3220;border-top-color:#e7c77f;border-radius:50%;animation:bankSpin 1s linear infinite\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.spinner\{animation:none\}\}/);
});

test('§2 looks again every 2 s for the first 3 minutes; then 15 s; stops after 30 minutes', () => {
  const parts = read('../app/resolute/bank/parts.tsx');
  assert.match(parts, /elapsed < 180_000 \? 2000 : 15_000/);
  assert.match(parts, /if \(elapsed > 30 \* 60_000\) return;/);
});

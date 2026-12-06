// Dec 6 (production): the account page showed the same next billing date as 「2027/1/6」 in Japanese and "Jan 5, 2027" in English.
// The stored instant is 2027-01-06T03:00Z (12:00 JST). Billing and contract dates are the Japan-time calendar day on both sites,
// as the payment mails already print them; only the wording follows the language.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {signupMail} from '../services/tech-phase-billing/signup-mail.mjs';

// The app modules import "@/…": transpile and resolve them inside the repository (as tests/pro-billing-page.test.mjs does).
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const cache = new Map();
function load(path) {
  if (cache.has(path)) return cache.get(path);
  const out = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
  const mod = {exports: {}};
  cache.set(path, mod.exports);
  const dir = path.split('/').slice(0, -1).join('/');
  new Function('require', 'module', 'exports', out)(id => {
    const base = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? new URL(id, new URL(dir + '/', root)).pathname.slice(root.pathname.length) : null;
    if (base === null) return require(id);
    for (const ext of ['', '.ts', '.tsx', '.mjs']) if (existsSync(new URL(base + ext, root)) && (ext || /\.(ts|tsx|mjs)$/.test(base))) {
      return (base + ext).endsWith('.mjs') ? require('../' + base + ext) : load(base + ext);
    }
    throw Error('unresolved ' + id);
  }, mod, mod.exports);
  cache.set(path, mod.exports);
  return mod.exports;
}
const data = load('app/research/account/billing/billing-data.ts');
const {formatBillingDay} = load('app/research/account/account-data.ts');

const NOW = Date.parse('2026-12-06T12:00:00Z');
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the production case: one instant, one calendar day in both languages', () => {
  const at = '2027-01-06T03:00:00Z';
  assert.equal(data.dayLabel(at, true, NOW), '2027/1/6');
  assert.equal(data.dayLabel(at, false, NOW), 'Jan 6, 2027');
  assert.equal(formatBillingDay(at, true), '2027年1月6日');
  assert.equal(formatBillingDay(at, false), 'January 6, 2027');
  assert.equal(formatBillingDay(null, false), null);
});

test('instants that fall on another U.S. Eastern day still read as the Japan day in English', () => {
  // 00:30 JST on Dec 29 is Dec 28 in U.S. Eastern.
  const at = '2026-12-28T15:30:00Z';
  assert.equal(data.dayLabel(at, true, NOW), '12月29日');
  assert.equal(data.dayLabel(at, false, NOW), 'Dec 29');
  assert.equal(data.untilLabel(at, true, NOW), '12/29まで');
  assert.equal(data.untilLabel(at, false, NOW), 'Until Dec 29');
  assert.equal(data.historyDate(at, false, NOW), data.historyDate(at, true, NOW));
  assert.equal(data.historyDate(at, false, NOW), '12/29');
  // New Year: the year follows the Japan day too.
  assert.equal(data.historyDate('2025-12-31T15:10:00Z', false, NOW), '1/1');
  assert.equal(formatBillingDay(at, false), 'December 29, 2026');
});

test('the payment mails print the same Japan-time day, in both languages', () => {
  const base = {id: '00000000-0000-4000-8000-000000000001', transaction_id: 'TX1', paid_at: '2026-12-28T15:30:00Z'};
  assert.match(signupMail({...base, currency: 'USD', minor: 2000}, 'https://techphase.app').text, /Payment date: December 29, 2026/);
  assert.match(signupMail({...base, currency: 'JPY', minor: 2980}, 'https://techphase.app').text, /決済日：2026年12月29日/);
});

test('every account screen formats billing dates through the shared helpers', () => {
  for (const file of ['../app/research/account/account-view.tsx', '../app/research/account/billing/screen.tsx', '../app/research/account/cancel/screen.tsx', '../app/research/account/account-sheets.tsx', '../app/research/account/members/screen.tsx']) {
    assert.doesNotMatch(read(file), /formatDay\((?:c|contract|value)\??\.(?:nextBillingAt|accessExpiresAt|proAccessLostAtDeletion)/, file);
  }
  const members = read('../app/research/account/members/screen.tsx');
  assert.match(members, /formatBillingDay\(c\.nextBillingAt, ja\)/);
  assert.match(members, /formatBillingDay\(c\.accessExpiresAt, ja\)/);
});

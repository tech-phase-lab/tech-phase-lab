import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The display check of the PRO plan page (?preview=active|stopped|none, and the earlier ?preview=purchase): owner only,
// sample values marked on screen, no billing call, and nothing on it can buy, cancel or open PayPal.
const page = readFileSync('app/research/account/billing/page.tsx', 'utf8');
const screen = readFileSync('app/research/account/billing/screen.tsx', 'utf8');
test('the display check is reachable only by the owner, before any live-sales check', () => {
  const at = page.indexOf('if (preview) {');
  assert.ok(at > 0);
  const block = page.slice(at, page.indexOf('}\n  if (!live', at));
  assert.match(block, /!isOwnerAccount\(userId\)\) notFound\(\)/);
  assert.match(block, /preview=\{preview\} \/>/);
  assert.match(page, /search\?\.preview === "purchase" \? "none"/);
});
test('in the display check no API is called and every action is inert', () => {
  assert.match(screen, /if \(preview \|\| handingOff\) return; \/\/ the display check never calls the billing service/);
  assert.doesNotMatch(screen, /setRestart|UpgradeSheet/, 'nothing on the billing page buys (見本1-2, Dec 2)');
  assert.match(screen, /if \(preview\) \{ e\.preventDefault\(\); return; \}/);
  // audit-fixes-1208 D2: the PayPal change link says why it does nothing; 「PROを解約する」 opens the cancel screen's display check.
  assert.match(screen, /onClick=\{preview \? e => \{ e\.preventDefault\(\); setNotice\("preview-locked"\); \} : undefined\}/);
  assert.match(screen, /"preview-locked": t\("表示の確認中のため、操作はできません"/);
  assert.match(screen, /href=\{preview \? "\/research\/account\/cancel\?preview=1" : "\/research\/account\/cancel"\}/);
  assert.match(screen, /表示の確認中です。金額や日付は表示例です。/);
});

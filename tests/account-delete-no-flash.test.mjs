// Owner, Dec 6: right after deleting the account, a membership/sign-in message flashed before the home page.
// The deletion marks the screen as leaving first; the account screen then shows only its empty placeholder.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('the deletion marks the account screen as leaving before signing out', () => {
  const view = readFileSync('app/research/account/account-view.tsx', 'utf8');
  const at = view.indexOf('onDeleted={async () => {');
  assert.ok(at > 0);
  const body = view.slice(at, view.indexOf('}} />}', at));
  assert.ok(body.indexOf('techPhaseAccountLeaving = true') >= 0 && body.indexOf('tech-phase:account-leaving') < body.indexOf('clerk.signOut'));
});
test('a leaving account screen shows only the placeholder, before any membership or sign-in state', () => {
  const screen = readFileSync('app/research/account/screen.tsx', 'utf8');
  const leaving = screen.indexOf('if (leaving) return');
  assert.ok(leaving > 0);
  for (const later of ['<AccountView', '会員情報を確認できませんでした', '<SignIn ']) assert.ok(screen.indexOf(later, 0) > leaving, later);
  assert.match(screen.slice(leaving, screen.indexOf('\n', leaving)), /styles\.placeholder/);
});
test('the screen listens for the leaving event without a new module (test renderers stub every import)', () => {
  const screen = readFileSync('app/research/account/screen.tsx', 'utf8');
  assert.match(screen, /const LEAVING_EVENT = "tech-phase:account-leaving"/);
  assert.doesNotMatch(screen, /from "@\/lib\/research\/account-leaving"/);
});

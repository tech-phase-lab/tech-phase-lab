// Owner, Dec 17 (「開いたら最初から長方形の方囲まれてるのもおかしい」): the 画像の形を選ぶ sheet opens with neither 縦長 nor 正方形 framed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('no shape option is drawn as selected', () => {
  const css = readFileSync(new URL('../app/research/share-board/share-board.module.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.shapeOption\[aria-pressed=true\]/);
  assert.match(css, /\.shapeOption \{ display:flex;[^}]*border:1px solid #26333f;[^}]*background:#16202b;/, 'both options keep the plain look');
});

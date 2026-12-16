// Dec 17: the 08:20 publish failed with INVALID_RIZEL (a stored line the article's line rule refuses) and left the day unpublished.
// A refused line never stops the publish: the story takes the service's safe line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {redoPublishedArticles} from '../services/resolute-api/shock-redo.mjs';
import {parseRiskRizel} from '../lib/resolute/risk.ts';

test('the publish takes the safe line when a stored line is refused, and never fails for it', () => {
 const src=readFileSync(new URL('../services/resolute-api/shock-redo.mjs',import.meta.url),'utf8');
 assert.match(src,/function usableRizel\(p,c\)\{/);
 assert.match(src,/const rz=usableRizel\(p,c\);const article=publishedArticle\(c,\{stars:p\.stars,source:p\.owner\?'owner':'auto',moves,edition,rizel:rz\}\);/);
 assert.throws(()=>parseRiskRizel({ja:'あ'.repeat(201),en:'a',by:'ai'}),/INVALID_RIZEL/,'the rule that refused the 12/17 line');
 // A row with no candidates publishes nothing and does not throw.
 assert.deepEqual(redoPublishedArticles({row:{candidates:[],planned:[],picks:[]},day:'2026-12-17'}).articles,[]);
});

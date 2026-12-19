// Owner, Dec 19: the Micron story went out as 「マイクロン決算に失望売り、一時8%近く下落」 while its table read MU 終値 −6.2%,
// 一番下げた時 −11.1%. HQ's replace copy whose figure for the story's own stock contradicts the day's reading is refused (copy-rules),
// with the claimed and measured numbers in `checks`; the corrected copy (「一時11%安」) passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {replacedArticles,REFUSED_STEPS} from '../scripts/resolute-shock-precorrect.mjs';
import {addedArticle} from '../services/resolute-api/shock-candidates.mjs';
import {parseAdded} from '../lib/resolute/shock-picks.ts';

const day='2026-12-19',session='2026-12-18';
const reading={from:'2026-12-17',nas100:{changePercent:1.4,multiple:1.1,same:61,total:100},sox:{changePercent:-1.2,multiple:0.8,same:24,total:40},fearChange:null};
const cand={id:'c'.repeat(64),rank:1,group:'company',publishedAt:'2026-12-18T15:00:00Z',url:'https://example.com/mu',source:{title:'Micron',tickers:['MU'],publisher:'R'},suggested:{stars:3,by:'ai',reason:{ja:'理由',en:'r'}},
 ja:{title:'マイクロン',source:'R',content:'要約です。',date:'2026年12月19日'},en:{title:'Micron',source:'R',content:'Summary.',date:'December 19, 2026'},
 market:{index:'company',session,reading:{...reading,company:{changePercent:-6.2,multiple:2.9,intraday:-11.1}},company:{ticker:'MU',basket:'sox'}}};
const old=[{...addedArticle(parseAdded({id:'o'+'1'.repeat(20),url:'https://example.com/1',publisher:'P',ja:{title:'マイクロン決算に失望売り、一時8%近く下落',summary:'要約です。'},en:{title:'Micron stock slides nearly 8%',summary:'S.'},stars:3,addedAt:'2026-12-18T21:00:00Z'}),day),rizel:{ja:'線です。',en:'Line.',by:'ai'}}];
const rizel={ja:'売られたのは決算の数字ではなく見通しへの評価です。慌てて手放さず、マイクロンが次に示すHBMの見通しを確かめたい場面です。',en:'The selling was about the outlook, not the reported numbers. No need to rush to sell; see what Micron says next about HBM.'};
const fixed={place:1,ja:{title:'マイクロン決算に失望売り、一時11%安',summary:'マイクロン株は金曜日に一時11%下げ、6.2%安の約806ドルで取引を終えました。決算は売上・利益とも予想を上回り、見通しもやや強気でしたが、一部のアナリストは第2四半期の見通しとHBM市場の見通しを「物足りない」と評価しました。'},
 en:{title:'Micron falls as much as 11% as analysts call guidance underwhelming',summary:'Micron shares fell as much as 11% on Friday and closed 6.2% lower at about $806.'},rizel};
const spec=replace=>({markets:[{company:'MU',basket:'sox'}],replace:[replace]});

test('Dec 19: the corrected Micron copy passes, with the measured numbers in checks', () => {
 const {checks}=replacedArticles(old,spec(fixed),[cand],session);
 assert.equal(checks[0].ok,true);assert.equal(checks[0].figures.ok,true);
 assert.deepEqual([checks[0].figures.row,checks[0].figures.close,checks[0].figures.extreme],['MU',-6.2,-11.1]);
});
test('Dec 19: 「一時8%近く下落」 against MU 一番下げた時 −11.1% is refused as copy-rules, and the checks say why', () => {
 const bad={...fixed,ja:{...fixed.ja,title:'マイクロン決算に失望売り、一時8%近く下落'}};
 assert.throws(()=>replacedArticles(old,spec(bad),[cand],session),e=>{
  assert.equal(e.step,'copy-rules');assert.ok(REFUSED_STEPS.has(e.step));
  const f=e.checks[0].figures;assert.equal(f.ok,false);assert.deepEqual([f.close,f.extreme],[-6.2,-11.1]);
  assert.deepEqual(f.mismatches.map(m=>[m.field,m.percent,m.kind,m.reason]),[['ja.title',8,'intraday','intraday']]);
  return true;});
});

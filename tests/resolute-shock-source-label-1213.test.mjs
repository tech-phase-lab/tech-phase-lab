// Owner, Dec 13: 出どころ 「MarketWatch（report）」 shows no machine suffix, and 内容 does not open by naming the same publisher again
// (「MarketWatch（report）は、…と報じました。」). Fixed at the source (the candidate's kind is no longer sent to the summary model), in the
// generator (summary-style.ts, prompt and repair) and at display time for summaries already published or cached. No cleanup ever
// drops, empties or hides an article.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cleanSourceLabel,stripSourceLead,repairSummaryStyle,summaryStyleIssues,SUMMARY_STYLE_RULE} from '../lib/resolute/summary-style.ts';
import {summaryBody,shownSource,shownContent,parseRiskArticle,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {redoPublishedArticles} from '../services/resolute-api/shock-redo.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

const IRAN='MarketWatch（report）は、イラン戦争がアメリカの家庭に1人あたり2,340ドルの負担をかけていると報じました。';

test('出どころ: the machine suffix goes, any other parenthesis stays, never empty',()=>{
 assert.equal(cleanSourceLabel('MarketWatch（report）'),'MarketWatch');
 assert.equal(cleanSourceLabel('MarketWatch (report)'),'MarketWatch');
 assert.equal(cleanSourceLabel('Reuters（analysis）'),'Reuters');
 assert.equal(cleanSourceLabel('CNBC (Opinion)'),'CNBC');
 assert.equal(cleanSourceLabel('日本経済新聞（日経）'),'日本経済新聞（日経）');
 assert.equal(cleanSourceLabel('MarketWatch'),'MarketWatch');
 assert.equal(cleanSourceLabel('（report）'),'（report）','never empty: the stored label stays');
 assert.equal(shownSource('MarketWatch（report）'),'MarketWatch');
});

test('内容: a leading mention of the publisher 出どころ shows is removed, minimally (before → after)',()=>{
 const cases=[
  [IRAN,'MarketWatch（report）','イラン戦争がアメリカの家庭に1人あたり2,340ドルの負担をかけていると報じられています。'],
  ['MarketWatchは、イラン戦争の費用が膨らんだと伝えました。家計の負担が増えました。','MarketWatch','イラン戦争の費用が膨らんだと伝えられています。家計の負担が増えました。'],
  ['MarketWatchによると、エヌビディア株は5%下落しました。','MarketWatch','エヌビディア株は5%下落しました。'],
  ['MarketWatch（report）によれば、原油が上がりました。','MarketWatch（report）','原油が上がりました。'],
  ['Bloombergは、指数の入れ替えを紹介しました。','Bloomberg','指数の入れ替えを紹介しました。'],
  ['イラン戦争の負担はMarketWatch（report）の試算です。','MarketWatch','イラン戦争の負担はMarketWatchの試算です。'],
 ];
 for(const [before,src,after] of cases)assert.equal(stripSourceLead(before,src),after,before);
});

test('内容: another publisher, or a cleanup that would leave nothing, keeps the text as it is',()=>{
 assert.equal(stripSourceLead('Reutersは、エヌビディアが召喚状を受けたと報じました。','MarketWatch'),'Reutersは、エヌビディアが召喚状を受けたと報じました。');
 assert.equal(stripSourceLead('Appleは、新製品を発表しました。','AP'),'Appleは、新製品を発表しました。');
 assert.equal(stripSourceLead('MarketWatchは、','MarketWatch'),'MarketWatchは、');
 assert.equal(stripSourceLead('（report）','MarketWatch'),'（report）');
 assert.equal(stripSourceLead('',''),'');
 assert.equal(shownContent('MarketWatchによると、','MarketWatch'),'MarketWatchによると、');
});

test('display: every stored article shape still shows a title, a source and a non-empty 内容 (owner: never drop or hide an article)',()=>{
 const Q=SUMMARY_QUESTION;
 const shapes=[
  {ja:{title:'イラン戦争、米家庭に負担',source:'MarketWatch（report）',content:`${IRAN}\n${Q.ja}`,date:'2026年12月13日'},en:{title:'Iran war costs U.S. households',source:'MarketWatch (report)',content:`MarketWatch (report) reported that the Iran war costs each U.S. household $2,340.\n${Q.en}`,date:'December 12, 2026'}},
  {ja:{title:'半導体株が上昇',source:'CNBC',content:`半導体株が買われました。\n${Q.ja}`,date:'2026年12月13日'},en:{title:'Chips rally',source:'CNBC',content:`Chips rallied.\n${Q.en}`,date:'December 12, 2026'}},
  {ja:{title:'召喚状',source:'Reuters',content:'Reutersが「エヌビディア、司法省から召喚状」と報じました。',date:'2026年12月4日'},en:{title:'Subpoena',source:'Reuters',content:'Reuters reported: Nvidia receives DOJ subpoena.',date:'December 3, 2026'}},
  {ja:{title:'見出しのみ',source:'MarketWatch',content:'MarketWatchは、',date:'—'},en:{title:'Headline only',source:'MarketWatch',content:'No summary.',date:'—'}},
  {ja:{title:'オーナー追加',source:'RESOLUTE',content:`RESOLUTEが追加したニュースです。\n${Q.ja}`,date:'2026年12月13日'},en:{title:'Owner added',source:'RESOLUTE',content:'Added by the owner.',date:'December 13, 2026'}},
 ];
 for(const s of shapes)for(const locale of ['ja','en']){const c=s[locale];
  assert.ok(c.title.trim());assert.ok(shownSource(c.source).trim(),c.source);
  assert.ok(summaryBody(c.content,locale,c.source).trim(),c.content);assert.ok(shownContent(c.content,c.source).trim(),c.content);
  assert.ok(!/（report）|\(report\)/.test(shownSource(c.source)+summaryBody(c.content,locale,c.source)));}
 assert.equal(summaryBody(shapes[0].ja.content,'ja',shapes[0].ja.source),'イラン戦争がアメリカの家庭に1人あたり2,340ドルの負担をかけていると報じられています。');
 assert.equal(summaryBody(shapes[0].en.content,'en',shapes[0].en.source),'MarketWatch reported that the Iran war costs each U.S. household $2,340.');
 // Without a source the earlier behaviour is unchanged.
 assert.equal(summaryBody(`${IRAN}\n${Q.ja}`,'ja'),IRAN);
});

test('the cards use the cleaned 出どころ and 内容 (home and /resolute/news)',()=>{
 const home=readFileSync(new URL('../app/resolute/home/shock-section.tsx',import.meta.url),'utf8'),news=readFileSync(new URL('../app/resolute/news/screen.tsx',import.meta.url),'utf8');
 assert.ok(home.includes('{shownSource(article[locale].source)}')&&home.includes('summaryBody(article[locale].content,locale,article[locale].source)'));
 assert.ok(news.includes('{shownSource(copy.source)}')&&news.includes("[en?'What happened':'内容',shownContent(copy.content,copy.source)]"));
});

test('generator: the prompt asks for the publisher only and no opening with it; the repair fixes a cached summary; the kind is not sent',()=>{
 assert.match(SUMMARY_STYLE_RULE,/publisher's name only \(never a suffix such as \(report\)\)/);
 assert.match(SUMMARY_STYLE_RULE,/never opens with the publisher's name/);
 const fixed=repairSummaryStyle(IRAN,'MarketWatch');
 assert.equal(fixed,'イラン戦争がアメリカの家庭に1人あたり2,340ドルの負担をかけていると報じられています。');assert.deepEqual(summaryStyleIssues(fixed),[]);
 assert.equal(repairSummaryStyle('MarketWatchは、原油が上がったと報じました。MarketWatchによると、指数も下げました。','MarketWatch'),'原油が上がったと報じられています。指数も下げました。');
 assert.equal(repairSummaryStyle('MarketWatchによると、','MarketWatch'),'MarketWatchによると、','never empty');
 const job=readFileSync(new URL('../services/resolute-api/risk-job.mjs',import.meta.url),'utf8');
 assert.ok(!job.includes('source:candidate.source'),'the candidate kind (report) is not in the model input');
 assert.match(job,/const fixStyle=a=>\{if\(!a\)return a;const js=cleanSourceLabel\(a\.ja\.source\)/);
});

test('publish: a stored summary with 「MarketWatch（report）」 is published with the clean source and 内容, and is never dropped',()=>{
 const Q=SUMMARY_QUESTION.ja,id=hash('iran-1213');
 const reading={from:'2026-12-11',nas100:{changePercent:-1.2,multiple:1.2,same:70,total:100},sox:{changePercent:-2.4,multiple:2.2,same:36,total:40},fearChange:-5};
 const c=parseCandidate({id,url:'https://www.marketwatch.com/story/iran-war-cost',publishedAt:'2026-12-12T15:00:00.000Z',group:'market',rank:1,source:{title:'The Iran war is costing households',tickers:[],publisher:'MarketWatch'},
  ja:{title:'イラン戦争、米家庭に負担',source:'MarketWatch（report）',content:`${IRAN}\n${Q}`,date:'2026年12月13日'},en:{title:'Iran war costs households',source:'MarketWatch (report)',content:`MarketWatch reported the cost.\n${SUMMARY_QUESTION.en}`,date:'December 12, 2026'},
  market:{index:'nas100',session:'2026-12-12',reading},suggested:{stars:3,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
 const r=redoPublishedArticles({row:{state:'ready',candidates:[c],planned:[{id,stars:3,rizel:{ja:'数字を見てから決めるのが私のやり方。',by:'ai'}}],picks:null,added:[]},day:'2026-12-13'});
 assert.equal(r.articles.length,1,JSON.stringify(r.skipped));
 const a=parseRiskArticle(r.articles[0]);
 assert.equal(a.ja.source,'MarketWatch');assert.equal(a.en.source,'MarketWatch');
 assert.ok(a.ja.content.startsWith('イラン戦争がアメリカの家庭に1人あたり2,340ドルの負担をかけていると報じられています。'),a.ja.content);
 assert.ok(a.ja.title.trim());
});

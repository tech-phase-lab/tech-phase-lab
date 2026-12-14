import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SUMMARY_QUESTION,parseRiskArticle,previousEditionText} from '../lib/resolute/risk.ts';
import {RISK_POLICY} from '../lib/resolute/risk-policy.ts';
import {RESCUE_MAX_STARS,titleCompany,redoTitleIssues,redoTitleFallback} from '../lib/resolute/shock-redo.ts';
import {priorityRank} from '../lib/resolute/shock-priority.ts';
import {todayView} from '../lib/resolute/today-tasks.ts';
import {buildRedoPlan,draftTitle,REDO_TITLE_RULE,REDO_TITLE_INSTRUCTIONS} from '../services/resolute-api/shock-redo.mjs';

// Owner corrections (audit-fixes-1208): §A4 the rescue never pads (a day with no important news publishes nothing), §A5 a company
// story's Japanese headline names the company, §A6 a day without today's edition says so and has no 「★○のニュースを読む」.
const Q=SUMMARY_QUESTION.ja;
const row=(title,publishedAt,{tickers=[],lane='company'}={})=>({title,bodyEn:`${title}. The report gave the details of what happened, named the companies, and said investors reacted during the session.`,url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'StockAnalysis',tickers,lane,sentiment:'neutral'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const NOW=new Date('2026-12-01T21:00:00Z');
const MOVES={'2026-12-01':{nas100:{previousDate:'2026-11-30',changePercent:1.1,typicalPercent:0.9,up:70,down:30,total:100},sox:{previousDate:'2026-11-30',changePercent:1.4,typicalPercent:2,up:30,down:10,total:40},fear:{level:17,previousLevel:18},
 stocks:{CMCSA:{previousDate:'2026-11-30',changePercent:2.8,typicalPercent:1.2},INTC:{previousDate:'2026-11-30',changePercent:2.8,typicalPercent:1.2},WMT:{previousDate:'2026-11-30',changePercent:3.5,typicalPercent:1.2},NFLX:{previousDate:'2026-11-30',changePercent:4.1,typicalPercent:1.8},AMD:{previousDate:'2026-11-30',changePercent:4.1,typicalPercent:1.8},CSCO:{previousDate:'2026-11-30',changePercent:5.2,typicalPercent:1.5},PEP:{previousDate:'2026-11-30',changePercent:0.4,typicalPercent:1.2}}}};
const STORIES={
 // Owner, Dec 15: Comcast, Walmart and PepsiCo are outside Tech Phase's universe (offUniverse); the causal company story is Intel's.
 chip:row('Intel agrees to buy chip rival','2026-12-01T20:30:00.000Z',{tickers:['INTC']}),
 wmt:row('Walmart raises holiday sales forecast','2026-12-01T16:05:00.000Z',{tickers:['WMT']}),
 // Owner, Dec 15: Netflix is not high-tech news any more (offUniverse); the must-capture big-tech story of this fixture is AMD's.
 ba:row('AMD signs AI chip supply deal','2026-12-01T17:10:00.000Z',{tickers:['AMD']}),
 pfe:row('Cisco wins federal network contract','2026-12-01T18:00:00.000Z',{tickers:['CSCO']}),
 btc:row('Bitcoin edges up as crypto stocks drift','2026-12-01T19:00:00.000Z',{lane:'market'}),
 old:row('PepsiCo recap: what the company said about last quarter','2026-12-01T15:30:00.000Z',{tickers:['PEP']}),
};
const JA={Intel:['インテル、半導体の同業を買収へ','インテルは半導体の同業を買収することで合意しました。'],Comcast:['コムキャストが同業の買収で合意','コムキャストはケーブル大手の同業を買収することで合意しました。'],Walmart:['ウォルマートが年末商戦の予想を上げる','ウォルマートは年末商戦の売上予想を引き上げました。'],Netflix:['ネットフリックスがスポーツ中継権を獲得','ネットフリックスは人気スポーツの生中継の権利を得ました。'],AMD:['AMD、AI半導体の供給契約を獲得','AMDはAI向け半導体の供給契約を結びました。'],
 Cisco:['シスコが政府の通信網を受注','シスコは米政府機関の通信網の契約を得ました。'],Bitcoin:['ビットコインが小幅高','ビットコインが小幅に上がりました。'],PepsiCo:['ペプシコが前期を振り返る','ペプシコが前の四半期について説明しました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]]??['米国株のニュース','米国株のニュースです。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'StockAnalysis',content:`${content}\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'StockAnalysis',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});};
// One line per story that passes every RIZEL rule (a word of the story, a view, no figure).
const LINES={'インテル、半導体の同業を買収へ':'インテルの買収は半導体業界の再編を映す動きだ。私は持ち株の比重を確かめるだけにします。',コムキャストが同業の買収で合意:'コムキャストの買収は通信株の再編を映す動きだ。私は持ち株の比重を確かめるだけにします。',ウォルマートが年末商戦の予想を上げる:'ウォルマートの強気は個人消費の底堅さを映す話だ。決めた配分はそのままで十分だ。',
 ネットフリックスがスポーツ中継権を獲得:'ネットフリックスの中継権獲得は会員の伸びを支える話です。上がった日に飛びつかないのが私のやり方。',
 'AMD、AI半導体の供給契約を獲得':'AMDの契約はAI向け需要の厚みを映す話です。上がった日に飛びつかないのが私のやり方。',シスコが政府の通信網を受注:'シスコの受注は通信設備の需要の厚みを示す材料です。決めた積立をそのまま続けます。',
 ビットコインが小幅高:'ビットコインの小動きは株の配分を変える材料ではありません。決めた積立をそのまま続けます。',ペプシコが前期を振り返る:'ペプシコの説明は食品株を持つ人に効く話です。決めた積立をそのまま続けます。'};
const drafter=()=>async({article})=>({ja:LINES[article.ja.title]??'米国株の話です。',en:'x',by:'ai'});
// The cause judgement: the stories named in `causal` are causes; a recap is flagged as a rehash.
const judgeOf=causal=>async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:causal.some(w=>s.title.startsWith(w)),adjust:0,movedIndex:false,rehash:/recap/i.test(s.title),eventDate:'',
 reason:{ja:causal.some(w=>s.title.startsWith(w))?'まとめ記事が上げの理由に挙げています':'相場の動きの理由には挙がっていません',en:'x'}}))});
const plan=async(keys,causal)=>{
 const strict=await buildRedoPlan({feed:feedOf(keys.map(k=>STORIES[k])),now:NOW,moves:MOVES,judge:judgeOf(causal),summarize,draft:drafter()});
 const title=id=>strict.candidates.find(c=>c.id===id).source.title.split(' ')[0];
 return {built:strict,titles:strict.planned.map(p=>title(p.id))};
};

// ---- §A4 (owner, Dec 8): 「大事なニュースがある日は必ず拾う。本当にない日は無理に出さない」. The rescue never pads a selection. ----
test('§A4: a strict selection under three is never padded with ordinary same-day stories',async()=>{
 assert.equal(priorityRank(STORIES.wmt.title),null);assert.equal(priorityRank(STORIES.pfe.title),null);
 const {built,titles}=await plan(['chip','wmt','pfe'],['Intel']);
 assert.deepEqual(titles,['Intel']);
 assert.ok(built.planned.every(p=>!p.rescue));assert.equal(built.diagnostics.rescue,undefined,'the rescue pass did not run');
});
test('§A4: a day with only ordinary news publishes nothing (no rescue of unimportant stories)',async()=>{
 const {built}=await plan(['wmt','pfe','old','btc'],[]);
 assert.equal(built.planned.length,0);
 assert.equal(built.diagnostics.rescue.planned,0);
});
test('§A4: an important story the strict pass lost is still picked (a must-capture topic)',async()=>{
 assert.notEqual(priorityRank(STORIES.ba.title),null,'AMD\'s deal is must-capture big-tech news');
 const {built,titles}=await plan(['wmt','ba','pfe'],[]);
 // Dec 8 (determinism): AMD's own stock moved +4.1% (★3 by the table) on must-capture news, so it is a measured company shock:
 // picked by the strict pass with its own move as the evidence, no longer left to the rescue.
 assert.deepEqual(titles,['AMD']);assert.equal(built.planned[0].rescue,undefined);assert.ok(built.planned[0].stars<=RESCUE_MAX_STARS);
 assert.equal(built.diagnostics.forcedShocks,1);
});

// ---- §A5 (owner, Dec 8): a company story's Japanese headline names the company. ----
test('§A5: a single-company headline must name the company: checked, redrafted, else the name is put first',async()=>{
 const nvda=titleCompany({title:'Nvidia delays quarterly filing, shares tumble',tickers:['NVDA'],group:'company'});
 assert.deepEqual(nvda,{ticker:'NVDA',name:'エヌビディア'});
 assert.deepEqual(redoTitleIssues('決算提出の遅れ観測で株価急落',nvda),['no-company']);
 assert.deepEqual(redoTitleIssues('エヌビディア、決算提出の遅れ観測で株価急落',nvda),[]);
 assert.deepEqual(redoTitleIssues('決算提出の遅れ観測で株価急落'),[],'a market-wide story is not checked for a company');
 assert.equal(titleCompany({title:'Chip stocks rally as AI demand lifts semiconductors',group:'market'}),null);
 assert.equal(titleCompany({title:'Micron warns memory prices will keep falling',group:'market'})?.name,'マイクロン','one named company on the market lane');
 assert.equal(redoTitleFallback('決算提出の遅れ観測で株価急落',nvda),'エヌビディア、決算提出の遅れ観測で株価急落');
 assert.match(REDO_TITLE_RULE,/エヌビディア、決算提出の遅れ観測で株価急落/);assert.match(REDO_TITLE_INSTRUCTIONS,/"no-company"/);
 // The redraft is asked with the company; a redraft that still leaves it out gets the name put first.
 const seen=[];
 const good=await draftTitle({title:'決算提出の遅れ観測で株価急落',titleEn:'Nvidia delays quarterly filing, shares tumble',summary:'エヌビディアは決算の提出を遅らせると発表しました。',company:nvda,call:async x=>{seen.push(JSON.parse(x.input));return {title:'エヌビディア、決算提出の遅れで株価急落'};}});
 assert.deepEqual(good,{title:'エヌビディア、決算提出の遅れで株価急落',by:'redraft'});assert.deepEqual(seen[0].codes,['no-company']);assert.equal(seen[0].company,'エヌビディア');
 const still=await draftTitle({title:'決算提出の遅れ観測で株価急落',titleEn:'Nvidia delays quarterly filing',summary:'',company:nvda,call:async()=>({title:'決算提出の遅れで株価急落'})});
 assert.deepEqual(still,{title:'エヌビディア、決算提出の遅れ観測で株価急落',by:'fallback'});
});
test('§A5: in the plan, a company story whose summary headline leaves out the company is fixed before it is listed',async()=>{
 const feed=feedOf([row('Micron warns memory prices will keep falling','2026-12-01T20:30:00.000Z',{tickers:['MU']})]);
 const noName=async c=>{const a=await summarize(c);return {...a,ja:{...a.ja,title:'メモリー価格の下落を警告',content:`マイクロンはメモリー価格の下落が続くと警告しました。\n${Q}`}};};
 const asked=[];
 const built=await buildRedoPlan({feed,now:NOW,moves:MOVES,judge:judgeOf(['Micron']),summarize:noName,draft:drafter(),retitle:x=>{asked.push(x.company);return draftTitle({...x,call:async()=>({title:'マイクロン、メモリー価格の下落を警告'})});}});
 assert.deepEqual(asked,[[{ticker:'MU',name:'マイクロン'}]]);
 assert.equal(built.candidates[0].ja.title,'マイクロン、メモリー価格の下落を警告');
});

// ---- §A6 (owner, Dec 8): a day without today's edition. ----
test('§A6: the top line says there is no major news today and names the shown edition\'s date (ja / en)',()=>{
 const feed={date:'2026-12-06',previous:{today:'2026-12-08',reason:'quiet'}};
 assert.deepEqual(previousEditionText(feed,'ja'),{label:'12/6の衝撃度',line:'今日は大きなニュースはありません。12/6のニュースを表示しています'});
 assert.deepEqual(previousEditionText(feed,'en'),{label:'Shock Gauge for 12/6',line:'No major news today. Showing the news from Dec 6.'});
 assert.match(previousEditionText({...feed,previous:{today:'2026-12-08',reason:'missing'}},'ja').line,/準備中/,'today\'s edition still being prepared keeps its own line');
 assert.deepEqual(RISK_POLICY.status.quiet,{ja:'今日は大きなニュースはありません',en:'No major news today.'});
});
test('§A6: without today\'s edition, 今日やること never shows 「★○のニュースを読む」',()=>{
 const card=readFileSync(new URL('../app/resolute/home/today-card.tsx',import.meta.url),'utf8');
 assert.match(card,/topStory:todayTopStory\(feed\)/,'no top story when an earlier edition is shown (todayTopStory)');
 // Owner correction (Dec 8, follow-up): only the ★ row goes; the shown edition's stories still count, so the rule rows stay.
 assert.doesNotMatch(card,/reason==='quiet'\?\[\]/,'a quiet day keeps its news for the rule rows');
 const base={date:'2026-12-08',thermometer:null,lines:{buyDropPct:10,stopLossPct:25,surgeCapPct:null},stocks:[{symbol:'NVDA',fromReferencePct:-4}],estimate:null,rules:null,shares:null};
 const withStory=todayView({...base,news:[{stars:3,changePercent:-1.2}],topStory:{id:'x',stars:3}});
 assert.ok(withStory.tasks.some(t=>t.id==='story'),'today\'s own edition: the row is there');
 const quiet=todayView({...base,news:[],topStory:null});
 assert.ok(!quiet.tasks.some(t=>t.id==='story'||/のニュースを読む|Read the ★/.test(t.text.ja+t.text.en)));
});

// ---- AD06 (owner, member-audit-1208): 「★3のニュースを読む」 opens that story and highlights it, on the phone and on the PC. ----
test('AD06: the task links to its story; the phone opens its tab, the PC opens its card; both are brought into view and highlighted',()=>{
 const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
 const tasks=read('lib/resolute/today-tasks.ts'),news=read('app/resolute/news/screen.tsx'),cards=read('app/resolute/home/shock-section.tsx'),hook=read('app/resolute/features/linked-story.ts');
 assert.match(tasks,/export const storyHref = \(id: string\) => `\/resolute\/news\?story=\$\{encodeURIComponent\(id\)\}`;/);
 // PC: the news page sends the story on to the home instead of dropping it.
 assert.match(news,/router\.replace\(id\?`\/resolute\?story=\$\{encodeURIComponent\(id\)\}#shock-gauge`:'\/resolute#shock-gauge'\)/);
 assert.match(news,/data-story-id=\{article\.id\} data-linked=\{flash\|\|undefined\}/);
 assert.match(cards,/useState<string\|null>\(\(\)=>linked\|\|null\)/,'the linked card starts open');
 assert.match(cards,/data-story-id=\{a\.id\} data-linked=\{flash&&a\.id===linked\|\|undefined\}/);
 assert.match(hook,/scrollIntoView\(\{block:'start'/);assert.match(hook,/STORY_FLASH_MS=2400/);
 for(const f of ['app/resolute/news/reference.module.css','app/resolute/home/reference.module.css']){const css=read(f);assert.match(css,/@keyframes storyFlash/,f);assert.match(css,/prefers-reduced-motion: reduce/,f);}
 // §A6: no link at all on a day without today's edition (the row is not there; see the §A6 test above).
 assert.match(read('app/resolute/home/today-card.tsx'),/topStory:todayTopStory\(feed\)/);
 assert.match(read('lib/resolute/today-tasks.ts'),/if \(feed\.previous\) return null;/);
});

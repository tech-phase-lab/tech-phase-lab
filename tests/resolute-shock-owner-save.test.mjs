import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,createSign} from 'node:crypto';
import {createClerkClient} from '@clerk/backend';
import {ownerPost,failureText,keepDraft,readDraft,dropDraft,draftKey,fitsBody,IMAGE_BUDGET,BODY_BUDGET,SHRINK_STEPS,PROXY_BODY_LIMIT} from '../lib/resolute/owner-save.ts';
import {articleText,publicUrl,privateAddress,readArticle} from '../lib/resolute/owner-article.ts';
import {parseDraftInput,ownerDraftAccess} from '../lib/resolute/owner-news.ts';
import {notNewsKind,isConcreteEvent} from '../lib/resolute/shock-news-kind.ts';
import {priorityTopics} from '../lib/resolute/shock-priority.ts';
import {editionIntake} from '../services/resolute-api/shock-candidates.mjs';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

// ---- Dec 1: 「公開」 and 「下書きを作る」 failed after the page had been open 12 minutes (Vercel: 3 POST 401 + 1 draft POST 401). ----
test('root cause, reproduced: clerkMiddleware answers an expired session token on a POST as signed out (401), never refreshed',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
 const jwt=claims=>{const h=b64({alg:'RS256',typ:'JWT',kid:'ins_test'}),p=b64(claims);return `${h}.${p}.${createSign('RSA-SHA256').update(h+'.'+p).sign(privateKey).toString('base64url')}`;};
 const clerk=createClerkClient({secretKey:'sk_live_'+'synthetic',publishableKey:'pk_live_'+Buffer.from('clerk.techphase.app$').toString('base64'),jwtKey:publicKey.export({type:'spki',format:'pem'}),telemetry:{disabled:true}});
 const now=Math.floor(Date.now()/1000);
 // A Clerk session token lives 60 seconds; only Clerk's browser script (ClerkProvider) renews it while the page is open.
 const request=(method,age,dest='empty')=>new Request('https://techphase.app/api/resolute/risk/owner',{method,headers:{cookie:`__session=${jwt({sub:'user_owner',sid:'sess_1',iss:'https://clerk.techphase.app',iat:now-age,nbf:now-age-5,exp:now-age+60})}; __client_uat=${now-age-100}`,'sec-fetch-dest':dest,origin:'https://techphase.app',accept:dest==='document'?'text/html':'*/*'}});
 const fresh=await clerk.authenticateRequest(request('POST',0));
 assert.equal(fresh.status,'signed-in');assert.equal(fresh.toAuth().userId,'user_owner');
 const stale=await clerk.authenticateRequest(request('POST',12*60));
 assert.equal(stale.status,'signed-out');assert.equal(stale.reason,'session-token-expired-refresh-non-eligible-non-get');
 // A page load (GET document) is handshaked instead — why the page itself still opened (Vercel: /resolute/news/owner 307 then 200).
 assert.equal((await clerk.authenticateRequest(request('GET',12*60,'document'))).status,'handshake');
});
test('the fix: the owner page runs inside ClerkProvider and hands Clerk\'s getToken to every save',()=>{
 const page=read('app/resolute/news/owner/page.tsx'),identity=read('app/resolute/news/owner/identity.tsx'),screen=read('app/resolute/news/owner/screen.tsx'),pick=read('app/resolute/news/owner/pick.tsx');
 assert.match(page,/<ClerkProvider[^>]*><OwnerIdentity edit=\{edit\}\/><\/ClerkProvider>/);
 assert.match(page,/if\(!isOwnerAccount\(userId\)\)return/,'owner accounts only');
 assert.match(identity,/const \{getToken\}=useAuth\(\);return <OwnerScreen edit=\{edit\} getToken=\{getToken\}\/>/);
 for(const f of [screen,pick]){assert.ok(!f.includes("redirect:'error'"),'a redirect is never thrown away as an unknown error');assert.ok(!/fetch\('\/api\/resolute\/risk\/owner(?:\/draft)?',\{method:'POST'/.test(f),'every POST goes through ownerPost');}
 assert.equal((pick.match(/ownerPost\(/g)??[]).length,5,'picks, draft, the one-story edit, and the RIZEL line settings (owner, Dec 11: the page and the one-story tick)');assert.match(screen,/ownerPost\('\/api\/resolute\/risk\/owner',\{action:'toggle'/);
});
const response=(status,body={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
test('ownerPost: a fresh token before the POST; a 401 refreshes once more and retries once; the real reason otherwise',async()=>{
 const calls=[];const getToken=async o=>{calls.push(['token',o]);return 't';};
 const answers=[response(401,{error:'AUTH_REQUIRED'}),response(200,{revision:4})];
 const fetcher=async(url,init)=>{calls.push(['fetch',url,init.method,init.redirect,init.credentials]);return answers.shift();};
 const ok=await ownerPost('/api/resolute/risk/owner',{action:'picks'},{getToken,fetcher,wait:async()=>{}});
 assert.deepEqual(ok,{ok:true,status:200,value:{revision:4}});
 assert.deepEqual(calls.map(c=>c[0]==='token'?`token:${c[1].skipCache}`:`${c[2]} ${c[3]} ${c[4]}`),['token:true','POST manual same-origin','token:true','POST manual same-origin']);
 // Still 401 after the retry: one retry only, and the owner is told the sign-in ran out, with the text kept.
 let n=0;const twice=await ownerPost('/x',{},{getToken,fetcher:async()=>{n++;return response(401,{error:'AUTH_REQUIRED'});},wait:async()=>{}});
 assert.equal(n,2);assert.equal(twice.ok,false);assert.match(failureText(twice),/ログインが切れています.*入力は残っています/);
 // A network failure is retried once too; a 409 or 503 is not retried.
 n=0;assert.equal((await ownerPost('/x',{},{getToken,fetcher:async()=>{n++;if(n===1)throw TypeError('Load failed');return response(200,{});},wait:async()=>{}})).ok,true);assert.equal(n,2);
 n=0;const conflict=await ownerPost('/x',{},{getToken,fetcher:async()=>{n++;return response(409,{error:'CONFLICT'});},wait:async()=>{}});assert.equal(n,1);assert.match(failureText(conflict,'08:00'),/08:00まで/);
 // A token refresh that throws (offline) does not stop the request; a redirect (opaque) is reported as a sign-in problem.
 const r=await ownerPost('/x',{},{getToken:async()=>{throw Error('offline');},fetcher:async()=>Object.defineProperty(new Response(null,{status:200}),'type',{value:'opaqueredirect'}),wait:async()=>{}});
 assert.equal(r.status,401);
 for(const [status,error,text] of [[0,'network','通信できませんでした'],[403,'INVALID_REQUEST','ブラウザの確認'],[403,'FORBIDDEN','オーナーのアカウントではありません'],[413,'TOO_LARGE','画像が大きすぎます'],[400,'url-unreadable','このURLは読めませんでした'],[503,'RISK_UNAVAILABLE','サーバーが応答しません（503）']])
  assert.ok(failureText({status,error}).includes(text),`${status} ${error}`);
});
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),m};};
test('typed text is kept in localStorage until a save succeeds, also across a revision saved elsewhere',()=>{
 const store=memory(),value={order:['a'],choice:{a:{stars:2,rizel:'今日は指数の発表日を先に見ます。'}},added:[]};
 assert.equal(keepDraft('2026-12-01',3,value,{store,now:new Date('2026-11-30T22:55:00Z')}),true);
 assert.ok(store.m.has(draftKey('2026-12-01')));
 assert.deepEqual(readDraft('2026-12-01',3,{store}).value,value);assert.equal(readDraft('2026-12-01',3,{store}).stale,false);
 assert.equal(readDraft('2026-12-01',4,{store}),null,'by default only on the same revision');
 const stale=readDraft('2026-12-01',4,{store,anyRevision:true});assert.equal(stale.stale,true);assert.deepEqual(stale.value,value,'never thrown away');
 assert.equal(readDraft('2026-12-02',3,{store,anyRevision:true}),null,'another day');
 dropDraft('2026-12-01',{store});assert.equal(readDraft('2026-12-01',3,{store}),null);
 // Storage refused (private mode, full): no crash.
 const broken={getItem:()=>{throw Error('denied');},setItem:()=>{throw Error('full');},removeItem:()=>{throw Error('denied');}};
 assert.equal(keepDraft('2026-12-01',1,value,{store:broken}),false);assert.equal(readDraft('2026-12-01',1,{store:broken}),null);dropDraft('2026-12-01',{store:broken});
 // The page keeps every change and drops the draft only after an ok save.
 const pick=read('app/resolute/news/owner/pick.tsx');
 assert.match(pick,/else keepDraft<KeptPick>\(day\.day,day\.revision,value\);\},\[order,choice,added,overall,ready,key,day\]\);/,'every change is kept');
 assert.match(pick,/if\(!lineNote\|\|lineNote\.startsWith\('英訳'\)\)dropDraft\(day\.day\);setMessage\(done\)/,'dropped after an ok save (a failed line save keeps it)');
 assert.match(pick,/readDraft<KeptPick>\(day\.day,day\.revision,\{anyRevision:true\}\)/);
 assert.ok(!/setMessage\(failureText[^;]*;\s*dropDraft/.test(pick),'a failed save keeps the draft');
});
test('the redesign: removed sections stay removed; one sticky 公開 button with the count and the deadline',()=>{
 const screen=read('app/resolute/news/owner/screen.tsx'),pick=read('app/resolute/news/owner/pick.tsx'),css=read('app/resolute/news/owner/pick.module.css'),all=screen+pick;
 for(const gone of ['要約できなかったニュース','ニュースを貼り付ける','管理用ID','説明（1行に1件',"'日本語':'English'",'最終収集','最終生成','今月のAI費用','手で変える操作はありません','この記事を非表示にする','RIZEL_QUOTE_DRAFTS','未承認の文章案','発表日時','出典URL','英語のタイトル','英語の要約','自分で書く','action:\'paste\'','action:\'quote\''])
  assert.ok(!all.includes(gone),gone);
 assert.ok(!pick.includes('withheld.map'),'withheld stories are not listed');
 assert.match(pick,/公開する（\$\{order\.length\}件・\$\{day\.answerUntil\}まで）/);
 assert.equal((pick.match(/data-owner-bar=""/g)??[]).length,1,'one save button');
 // Owner, Dec 11: the publish button sits under the last story (not floating over the list), before the overall line.
 assert.ok(!/\.bar\{[^}]*position:fixed/.test(css),'the publish button does not float');
 // Owner, Dec 11: the line-only save says what it saves (the overall line and the checkboxes) and that it shows at once.
 // Owner, Dec 11 (later): only the label, the field and 公開; no helper text or placeholder. Other candidates fold into a pull-down.
 assert.ok(pick.includes('>全体の一言（任意）<')&&pick.includes('>公開</button>')&&!pick.includes('空欄でかまいません')&&!pick.includes('書くと、各ニュース'));
 assert.ok(pick.includes('その他のニュース（{rest.length}）')&&/<details[^>]*data-owner-more/.test(pick));
 assert.ok(pick.indexOf('data-owner-bar=""')<pick.indexOf('data-owner-overall=""'),'the publish button comes right after the stories');
 assert.match(screen,/<span>配信\{snapshot\.control\.enabled\?'オン':'停止中'\}<\/span>/,'publishing: the status and the switch only');
 // Compact cards: headline, one summary line, ★ and the line field only when ticked.
 assert.match(css,/\.summary\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
 for(const gone of ['candidateNumbers','numbersNote','c.source.publisher','GROUP_LABEL'])assert.ok(!pick.includes(gone),gone);
 // Adding a story: a screenshot or a URL only.
 assert.match(pick,/スクショで追加<input type="file" accept="image\/\*" multiple hidden/);assert.match(pick,/placeholder="記事のURL"/);
});
test('body size: screenshots are shrunk to fit the draft request; a full pick save fits the proxy limit',()=>{
 assert.ok(SHRINK_STEPS.every(([side,q],i)=>side>=900&&q>=0.5&&(i===0||side<=SHRINK_STEPS[i-1][0])));
 assert.ok(IMAGE_BUDGET*4<=BODY_BUDGET+IMAGE_BUDGET&&BODY_BUDGET<4_500_000,'under Vercel\'s 4.5 MB request body');
 assert.equal(fitsBody(['x'.repeat(IMAGE_BUDGET)]),true);assert.equal(fitsBody(['x'.repeat(IMAGE_BUDGET+1)]),false);
 assert.equal(fitsBody(Array(4).fill('x'.repeat(IMAGE_BUDGET))),true);assert.equal(fitsBody(Array(4).fill('x'.repeat(IMAGE_BUDGET)),1),false,'over the body budget: refused before sending');
 assert.match(read('lib/resolute/risk-proxy.ts'),/size>PROXY_BODY_LIMIT/);
 const line='あ'.repeat(120),summary='い'.repeat(400),id=n=>'o'+String(n).repeat(20);
 const added=[1,2,3].map(n=>({id:id(n),url:'https://news.example/'+'p'.repeat(2000),publisher:'P'.repeat(100),ja:{title:'見'.repeat(100),summary},en:{title:'T'.repeat(200),summary:'s'.repeat(400)},stars:5,addedAt:'2026-11-30T22:00:00.000Z'}));
 const body=JSON.stringify({action:'picks',day:'2026-12-01',baseRevision:99,picks:added.map(a=>({id:a.id,stars:5,rizel:{ja:line,en:'e'.repeat(400)}})),added});
 assert.ok(Buffer.byteLength(body)<PROXY_BODY_LIMIT,`${Buffer.byteLength(body)} bytes`);
});
test('URL drafting: a URL alone is enough; the page is read once, public hosts only; the owner check comes first',async()=>{
 assert.deepEqual(parseDraftInput({url:'https://news.example/ndx'}),{images:[],text:'',url:'https://news.example/ndx'});
 assert.throws(()=>parseDraftInput({}));assert.throws(()=>parseDraftInput({url:'http://news.example/x'}));
 const html=`<html><head><title>x</title><meta property="og:title" content="Nebius ranks 134th ahead of Nasdaq-100 reconstitution"><meta property="og:site_name" content="Example News"><meta name="description" content="The annual ranking was finalized."><script>alert(1)</script></head>
  <body><nav><p>Menu menu menu menu menu menu menu menu menu menu</p></nav><article><h1>Nebius</h1><p>Nebius Group ranked 134th by market value on the ranking day, the report said; the top 125 stay.</p><p>short</p><p>Nasdaq will announce the changes on December 11 &amp; they take effect later in the month.</p></article></body></html>`;
 const a=articleText(html);
 assert.equal(a.title,'Nebius ranks 134th ahead of Nasdaq-100 reconstitution');
 assert.ok(a.text.includes('Publisher: Example News')&&a.text.includes('ranked 134th')&&a.text.includes('December 11 & they'));
 assert.ok(!a.text.includes('alert(1)')&&!a.text.includes('Menu menu')&&!a.text.includes('short'));
 for(const ip of ['127.0.0.1','10.1.2.3','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','::1','fd00::1','::ffff:10.0.0.1'])assert.equal(privateAddress(ip),true,ip);
 assert.equal(privateAddress('93.184.216.34'),false);
 const dns=map=>async h=>map[h]?[{address:map[h]}]:Promise.reject(Error('nx'));
 assert.equal(await publicUrl('https://10.0.0.1/x',dns({})),null);assert.equal(await publicUrl('https://news.example:8443/x',dns({'news.example':'93.184.216.34'})),null);
 assert.equal(await publicUrl('https://intranet.example/x',dns({'intranet.example':'10.0.0.5'})),null);
 assert.equal((await publicUrl('https://news.example/x',dns({'news.example':'93.184.216.34'})))?.href,'https://news.example/x');
 // A redirect to a private host is not followed; an HTML page is read.
 const seen=[];const fetcher=async u=>{seen.push(String(u));return String(u).includes('/moved')?new Response(null,{status:302,headers:{location:'https://intranet.example/'}}):new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});};
 const resolve=dns({'news.example':'93.184.216.34','intranet.example':'10.0.0.5'});
 assert.equal(await readArticle('https://news.example/moved',{fetcher,resolve}),null);assert.deepEqual(seen,['https://news.example/moved']);
 assert.equal((await readArticle('https://news.example/ndx',{fetcher,resolve}))?.title,'Nebius ranks 134th ahead of Nasdaq-100 reconstitution');
 const route=read('app/api/resolute/risk/owner/draft/route.ts');
 assert.ok(route.indexOf('ownerDraftAccess(userId)')<route.indexOf('readArticle(input.url)'),'owner accounts only, before any fetch');
 assert.equal(ownerDraftAccess(OWNER_ACCOUNT_ID),200);assert.equal(ownerDraftAccess(PRODUCTION_OWNER_ACCOUNT_ID),200);assert.equal(ownerDraftAccess('user_member'),403);assert.equal(ownerDraftAccess(null),401);
});

// ---- Intake (owner, Dec 1): futures moves, chatter, opinion and price-only recaps are not news; index changes are. ----
test('not news: futures, opinion, chatter and price-only recaps are recognised deterministically; events are not',()=>{
 const cases={futures:['NASDAQ futures up 300','Stock futures rise ahead of jobs report','Dow futures slip as yields climb','ナスダック先物が上昇'],
  opinion:[['Nvidia Stock: Selloff Overdone','Seeking Alpha'],'Is Broadcom Still A Buy After The Rally?','3 AI Stocks to Buy Before 2027',['Why Nvidia Stock Jumped Today','The Motley Fool'],'Micron: Buying Opportunity After The Dip'],
  chatter:['Stocks making the biggest moves midday: NVDA, TSLA, AAPL','Premarket movers: Nvidia, Micron','Reddit traders pile into chip stocks as WallStreetBets chatter grows'],
  'price-only':['Nasdaq falls 1.2%','Nvidia stock jumps 3%','Micron shares slide 5% in premarket']};
 for(const [kind,list] of Object.entries(cases))for(const c of list){const [t,p]=Array.isArray(c)?c:[c,'Reuters'];assert.equal(notNewsKind(t,p),kind,t);}
 for(const t of ['Nvidia delays China chip shipments','Fed holds rates steady','Nasdaq falls 2% as yields jump','Nebius ranks 134th in Nasdaq-100 annual reconstitution, needs top 125','Micron raises guidance on HBM demand','Exclusive: US weighs new chip export curbs'])
  assert.equal(notNewsKind(t,'Reuters'),null,t);
 assert.equal(notNewsKind('Nvidia slides after export news','Seeking Alpha'),null,'Seeking Alpha news items are plain sentences');
 for(const t of ['Micron raises guidance on HBM demand','Nvidia to acquire startup in $2 billion deal','CoreWeave removed from Nasdaq-100','Commerce Department tightens export controls'])assert.equal(isConcreteEvent(t),true,t);
 assert.equal(isConcreteEvent('Stocks drift'),false);
 // Index additions and removals are a must-capture topic; an index's price move is not.
 for(const t of ['CoreWeave and Nebius face removal from the Nasdaq-100','Nebius ranks 134th ahead of Nasdaq-100 reconstitution','Nasdaq-100 annual reconstitution: CRWV, NBIS likely out','Tesla to join S&P 500','ナスダック100の入れ替え'])
  assert.ok(priorityTopics(t).some(x=>x.key==='index'),t);
 for(const t of ['Nasdaq 100 drops 2% as chips slide','Tesla drops as Nasdaq 100 falls'])assert.ok(!priorityTopics(t).some(x=>x.key==='index'),t);
});
test('intake: the not-news stories never reach the AI; the Nasdaq-100 removal story is a candidate and first in its group',()=>{
 const run=new Date('2026-11-30T21:00:00Z'),at='2026-11-30T19:00:00.000Z';
 const body=t=>`${t}. The report gave the details of what happened and named the companies and the date of the session.`;
 const row=(title,{tickers=[],lane='market',publisher='Reuters'}={})=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,80)}`,publishedAt:at,publisher,tickers,lane,sentiment:'neutral'});
 const feed={ok:true,enabled:false,items:[],officialUpdates:[],reportCoverage:{configured:true,marketLane:true},reportUpdates:[
  row('NASDAQ futures up 300'),row('Stocks making the biggest moves midday: NVDA, TSLA'),row('Nvidia Stock: Selloff Overdone',{publisher:'Seeking Alpha',lane:'company',tickers:['NVDA']}),
  row('Is Broadcom Still A Buy After The Rally?',{lane:'company',tickers:['AVGO']}),row('Wall Street ends mixed in quiet trading as investors await data'),
  row('Nebius and CoreWeave set to be removed from the Nasdaq-100 in annual reconstitution',{lane:'company',tickers:['NBIS','CRWV']}),
  row('Micron raises guidance on HBM demand',{lane:'company',tickers:['MU']})]};
 const {stories,diagnostics}=editionIntake(feed,run);
 const titles=stories.map(s=>s.title);
 for(const t of ['NASDAQ futures up 300','Stocks making the biggest moves midday: NVDA, TSLA','Nvidia Stock: Selloff Overdone','Is Broadcom Still A Buy After The Rally?'])assert.ok(!titles.includes(t),t);
 assert.deepEqual(diagnostics.notNews,{futures:1,opinion:2,chatter:1,'price-only':0,'law-firm':0});
 assert.equal(stories.filter(s=>s.group==='company')[0].title,'Nebius and CoreWeave set to be removed from the Nasdaq-100 in annual reconstitution');
 assert.ok(titles.includes('Micron raises guidance on HBM demand'));
});
test('freshness (owner, Dec 1: 「とにかく新鮮なネタ」): a story older than 18 hours drops one place, the newer of equals first, ages logged',async()=>{
 const {withFreshness,ageStats,FRESH_HOURS,isStale}=await import('../services/resolute-api/shock-candidates.mjs');
 assert.equal(FRESH_HOURS,18);
 const now=new Date('2026-11-30T21:00:00Z'),h=n=>new Date(now.getTime()-n*3600000).toISOString();
 const stories=[{title:'Micron opens a design center',publishedAt:h(30)},{title:'Nvidia delays China chip',publishedAt:h(2)},{title:'AMD wins contract',publishedAt:h(5)},{title:'Fed holds rates steady',publishedAt:h(25)},{title:'Intel names new CFO',publishedAt:h(20)}];
 assert.deepEqual(stories.map(c=>isStale(c,now)),[true,false,false,true,true]);
 const p=key=>({key,stars:3,reason:{ja:'x',en:'x'}});
 const r=withFreshness({market:[p('s4')],company:[p('s1'),p('s2'),p('s3'),p('s5')]},stories,now);
 // s1 (30 h) drops one place and meets s2 on place 1: the newer s2 first. s5 (20 h) drops below the end. Nothing is removed.
 assert.deepEqual(r.company.map(x=>x.key),['s2','s1','s3','s5']);
 assert.deepEqual(r.market.map(x=>x.key),['s4'],'a must-capture story stays even when old');
 assert.deepEqual(ageStats(stories,now),{min:2,median:20,max:30,stale:3});
 assert.equal(ageStats([],now),null);
 // Among equal stories in the intake, the newer one is listed first (recency before the text-length tie-break).
 const body=t=>`${t}. The report gave the details of what happened and named the companies and the date of the session.`;
 const row=(title,at,t)=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title)}`,publishedAt:at,publisher:'Reuters',tickers:[t],lane:'company',sentiment:'neutral'});
 const {stories:intake,diagnostics}=editionIntake({ok:true,enabled:false,items:[],officialUpdates:[],reportCoverage:{configured:true,marketLane:true},reportUpdates:[row('Micron opens a factory in Idaho','2026-11-30T14:00:00.000Z','MU'),row('AMD opens a factory in Texas','2026-11-30T19:00:00.000Z','AMD')]},now);
 assert.deepEqual(intake.map(c=>c.title),['AMD opens a factory in Texas','Micron opens a factory in Idaho']);
 assert.deepEqual(Object.keys(diagnostics.ageHours),['min','median','max','stale']);
 assert.match(read('services/resolute-api/shock-candidates.mjs'),/ranking:withMeasuredCap\(withFreshness\(withPriority\(r0\.ranking,stories\),stories,now\),stories\)/);
});

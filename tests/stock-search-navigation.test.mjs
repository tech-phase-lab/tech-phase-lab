import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { stockSearchUrl, stockSearchReturnPosition } from '../lib/research/stock-search-navigation.ts';
const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync(new URL('../app/research/stocks/stock-directory.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const entries = [{ ticker:'VS',cik:1,exchange:'NASDAQ',name:'Versus' },{ ticker:'VST',cik:2,exchange:'NYSE',name:'Vistra' }];
function harness(t, initial='/research/stocks?q=VS') {
  const saved = { document:globalThis.document, window:globalThis.window, fetch:globalThis.fetch, requestAnimationFrame:globalThis.requestAnimationFrame };
  const slots=[], effects=[], timers=new Map(), frames=new Map(), stack=[{url:initial,state:null}], requests=[];
  let index=0, cursor=0, dirty=true, tree, timerId=0;
  const hooks={
    useState(value){const id=index++; if(!(id in slots))slots[id]=value; return [slots[id],next=>{const v=typeof next==='function'?next(slots[id]):next;if(!Object.is(v,slots[id])){slots[id]=v;dirty=true;}}];},
    useRef(value){const id=index++;return slots[id]??(slots[id]={current:value});},
    useEffect(fn,deps){const id=index++;const prior=slots[id];if(!prior||deps.some((d,i)=>!Object.is(d,prior.deps[i]))){effects.push(()=>{prior?.cleanup?.();slots[id]={deps,cleanup:fn()};});}},
    useEffectEvent(fn){const id=index++;if(!slots[id])slots[id]={fn,call:(...args)=>slots[id].fn(...args)};slots[id].fn=fn;return slots[id].call;}
  };
  const history={get state(){return stack[cursor].state;},replaceState(state,_,url){if(state)state.__NA=true;stack[cursor]={state,url};dirty=true;},pushState(state,_,url){assert.equal(state?.__NA,undefined,'do not reuse a Next.js-decorated replaceState argument');stack.splice(cursor+1);stack.push({state,url});cursor++;dirty=true;},back(){cursor=Math.max(0,cursor-1);dirty=true;},forward(){cursor=Math.min(stack.length-1,cursor+1);dirty=true;}};
  globalThis.window={history,scrollY:620,scrollTo:({top})=>{window.scrollY=top;},setTimeout:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),requestAnimationFrame:fn=>{const id=++timerId;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id)};
  globalThis.document={querySelector:()=>({getBoundingClientRect:()=>({bottom:96})})};
  globalThis.requestAnimationFrame=window.requestAnimationFrame;
  globalThis.fetch=url=>new Promise(resolve=>requests.push({url,resolve}));
  const mod={exports:{}};
  new Function('require','module','exports',compiled)(name=>{
    if(name==='react')return {...require('react'),...hooks};
    if(name==='next/navigation')return {useSearchParams:()=>new URL(stack[cursor].url,'https://example.test').searchParams};
    if(name==='../use-research-language')return {useResearchLanguage:()=>['ja',()=>{}]};
    if(name==='../use-stock-favorites')return {useStockFavorites:()=>({favorites:[],toggle:()=>{},editable:true})};
    if(name==='./use-stock-history')return {useStockHistory:()=>({history:[],remember:()=>{},clear:()=>{}})};
    if(name==='@/lib/research/stock-search-navigation')return {stockSearchUrl,stockSearchReturnPosition};
    if(name==='react/jsx-runtime')return require(name);
    if(name==='./source-list')return {SOURCES_NOTE:{ja:'',en:''}};
    return {default:()=>null,MarketWorkspace:()=>null};
  },mod,mod.exports);
  function nodes(node=tree){if(!node||typeof node!=='object')return [];return [node,...[].concat(node.props?.children??[]).flat(Infinity).filter(child=>child!=null).flatMap(child=>nodes(child))];}
  function render(){for(let count=0;dirty&&count<25;count++){dirty=false;index=0;tree=mod.exports.default();for(const n of nodes())if(n.type==='div'&&n.props.ref)n.props.ref.current={getBoundingClientRect:()=>({top:500-window.scrollY})};for(const run of effects.splice(0))run();}assert.equal(dirty,false,'render settles');for(const [id,fn] of [...frames]){frames.delete(id);fn();}}
  async function answer(request,data){request.resolve({ok:true,json:async()=>data});await new Promise(r=>setImmediate(r));render();}
  t.after(()=>{Object.assign(globalThis,saved);});
  render();
  return {render,nodes,history,requests,stack,url:()=>stack[cursor].url,runSearch:async()=>{for(const [id,fn] of [...timers]){timers.delete(id);fn();}await answer(requests.at(-1),{ok:true,results:entries});},answer,
    open:()=>{const rows=nodes().find(n=>Array.isArray(n.props?.results)&&n.props?.onSelect);rows.props.onSelect(rows.props.results.find(e=>e.ticker==='VST'));render();}};
}
test('detail Back restores matches, query and scroll; late profile responses cannot reopen it',async t=>{
 const h=harness(t);await h.runSearch();h.open();assert.match(h.url(),/stock=VST/);assert.equal(h.stack.length,2);
 const profile=h.requests.at(-1);window.scrollY=20;h.history.back();h.render();assert.equal(h.url(),'/research/stocks?q=VS');assert.equal(window.scrollY,620);
 assert.equal(h.nodes().filter(n=>n.type==='button'&&n.props['aria-current']==='true').length,0);
 await h.answer(profile,{ok:true,profile:{ticker:'VST',name:'Vistra',exchange:'NYSE',recentFilings:[]}});
 assert.equal(h.nodes().filter(n=>n.props?.ticker==='VST').length,0);
 h.history.forward();h.render();assert.match(h.requests.at(-1).url,/ticker=VST/);
});
test('typing replaces stale URL query, without adding one Back step per keystroke',async t=>{
 const h=harness(t,'/research/stocks?q=APH');
 h.nodes().find(n=>n.type==='input').props.onChange({target:{value:'アリスタ & VS'}});h.render();
 assert.equal(new URL(h.url(),'https://example.test').searchParams.get('q'),'アリスタ & VS');assert.equal(h.stack.length,1);
});
test('a directly opened detail restores its selection and can return without leaving the site',async t=>{
 const h=harness(t,stockSearchUrl('VS','VST:2:NYSE'));await h.runSearch();assert.match(h.requests.at(-1).url,/ticker=VST/);
 h.nodes().find(n=>n.type==='button'&&[].concat(n.props.children).includes('検索結果')).props.onClick();h.render();assert.equal(h.url(),'/research/stocks?q=VS');
});

test('opening a stock folds the search away and starts the stock page at the top (owner, Nov 25)',async t=>{
 const h=harness(t);await h.runSearch();h.open();
 assert.equal(window.scrollY,0,'the page scrolls to the top when a stock is chosen');
 const hiddenWrappers=h.nodes().filter(n=>n.type==='div'&&n.props.hidden===true);
 assert.ok(hiddenWrappers.length>=2,'heading, history and results are hidden, not removed');
 assert.ok(h.nodes().some(n=>n.type==='button'&&[].concat(n.props.children).includes('検索結果')),'the thin bar has 「‹ 検索結果」');
 await h.answer(h.requests.at(-1),{ok:true,profile:{ticker:'VST',name:'Vistra',exchange:'NYSE',recentFilings:[]}});
 assert.equal(window.scrollY,0,'loaded detail stays at the top');
});
test('typing an exact ticker shows its one result instead of opening it',async t=>{
 const h=harness(t,'/research/stocks?q=VST');await h.runSearch();
 assert.doesNotMatch(h.url(),/stock=/);assert.equal(h.requests.filter(r=>/ticker=/.test(r.url)).length,0);
 assert.equal(h.nodes().filter(n=>n.type==='div'&&n.props.hidden===true).length,0,'the results screen is showing');
});
// Owner, Dec 14: the slim field is edited in place: typing keeps the chosen stock open (its matches show under the field), × empties the field there.
test('the slim field: typing stays on the stock, × clears the field in place',async t=>{
 const h=harness(t);await h.runSearch();h.open();
 const slim=()=>h.nodes().filter(n=>n.type==='input').at(0);
 assert.equal(slim().props.value,'VST','the slim field shows the chosen ticker, not the query');
 slim().props.onChange({target:{value:'VSX'}});h.render();
 assert.equal(slim().props.value,'VSX');
 assert.equal(new URL(h.url(),'https://example.test').searchParams.get('stock'),'VST:2:NYSE','typing keeps the stock open');
 assert.ok(h.nodes().filter(n=>n.type==='div'&&n.props.hidden===true).length>=2,'the results screen stays folded away');
 const clear=h.nodes().find(n=>n.type==='button'&&n.props['aria-label']==='入力を消す');clear.props.onClick();h.render();
 assert.equal(slim().props.value,'');
 assert.equal(new URL(h.url(),'https://example.test').searchParams.get('stock'),'VST:2:NYSE');
});
// Owner, Dec 18: 「左上の検索結果に戻ったら、調べた銘柄名も消してほしい」 (typing MU, opening Micron, then 「‹ 検索結果」 still showed "MU" in the field).
// 「‹ 検索結果」 now shows the search field empty; the results, the address, the scroll position and everything else stay as they were.
test('「‹ 検索結果」 empties the search field and keeps the results, address and scroll',async t=>{
 const h=harness(t);await h.runSearch();
 const field=()=>h.nodes().find(n=>n.type==='input'&&!n.props.ref);
 const rows=()=>h.nodes().find(n=>Array.isArray(n.props?.results)&&n.props?.onSelect);
 assert.equal(field().props.value,'VS');
 h.open();assert.match(h.url(),/stock=VST/);
 const searches=h.requests.filter(r=>/[?&]q=/.test(r.url)).length;
 h.nodes().find(n=>n.type==='button'&&[].concat(n.props.children).includes('検索結果')).props.onClick();h.render();
 assert.equal(h.url(),'/research/stocks?q=VS','the address keeps the search (Back and reload find it)');
 assert.equal(window.scrollY,620,'the results at the same scroll position');
 assert.equal(field().props.value,'','the field is empty');
 assert.deepEqual(rows().props.results.map(e=>e.ticker),['VS','VST'],'the results stay');
 assert.equal(h.nodes().filter(n=>n.type==='div'&&n.props.hidden===true).length,0,'the results screen is showing');
 assert.equal(h.requests.filter(r=>/[?&]q=/.test(r.url)).length,searches,'no new search');
 assert.equal(h.nodes().find(n=>n.type==='button'&&n.props['aria-label']==='入力を消す'),undefined,'no × beside an empty field');
 // Typing starts a new search from the empty field, as before.
 field().props.onChange({target:{value:'N'}});h.render();
 assert.equal(field().props.value,'N');assert.equal(new URL(h.url(),'https://example.test').searchParams.get('q'),'N');
});
test('the field is emptied only by 「‹ 検索結果」: the browser Back and opening a stock again show the search as before',async t=>{
 const h=harness(t);await h.runSearch();
 const field=()=>h.nodes().find(n=>n.type==='input'&&!n.props.ref);
 h.open();h.history.back();h.render();
 assert.equal(h.url(),'/research/stocks?q=VS');assert.equal(field().props.value,'VS','the browser Back keeps the text');
 h.open();h.nodes().find(n=>n.type==='button'&&[].concat(n.props.children).includes('検索結果')).props.onClick();h.render();
 assert.equal(field().props.value,'');
 h.open();h.history.back();h.render();assert.equal(field().props.value,'VS','opening a stock again resets it');
});

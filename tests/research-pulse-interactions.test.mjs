import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

// A deterministic hook harness, not a mobile browser simulation.
let active;
const runtime={feed:null,reduced:false,timers:new Map(),delays:[],serial:0};
const slot=initial=>{const index=active.cursor++;if(!(index in active.slots))active.slots[index]=initial();return index;};
runtime.useState=initial=>{const owner=active,index=slot(()=>typeof initial==='function'?initial():initial);return [owner.slots[index],value=>{owner.slots[index]=typeof value==='function'?value(owner.slots[index]):value;}];};
runtime.useRef=initial=>{const index=slot(()=>({current:initial}));return active.slots[index];};
runtime.useEffect=(callback,deps)=>{const owner=active,index=slot(()=>null),old=owner.slots[index];if(!old||!deps||deps.some((x,i)=>!Object.is(x,old.deps[i])))owner.effects.push(()=>{old?.cleanup?.();owner.slots[index]={deps,cleanup:callback()};});};
runtime.useSyncExternalStore=(_,snapshot)=>snapshot();
runtime.window={matchMedia:()=>({matches:runtime.reduced})};
runtime.document={hidden:false,fonts:{ready:{then:()=>{}}}};
runtime.setInterval=(callback,ms)=>{const id=++runtime.serial;runtime.timers.set(id,callback);runtime.delays.push(ms);return id;};
runtime.clearInterval=id=>runtime.timers.delete(id);
runtime.setTimeout=()=>0;runtime.clearTimeout=()=>{};
globalThis.__pulseInteractionRuntime=runtime;
const require=createRequire(import.meta.url);
let source=await readFile(new URL('../app/research/research-pulse.tsx',import.meta.url),'utf8');
source=source.replace('import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";',
  'const runtime=globalThis.__pulseInteractionRuntime; const {useEffect,useRef,useState,useSyncExternalStore,window,document,setInterval,clearInterval,setTimeout,clearTimeout}=runtime; const useLayoutEffect=useEffect;');
source=source.replace('import { newsSnapshot, serverNewsSnapshot, subscribeNews } from "@/lib/research/news-snapshot";','const newsSnapshot=()=>runtime.feed;const serverNewsSnapshot=newsSnapshot;const subscribeNews=()=>()=>{};');
source=source.replace('import { WATCH_TICKERS } from "@/lib/research/flash-rows";','const WATCH_TICKERS = new Set(["NVDA"]);');
source=source.replace('import { useFullReread } from "./use-full-alerts";','const useFullReread=()=>()=>{};'); // the full-access re-read (PRO audit, Nov 29) is tested elsewhere
for(const name of ['news-pulse-items','news-time','news-band','company-wire','wire-store','news-startup','alerts-access'])source=source.replace(`"@/lib/research/${name}"`,JSON.stringify(new URL(`../lib/research/${name}.ts`,import.meta.url).href));
source=source.replace('const [wireSettled, setWireSettled] = useState(false);','const [wireSettled, setWireSettled] = useState(true);').replace('const [gaveUp, setGaveUp] = useState(false);','const [gaveUp, setGaveUp] = useState(true);');
// The band carries the Stock News API stories only (owner, Nov 15): the harness hands the component its company-wire rows directly.
source=source.replace('const [wire, setWire] = useState<Record<string, CompanyWireItem[]>>({});','const [wire, setWire] = useState<Record<string, CompanyWireItem[]>>(runtime.wire ?? {});');
source=source.replace('import styles from "./research-pulse.module.css";','const styles={pulse:"pulse",strip:"strip",item:"item",in:"in",out:"out",live:"live",hd:"hd",sym:"sym",tm:"tm",wave:"wave",flash:"flash",slot:"slot",sizer:"sizer"};');
const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext}}).outputText.replace('"react/jsx-runtime"',JSON.stringify(pathToFileURL(require.resolve('react/jsx-runtime')).href));
const {default:ResearchPulse}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
function context(){return {cursor:0,slots:[],effects:[]};}
function render(owner,props){active=owner;owner.cursor=0;owner.effects=[];const tree=ResearchPulse(props);owner.effects.forEach(run=>run());return tree;}
const story=(id,at,ja,short=ja)=>({id,titleEn:`NVDA headline ${id}`,titleJa:ja,shortJa:short,publisher:'Reuters',origin:'third-party',url:`https://example.com/news/${id}`,publishedAt:at,source:'stocknews'});
const feedAt={checkedAt:Date.parse('2026-10-04T10:00:00Z'),data:{ok:true,enabled:false,items:[]}};
const shown=tree=>tree.props.children[0].props.children.find(child=>child&&child.props?.line&&!child.props.leaving).props.line;
function reset(){runtime.timers.clear();runtime.delays=[];runtime.reduced=false;}

test('the band changes every five seconds, holds while pressed, resumes on release, and stops entirely with reduced motion',()=>{
  reset();const owner=context();
  runtime.feed=feedAt;runtime.wire={NVDA:[story('a','2026-10-03T23:15:00Z','NVDA、新製品を発表'),story('b','2026-10-03T22:15:00Z','NVDA、増配を発表')]};
  let tree=render(owner,{lang:'ja'});
  assert.deepEqual(runtime.delays,[5000]);assert.equal(runtime.timers.size,1);
  const first=shown(tree).id;
  [...runtime.timers.values()][0]();tree=render(owner,{lang:'ja'});
  assert.notEqual(shown(tree).id,first);assert.equal(shown(tree).band,'NVDA、増配を発表');
  tree.props.onPointerDown();tree=render(owner,{lang:'ja'});
  assert.equal(runtime.timers.size,0,'no change while pressed');
  tree.props.onPointerUp();tree=render(owner,{lang:'ja'});
  assert.equal(runtime.timers.size,1,'resumes on release');
  tree.props.onPointerDown();tree=render(owner,{lang:'ja'});tree.props.onPointerLeave();tree=render(owner,{lang:'ja'});assert.equal(runtime.timers.size,1,'sliding the finger off also releases');
  // A tap or a swipe skips the headline (owner, Nov 5).
  const at=()=>shown(tree).band;
  const before=at();
  tree.props.onPointerDown({clientX:200});tree=render(owner,{lang:'ja'});tree.props.onPointerUp({clientX:202});tree=render(owner,{lang:'ja'});
  assert.notEqual(at(),before,'a tap shows the next headline');
  const afterTap=at();
  tree.props.onPointerDown({clientX:200});tree=render(owner,{lang:'ja'});tree.props.onPointerUp({clientX:120});tree=render(owner,{lang:'ja'});
  assert.notEqual(at(),afterTap,'a swipe left shows the next headline');
  const afterLeft=at();
  tree.props.onPointerDown({clientX:120});tree=render(owner,{lang:'ja'});tree.props.onPointerUp({clientX:200});tree=render(owner,{lang:'ja'});
  assert.notEqual(at(),afterLeft,'a swipe right shows the one before');
  tree.props.onPointerDown({clientX:200});tree=render(owner,{lang:'ja'});tree.props.onPointerUp({clientX:220});tree=render(owner,{lang:'ja'});
  assert.equal(runtime.timers.size,1,'a short drag that is neither tap nor swipe only resumes');
  runtime.reduced=true;tree=render(owner,{lang:'ja'});assert.equal(runtime.timers.size,0);
  assert.equal(tree.props.children[1].props.className.includes('flash'),false);
  runtime.feed=null;assert.equal(render(owner,{lang:'ja'}),null);
});

test('Dec 6: a story is shown with the headline its measurement found on one line, and skipped when none fits (never wrapped)',()=>{
  reset();const owner=context();
  runtime.feed=feedAt;runtime.wire={NVDA:[story('a','2026-10-03T23:15:00Z','AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告と発表',null),story('b','2026-10-03T22:15:00Z','NVDA、増配を発表')]};
  let tree=render(owner,{lang:'ja'});
  // Before it is measured (the first render, before the first paint) the story offers its full headline.
  assert.equal(shown(tree).band,'AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告と発表');
  const sizers=()=>tree.props.children[0].props.children[0];
  const sizer=sizers().find(child=>child.props.line.id.endsWith('a'));
  assert.deepEqual(sizer.props.line.bands,['AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告と発表']);
  // The measurement says it fits on no line: the band skips it and shows the next story.
  sizer.props.onFit(`${sizer.props.line.id}\u0001${sizer.props.line.bands.join('\u0001')}`,null);
  tree=render(owner,{lang:'ja'});
  assert.equal(shown(tree).band,'NVDA、増配を発表');
  assert.equal(runtime.timers.size,0,'one story left: no rotation');
  assert.equal(sizers().length,2,'the skipped story is still measured, so a wider screen can show it again');
});

test('a fresh open shows the first company-headline answer at once, without waiting for later rounds (Nov 19)',async()=>{
  reset();const owner=context();
  const realFetch=globalThis.fetch,realNow=performance.now;let clock=0;
  const pending=[];
  globalThis.fetch=()=>new Promise(resolve=>pending.push(resolve));
  performance.now=()=>clock;
  const answer=items=>({ok:true,json:async()=>({ok:true,items})});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  try {
    runtime.feed=null;runtime.wire=undefined;
    let tree=render(owner,{lang:'ja'});await settle();
    assert.equal(pending.length,1,'the page asks for the company headlines once');
    // The news answer arrives first: it does not ask again for what is already on its way (no second answer to jump to).
    runtime.feed=feedAt;tree=render(owner,{lang:'ja'});await settle();
    assert.equal(pending.length,1);
    pending[0](answer({NVDA:[story('a','2026-10-03T23:15:00Z','NVDA、新製品を発表')]}));await settle();
    tree=render(owner,{lang:'ja'});
    assert.equal(shown(tree).band,'NVDA、新製品を発表','the answer still on its way is used, not thrown away');
    // Later refreshes ask as before; an older answer never replaces a newer one.
    clock=10_000;runtime.feed={...feedAt,checkedAt:feedAt.checkedAt+10_000};render(owner,{lang:'ja'});
    await settle();
    clock=20_000;runtime.feed={...feedAt,checkedAt:feedAt.checkedAt+20_000};render(owner,{lang:'ja'});await settle();
    assert.equal(pending.length,3);
    pending[2](answer({NVDA:[story('c','2026-10-03T23:45:00Z','NVDA、提携を発表')]}));await settle();
    pending[1](answer({NVDA:[story('b','2026-10-03T23:30:00Z','NVDA、増配を発表')]}));await settle();
    tree=render(owner,{lang:'ja'});
    assert.equal(shown(tree).band,'NVDA、提携を発表');
  } finally { globalThis.fetch=realFetch;performance.now=realNow;runtime.wire=undefined; }
});

test('without a news answer the band opens on the company headlines alone',async()=>{
  reset();const owner=context();
  const realFetch=globalThis.fetch;
  globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,items:{NVDA:[story('a',new Date(Date.now()-60_000).toISOString(),'NVDA、新製品を発表')]}})});
  try {
    runtime.feed=null;runtime.wire=undefined;
    render(owner,{lang:'ja'});await new Promise(resolve=>setImmediate(resolve));
    assert.equal(shown(render(owner,{lang:'ja'})).band,'NVDA、新製品を発表');
  } finally { globalThis.fetch=realFetch; }
});

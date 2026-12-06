import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
// Dec 6: the stream no longer waits for the box to come into view (below the fold it said 「接続中…」 indefinitely).
test('price target GET and the live stream start at once, whether or not the panel is on screen',()=>{
 const source=read('app/research/price-targets-panel.tsx').replace(/^import .*;\n/gm,'').replace('export default function','function').replace(/  const t = \(ja:[\s\S]*$/, '  return null;\n}');
 const requests=[];let cleanup;
 const run=new Function('useRef','useState','useEffect','useCalendarClock','createSnapshotRevisionGuard','IntersectionObserver','document','observePageActivity','fetch',stripTypeScriptTypes(source)+'; PriceTargetsPanel({lang:"ja"});');
 run(()=>({current:{}}),v=>[typeof v==='function'?v():v,()=>{}],fn=>{cleanup=fn();},()=>0,()=>({beginFallback:()=>()=>true}),class{observe(){}disconnect(){}},{hidden:false,addEventListener(){},removeEventListener(){}},()=>()=>{},(url,options)=>{requests.push({url,options});return new Promise(()=>{});});
 assert.deepEqual(requests.map(r=>r.url),['/api/research/price-targets','/api/research/price-targets/stream']);
 assert.doesNotMatch(read('app/research/price-targets-panel.tsx'),/IntersectionObserver/);
 cleanup();assert.ok(requests.every(r=>r.options.signal.aborted));
});
test('the streamed home data includes the already fetched news snapshot',()=>{
 assert.match(read('app/research/page.tsx'),/news={null}/); // the public home HTML never embeds the full watched-company feed; the startup fetch carries the FREE/PRO-limited one
 assert.match(read('app/research/home-dashboard.tsx'),/initialNews={live.news}/);
});

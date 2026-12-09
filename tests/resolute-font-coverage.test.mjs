// RESOLUTE's subset fonts (app/resolute/fonts) must hold every character RESOLUTE's own strings use (owner, Dec 6: 「平常」's 平 was
// missing from both subsets and fell back to the phone's font). The characters come from scripts/resolute/font-charset.mjs; the
// fonts' character maps are read straight from the WOFF2 files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';
import {resoluteCharacters,resoluteFiles} from '../scripts/resolute/font-charset.mjs';

/** Symbols Noto Sans JP / Noto Serif JP do not have at all (not in Google Fonts' full sources either): they always come from the
 * device, whatever the subset. A new character outside the fonts must be added here on purpose. */
const NOT_IN_NOTO_JP=new Set(['⋮','▴','▾','⚓','✕','🔒']);

/** The code points a WOFF2 font maps to a glyph (cmap format 12, else 4). */
export function woff2Cmap(path){
 const buf=readFileSync(path),dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
 assert.equal(buf.toString('latin1',0,4),'wOF2');
 const numTables=dv.getUint16(12),compressed=dv.getUint32(20);
 let p=48;const base128=()=>{let v=0;for(let i=0;i<5;i++){const b=buf[p++];v=v*128+(b&0x7f);if(!(b&0x80))return v;}throw Error('UIntBase128');};
 const tables=[];
 for(let i=0;i<numTables;i++){
  const flags=buf[p++],index=flags&0x3f,version=flags>>6;let tag=index;
  if(index===63){tag=buf.toString('latin1',p,p+4);p+=4;}
  const orig=base128(),glyfLoca=index===10||index===11,transformed=glyfLoca?version===0:version!==0;
  tables.push({tag,length:transformed?base128():orig});
 }
 const data=brotliDecompressSync(buf.subarray(p,p+compressed));let off=0,cmap=null;
 for(const t of tables){if(t.tag===0)cmap=data.subarray(off,off+t.length);off+=t.length;}
 assert.ok(cmap,'cmap table');
 const c=new DataView(cmap.buffer,cmap.byteOffset,cmap.byteLength),records=[];
 for(let i=0;i<c.getUint16(2);i++)records.push({platform:c.getUint16(4+i*8),encoding:c.getUint16(6+i*8),offset:c.getUint32(8+i*8)});
 const pick=records.find(r=>r.platform===3&&r.encoding===10)??records.find(r=>r.platform===3&&r.encoding===1);
 const at=pick.offset,format=c.getUint16(at),out=new Set();
 if(format===12){
  for(let g=0,n=c.getUint32(at+12);g<n;g++){const s=c.getUint32(at+16+g*12),e=c.getUint32(at+20+g*12),glyph=c.getUint32(at+24+g*12);for(let cp=s;cp<=e;cp++)if(glyph+cp-s)out.add(cp);}
 }else if(format===4){
  const seg=c.getUint16(at+6)/2,end=at+14,start=end+seg*2+2,delta=start+seg*2,range=delta+seg*2;
  for(let i=0;i<seg;i++){const e=c.getUint16(end+i*2),s=c.getUint16(start+i*2),d=c.getInt16(delta+i*2),ro=c.getUint16(range+i*2);
   for(let cp=s;cp<=e&&cp!==0xffff;cp++){const glyph=ro?c.getUint16(range+i*2+ro+(cp-s)*2):(cp+d)&0xffff;if(glyph)out.add(cp);}}
 }else throw Error('cmap format '+format);
 return out;
}

const files=resoluteFiles(),used=resoluteCharacters(files);

test('the character list reads RESOLUTE’s pages and what they import, not comments or the relationship-map data',()=>{
 for(const f of ['app/resolute/home/market-chart-card.tsx','lib/resolute/thermometer-view.ts','lib/resolute/today-tasks.ts','app/resolute/tonight/screen.tsx',
  'app/resolute/diagnosis','app/resolute/checkout','app/resolute/lp/landing.tsx','lib/legal/terms-ja.ts'])
  assert.ok(files.some(x=>x===f||x.startsWith(f+'/')),f);
 assert.ok(!files.some(f=>f.startsWith('data/')||f.startsWith('services/')));
 for(const ch of '平常冷熱前日比終値今夜息買増損切')assert.ok(used.includes(ch),ch);
});

for(const [name,file] of [['Noto Sans JP','noto-sans-jp.woff2'],['Noto Serif JP','noto-serif-jp.woff2']]){
 test(`${name} subset holds every character RESOLUTE uses, and ASCII`,()=>{
  const cmap=woff2Cmap(new URL('../app/resolute/fonts/'+file,import.meta.url));
  for(let cp=0x20;cp<0x7f;cp++)assert.ok(cmap.has(cp),`ASCII ${cp.toString(16)}`);
  const missing=used.filter(ch=>!cmap.has(ch.codePointAt(0))&&!NOT_IN_NOTO_JP.has(ch));
  assert.deepEqual(missing,[],`${file} is missing ${missing.join('')}: regenerate the subset (app/resolute/fonts/README.md)`);
  for(const ch of NOT_IN_NOTO_JP)assert.ok(!cmap.has(ch.codePointAt(0)),`${ch} is in the font now: take it off NOT_IN_NOTO_JP`);
 });
}

// Shock Gauge (owner, Dec 8 follow-up): the fixed words the headline and RIZEL line generators add to a published story live in
// services/ (not read by the character list above): the safe-line templates, the words that replace a coined headline word, the
// Japanese names of the companies the headline rule adds, and the joining words. They are shown in RESOLUTE's font, so the subsets
// hold them too. (The AI's own words are dynamic: any character the subsets lack is drawn by the device's Japanese font, see
// app/resolute/fonts/README.md.)
test('the Shock Gauge generators\' fixed words (safe lines, headline names and replacements) are in both subsets',async()=>{
 // Dec 10 (owner, shock-rebuild-1210 §6): the template lines are gone; the fixed words left are the macro headlines and summaries
 // (shock-macro.ts, read by the character list above), the headline names and the replacement words.
 const {redoTitleFallback}=await import('../lib/resolute/shock-redo.ts');
 const {otherCompanies}=await import('../lib/resolute/risk-companies.ts');
 const text=[
  ...['メガマージャー','メガディール','超大型買収','メガ再編'].map(w=>redoTitleFallback(`${w}交渉`,[{ticker:'TSLA',name:'テスラ'},{ticker:'SPACEX',name:'スペースX'}])),
  ...otherCompanies('SpaceX OpenAI Anthropic xAI Berkshire Hathaway Paramount Warner Bros. Discovery Disney').map(o=>o.name)].join('');
 const chars=[...new Set(text)].filter(ch=>ch.codePointAt(0)>0x7e);
 for(const file of ['noto-sans-jp.woff2','noto-serif-jp.woff2']){
  const cmap=woff2Cmap(new URL('../app/resolute/fonts/'+file,import.meta.url));
  const missing=chars.filter(ch=>!cmap.has(ch.codePointAt(0))&&!NOT_IN_NOTO_JP.has(ch));
  assert.deepEqual(missing,[],`${file} is missing ${missing.join('')}`);
 }
});

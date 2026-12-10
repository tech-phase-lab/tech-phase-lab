"use client";
import {useCallback,useEffect,useState} from 'react';
import {rizelCopyIssues} from '@/lib/resolute/risk-copy-check';
import {RIZEL_LINES,RIZEL_MAX_CHARS} from '@/lib/resolute/shock-picks';
import s from '../diagnosis.module.css';
import l from './line.module.css';
type Line={ja:string;en:string;enBy:'ai'|'owner'|null;updatedAt:string}|null;
type View={day:string;published:boolean;titles:string[];line:Line;days?:string[];saved?:boolean;deleted?:boolean;translated?:'ok'|'failed'|'kept'};
type Link={t:string}|{k:string};
/** The RIZEL wording rules (risk-copy-check.ts) as soft notes only: the owner's own text is never blocked (owner, Dec 11). */
const CODE_JA:Record<string,string>={temporary:'「一時的」などの見立て','impact-size':'影響の大きさの評価',appearance:'「〜しそう」の見立て',likely:'「可能性が高い」などの見立て','buy-sell-timing':'買い時・売り時',caution:'「注意が必要」など',outlook:'見通し',advice:'売買のすすめ',importance:'ニュースの重要度の評価','trading-action':'「売ります」などの言い切り'};
const linkOf=():Link|null=>{if(typeof window==='undefined')return null;const h=new URLSearchParams(window.location.hash.slice(1));const t=h.get('t'),k=h.get('k');return t?{t}:k?{k}:null;};
const md=(d:string)=>`${Number(d.slice(5,7))}/${Number(d.slice(8,10))}`;
const chars=(t:string)=>[...t.replace(/\n/g,'')].length;
const ERR:Record<string,string>={INVALID_LINK:'このリンクは使えません。最新のメールのリンクを開いてください',LINK_USED:'このリンクは削除に使われたため、もう使えません。新しいメールかブックマークのリンクを使ってください',RATE_LIMITED:'少し待ってからもう一度お試しください',INVALID_INPUT:`${RIZEL_LINES}行・${RIZEL_MAX_CHARS}文字までで書いてください`};
export default function OwnerLineForm(){
 const [link,setLink]=useState<Link|null>(null),[view,setView]=useState<View|null>(null),[ja,setJa]=useState(''),[en,setEn]=useState(''),[enEdited,setEnEdited]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[enMissing,setEnMissing]=useState(false);
 const send=useCallback(async(body:Record<string,unknown>,to:Link)=>{
  const r=await fetch('/api/resolute/owner-line',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({link:to,...body})});
  const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(typeof v?.error==='string'?v.error:'UNAVAILABLE');return v as View;},[]);
 const show=useCallback((v:View)=>{setView(v);setJa(v.line?.ja??'');setEn(v.line?.en??'');setEnEdited(false);setEnMissing(!!v.line&&!v.line.en);},[]);
 const fail=(e:unknown)=>setMessage(ERR[(e as Error)?.message]??'つながりませんでした。少し待ってからもう一度お試しください');
 useEffect(()=>{const k=linkOf();setLink(k);if(!k){setMessage('メールのリンクから開いてください');return;}void send({action:'read'},k).then(show).catch(fail);},[send,show]);
 async function act(action:'save'|'delete'){
  if(!link||!view||busy)return;setBusy(true);setMessage(action==='save'?'保存中…':'削除中…');
  try{const v=await send({action,day:'k' in link?view.day:undefined,...(action==='save'?{ja,en,enEdited}:{})},link);show(v);
   setMessage(action==='delete'?'削除しました（会員の画面から消えました）':v.translated==='failed'?'保存しました。英訳を作れなかったので、英語は空のままです':'保存しました。会員の画面にすぐ出ています');
   if(action==='save'&&v.translated==='failed')setEnMissing(true);}
  catch(e){fail(e);}finally{setBusy(false);}
 }
 async function pick(day:string){if(!link||busy)return;setBusy(true);setMessage('');try{show(await send({action:'read',day},link));}catch(e){fail(e);}finally{setBusy(false);}}
 const issues=[...new Set([...rizelCopyIssues(ja),...rizelCopyIssues(en)])],tooLong=chars(ja)>RIZEL_MAX_CHARS,lines=ja.split('\n').filter(t=>t.trim()).length;
 return <main className={s.page}><div className={`${s.wrap} ${l.wrap}`}>
  <h1 className={l.h1}>リゼルの一言</h1>
  {view?<section className={s.card} data-owner-line-form="">
   <div className={l.day}>{view.days&&view.days.length>1?<label>日付 <select value={view.day} disabled={busy} onChange={e=>void pick(e.target.value)}>{view.days.map(d=><option key={d} value={d}>{md(d)}</option>)}</select></label>:<span>{md(view.day)}の衝撃度</span>}<span>{view.published?'公開中':'公開前'}</span></div>
   {view.titles.length?<ol className={l.titles}>{view.titles.map((t,i)=><li key={i}>{t}</li>)}</ol>:null}
   <label className={s.field}><span className={l.label}>日本語</span><textarea value={ja} rows={3} maxLength={RIZEL_MAX_CHARS+RIZEL_LINES-1} disabled={busy} placeholder="書かない日は空のままで大丈夫です" onChange={e=>setJa(e.target.value.split('\n').slice(0,RIZEL_LINES).join('\n'))}/><span className={l.count}>{chars(ja)}/{RIZEL_MAX_CHARS}</span></label>
   <label className={s.field}><span className={l.label}>英語（保存すると自動で訳します。直したらその英語を使います）</span><textarea value={en} rows={3} disabled={busy} placeholder="空欄なら保存時に自動翻訳" onChange={e=>{setEn(e.target.value);setEnEdited(true);}}/></label>
   {enMissing?<p className={l.warn} data-en-missing="">英語がありません。英語の画面には出ません。英語を書いて保存するか、もう一度保存して翻訳し直せます。</p>:null}
   {issues.length?<p className={l.warn} data-soft-warning="">注意（保存はできます）：{issues.map(c=>CODE_JA[c]??c).join('、')}の言い回しが含まれています。</p>:null}
   {tooLong||lines>RIZEL_LINES?<p className={l.warn}>{RIZEL_LINES}行・{RIZEL_MAX_CHARS}文字までです</p>:null}
   <div className={l.row}><button type="button" className={s.primary} disabled={busy||!ja.trim()||tooLong} onClick={()=>void act('save')}>保存</button>{view.line?<button type="button" className={s.secondary} disabled={busy} onClick={()=>void act('delete')}>削除</button>:null}</div>
   {message?<p role="status" className={l.note}>{message}</p>:null}
  </section>:<p role="status" className={l.note}>{message||'読み込み中…'}</p>}
 </div></main>;
}

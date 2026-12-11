"use client";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {SUMMARY_QUESTION} from '@/lib/resolute/risk';
import {storyTime} from '@/lib/resolute/story-time';
import {editedPicks,pickLine,typedLine,RIZEL_LINES,RIZEL_MAX_CHARS,type AddedStory,type OwnerPick,type ShockCandidate} from '@/lib/resolute/shock-picks';
import {dropDraft,failureText,fitsBody,IMAGE_BUDGET,keepDraft,ownerPost,readDraft,SHRINK_STEPS,type GetToken} from '@/lib/resolute/owner-save';
import {baseOverall,hiddenOf,lineChanged,type Choice,type LineSettings,type OverallLine} from '@/lib/resolute/owner-line-settings';
import s from '../../diagnosis.module.css';
import p from './pick.module.css';
/** The day's owner pick as the owner API returns it (risk-store.mjs ownerShockDay). */
export type ShockDay={day:string;state:string;candidates:ShockCandidate[];planned:{id:string;stars:number;rizel?:{ja:string;en:string}}[];added:AddedStory[];picks:OwnerPick[]|null;pickedAt:string|null;revision:number;publishedSource:string|null;publishedAt:string|null;open:boolean;answerUntil:string;publishAt:string;maxStories:number;maxAdded:number;line?:LineSettings};
/** What the owner typed, kept in localStorage until a save succeeds (owner, Dec 1). */
export type KeptPick={order:string[];choice:Record<string,Choice>;added:AddedStory[];overall?:OverallLine};
/** A stored note as the page's field text (its line breaks kept). */
const noteOf=(v:unknown)=>pickLine(v)?.ja??'';
const strip=(t:string)=>{const q=SUMMARY_QUESTION.ja,x=t.trim();return (x.endsWith(q)?x.slice(0,-q.length):x).trim();};
const newId=()=>'o'+Array.from(crypto.getRandomValues(new Uint8Array(10)),b=>b.toString(16).padStart(2,'0')).join('');
/** Shrinks a screenshot in the browser until its data URL fits IMAGE_BUDGET (owner-save.ts SHRINK_STEPS). Nothing is stored. */
async function shrink(file:File):Promise<string>{
 const url=URL.createObjectURL(file);
 try{const img=await new Promise<HTMLImageElement>((ok,ng)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=ng;i.src=url;});
  let out='';
  for(const [side,quality] of SHRINK_STEPS){
   const k=Math.min(1,side/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
   c.getContext('2d')!.drawImage(img,0,0,c.width,c.height);out=c.toDataURL('image/jpeg',quality);if(out.length<=IMAGE_BUDGET)break;
  }
  return out;}finally{URL.revokeObjectURL(url);}
}
/** The RIZEL line (owner, Dec 1: the owner types a short line, that's all): one field that grows with its text; empty = the AI writes one. */
function NoteField({value,onChange,disabled,label}:{value:string;onChange:(v:string)=>void;disabled:boolean;label:string}){
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{const t=ref.current;if(!t)return;t.style.height='auto';t.style.height=`${t.scrollHeight+2}px`;},[value]);
 return <textarea ref={ref} className={p.line} rows={1} aria-label={label} placeholder="RIZELの一言（空欄ならAI）" value={value} maxLength={RIZEL_MAX_CHARS+RIZEL_LINES-1} disabled={disabled}
  onChange={e=>onChange(e.target.value.split('\n').slice(0,RIZEL_LINES).join('\n'))}/>;
}
/** 「リゼルの一言を入れる」 (owner, Dec 11): unticked, the story's line is not shown to members; the text stays for ticking it again. */
function ShowLine({value,onChange,disabled,label}:{value:boolean;onChange:(v:boolean)=>void;disabled?:boolean;label:string}){
 return <label className={p.show}><input type="checkbox" checked={value} disabled={disabled} aria-label={label} onChange={e=>onChange(e.target.checked)}/><span>リゼルの一言を入れる</span></label>;
}
/** The edition line's field: grows with its text like the story's line (no shrinking text). */
function OverallField({id,value,onChange,placeholder,max=RIZEL_MAX_CHARS+RIZEL_LINES-1}:{id:string;value:string;onChange:(v:string)=>void;placeholder:string;max?:number}){
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{const t=ref.current;if(!t)return;t.style.height='auto';t.style.height=`${t.scrollHeight+2}px`;},[value]);
 return <textarea ref={ref} id={id} className={p.line} rows={1} placeholder={placeholder} value={value} maxLength={max} onChange={e=>onChange(e.target.value.split('\n').slice(0,RIZEL_LINES).join('\n'))}/>;
}
function Stars({value,onChange,label,suggested}:{value:number;onChange:(n:number)=>void;label:string;suggested?:number|null}){
 return <span role="radiogroup" aria-label={label} className={p.stars}>{[1,2,3,4,5].map(n=><button key={n} type="button" role="radio" aria-checked={value===n} data-suggested={suggested===n||undefined} className={p.star} onClick={()=>onChange(n)}>★{n}</button>)}</span>;
}
/** The order on the page (owner, Nov 28): the planned stories (or the owner's answer) first, in their order, then the rest by importance
 * (rank, market-wide first on the same rank). Stories without a summary are not shown (owner, Dec 1: they cannot be published). */
export function pageOrder(day:Pick<ShockDay,'candidates'|'planned'|'picks'>):{first:ShockCandidate[];rest:ShockCandidate[]}{
 const live=day.candidates.filter(c=>!c.withheld),ids=(day.picks??day.planned).map(p=>p.id);
 const first=ids.flatMap(id=>live.filter(c=>c.id===id));
 const rest=live.filter(c=>!ids.includes(c.id)).sort((a,b)=>a.rank-b.rank||(a.group==='market'?0:1)-(b.group==='market'?0:1));
 return {first,rest};
}
/** The server's state as the page's choices: the owner's answer, else the service's planned stories with their ★ and RIZEL line. */
export function baseChoices(day:ShockDay):KeptPick{
 const picks=day.picks??day.planned.map(x=>({id:x.id,stars:x.stars,rizel:x.rizel})),hidden=day.line?.hidden??[];
 return {order:picks.map(x=>x.id),choice:Object.fromEntries(picks.map(x=>[x.id,{stars:x.stars,rizel:noteOf(x.rizel),show:!hidden.includes(x.id)}])),added:day.added,overall:baseOverall(day)};
}
/** A kept draft, cleaned against today's stories (a story no longer listed is dropped from the order). */
export function restorable(day:ShockDay,kept:KeptPick):KeptPick{
 const added=Array.isArray(kept.added)?kept.added.slice(0,day.maxAdded):[],ids=new Set([...day.candidates.filter(c=>!c.withheld).map(c=>c.id),...added.map(a=>a.id)]);
 return {order:(kept.order??[]).filter(id=>ids.has(id)).slice(0,day.maxStories),choice:kept.choice??{},added,overall:kept.overall??baseOverall(day)};
}
/** The owner's daily pick: tick stories, set ★ (and, optionally, the RIZEL line), add a story from a screenshot or a URL, then 公開. */
export default function OwnerPickSection({day,onSaved,getToken=null}:{day:ShockDay|null;onSaved:()=>Promise<void>;getToken?:GetToken|null}){
 const [order,setOrder]=useState<string[]>([]),[choice,setChoice]=useState<Record<string,Choice>>({}),[added,setAdded]=useState<AddedStory[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [overall,setOverall]=useState<OverallLine>({ja:'',en:'',enEdited:false});
 const [url,setUrl]=useState(''),[drafting,setDrafting]=useState(false),[draftNote,setDraftNote]=useState(''),[ready,setReady]=useState('');
 const key=day?`${day.day}:${day.revision}`:'';
 useEffect(()=>{if(!day)return;const base=baseChoices(day);
  const kept=day.open?readDraft<KeptPick>(day.day,day.revision,{anyRevision:true}):null,value=kept?restorable(day,kept.value):base;
  if(!day.open)dropDraft(day.day);
  setOrder(value.order);setChoice(value.choice);setAdded(value.added);setOverall(value.overall??baseOverall(day));setReady(`${day.day}:${day.revision}`);
  if(kept&&JSON.stringify(value)!==JSON.stringify(base))setMessage('保存前の入力を戻しました');},[day]);
 // Every change is kept on the phone until it is saved (owner, Dec 1: 10+ minutes of typing must survive anything).
 useEffect(()=>{if(!day||!day.open||ready!==key)return;const value={order,choice,added,overall};
  if(JSON.stringify(value)===JSON.stringify(baseChoices(day)))dropDraft(day.day);else keepDraft<KeptPick>(day.day,day.revision,value);},[order,choice,added,overall,ready,key,day]);
 if(!day)return <p className={p.note}>候補の保存先がまだありません</p>;
 const max=day.maxStories,closed=!day.open;
 const starsOf=(id:string,suggested:number|null)=>choice[id]?.stars??suggested??0;
 function toggle(id:string,suggested:number|null){setOrder(o=>o.includes(id)?o.filter(x=>x!==id):o.length>=max?o:[...o,id]);setChoice(c=>c[id]?c:{...c,[id]:{stars:suggested??0,rizel:'',show:true}});}
 const set=(id:string,patch:Partial<Choice>)=>setChoice(c=>({...c,[id]:{stars:c[id]?.stars??0,rizel:c[id]?.rizel??'',show:c[id]?.show??true,...patch}}));
 /** Saves the line settings only (they apply to the published day at once). */
 async function saveLine():Promise<string|null>{
  if(!day)return null;
  const r=await ownerPost('/api/resolute/risk/owner',{action:'line',day:day.day,hidden:hiddenOf(order,choice),ja:overall.ja,en:overall.enEdited?overall.en:'',enEdited:overall.enEdited},{getToken});
  if(!r.ok)return failureText(r,day.answerUntil);
  const v=r.value as {translated?:string;line?:{en:string}|null};
  if(v?.line)setOverall(o=>({...o,en:v.line!.en,enEdited:false}));
  return v?.translated==='failed'?'英訳できませんでした。英語は空欄のままです（英語ページには出ません）':null;
 }
 async function submitLine(){
  if(!day||busy)return;setBusy(true);setMessage('保存中…');
  const failed=await saveLine();setBusy(false);
  if(failed&&!failed.startsWith('英訳')){setMessage(failed);return;}
  dropDraft(day.day);await onSaved().catch(()=>{});setMessage(failed??'一言を保存しました（すぐ反映）');
 }
 function add(item:AddedStory){setAdded(a=>[...a,item]);setOrder(o=>o.length<max?[...o,item.id]:o);setChoice(c=>({...c,[item.id]:{stars:item.stars,rizel:'',show:true}}));}
 /** A story from screenshots or a URL (owner, Dec 1): the AI fills the headline and summary; nothing to type. */
 async function draft(files:File[],link:string){
  if(drafting||closed||added.length>=day!.maxAdded)return;setDrafting(true);setDraftNote(files.length?'画像を読み取り中…':'URLを読み取り中…');
  try{
   const images=await Promise.all(files.slice(0,4).map(shrink));
   if(!fitsBody(images)){setDraftNote('画像が大きすぎます。1枚ずつ送ってください');return;}
   const r=await ownerPost('/api/resolute/risk/owner/draft',{images,text:'',url:link.trim()},{getToken});
   if(!r.ok){setDraftNote(failureText(r,day!.answerUntil));return;}
   const v=r.value as {draft:{ja:{title:string;summary:string};en:{title:string;summary:string};publisher:string|null};issues:string[];url:string|null};
   add({id:newId(),url:v.url,publisher:v.draft.publisher,ja:v.draft.ja,en:{title:v.draft.en.title||v.draft.ja.title,summary:v.draft.en.summary||v.draft.ja.summary},stars:3,addedAt:new Date().toISOString()});
   setUrl('');setDraftNote(v.issues.length?'追加しました。数字か言い回しを確かめてください':'追加しました');
  }catch{setDraftNote('画像を読み込めませんでした');}finally{setDrafting(false);}
 }
 const editAdded=(id:string,patch:(a:AddedStory)=>AddedStory)=>setAdded(list=>list.map(a=>a.id===id?patch(a):a));
 async function submit(){
  if(!day||busy||closed||!order.length)return;
  const complete=added.filter(a=>a.ja.title.trim()&&a.ja.summary.trim()).map(a=>({...a,en:{title:a.en.title.trim()||a.ja.title,summary:a.en.summary.trim()||a.ja.summary},stars:starsOf(a.id,a.stars)}));
  const ids=order.filter(id=>day.candidates.some(c=>c.id===id&&!c.withheld)||complete.some(a=>a.id===id));
  const missing=ids.map((id,i)=>({i,stars:choice[id]?.stars??0})).filter(x=>x.stars<1);
  if(!ids.length){setMessage('載せるニュースを選んでください');return;}
  if(missing.length){setMessage(`★を選んでください（${missing.map(x=>`${x.i+1}番目`).join('、')}）`);return;}
  setBusy(true);setMessage('保存中…');
  // A line left as stored keeps its English (the planned AI note or the earlier answer); a new line gets its English at publishing.
  const storedLine=(id:string)=>pickLine((day.picks??[]).find(x=>x.id===id)?.rizel??day.planned.find(x=>x.id===id)?.rizel);
  const picks=ids.map(id=>{const c=choice[id],line=typedLine(c?.rizel??'',storedLine(id));return {id,stars:c?.stars??3,...(line?{rizel:line}:{})};});
  const r=await ownerPost('/api/resolute/risk/owner',{action:'picks',day:day.day,baseRevision:day.revision,picks,added:complete},{getToken});
  if(r.ok){
   // The line settings go with the same 公開 (owner, Dec 11), after the picks.
   const lineNote=lineChanged(day,order,choice,overall)?await saveLine():null;
   const done=lineNote??`保存しました（${day.publishAt}に公開）`;
   if(!lineNote||lineNote.startsWith('英訳'))dropDraft(day.day);setMessage(done);setBusy(false);await onSaved().catch(()=>{});setMessage(done);return;}
  setMessage(failureText(r,day.answerUntil));setBusy(false);
 }
 const card=(id:string,o:{title:string;summary:string;suggested:number|null;time?:string|null;extra?:ReactNode})=>{
  const at=order.indexOf(id),on=at>=0,can=!(closed||!on&&order.length>=max),stars=starsOf(id,o.suggested);
  return <li key={id} className={p.card} data-on={on} data-story={id}>
   <div className={p.head}>
    <button type="button" role="checkbox" aria-checked={on} aria-label={`${o.title}を${on?'外す':'選ぶ'}`} className={p.check} disabled={!can} onClick={()=>toggle(id,o.suggested)}>{on?at+1:''}</button>
    <div className={p.headText} onClick={()=>{if(can)toggle(id,o.suggested);}}>
     <h3 className={p.title}>{o.title}</h3>
     {o.summary?<p className={p.summary}>{o.time?<span className={p.time} data-story-time>{o.time} </span>:null}{o.summary}</p>:null}
    </div>
    {o.suggested?<span className={p.hint} aria-label={`おすすめ★${o.suggested}`}>★{o.suggested}</span>:null}
   </div>
   {on?<div className={p.choice}><Stars value={stars} suggested={o.suggested} onChange={v=>set(id,{stars:v})} label={`${o.title}の★`}/>
    <ShowLine value={choice[id]?.show!==false} onChange={show=>set(id,{show})} label={`${o.title}にリゼルの一言を入れる`}/>
    <div className={p.lineWrap} data-off={choice[id]?.show===false||!!overall.ja.trim()||day.line?.storyLines===false||undefined}><NoteField value={choice[id]?.rizel??''} onChange={rizel=>set(id,{rizel})} disabled={closed} label={`${o.title}のRIZELの一言`}/></div></div>:null}
   {o.extra}
  </li>;};
 const {first,rest}=pageOrder(day),listed=[...first,...rest],ruled=listed.some(c=>c.suggested.by==='rule');
 const status=closed?(day.publishedAt?`公開済み（${day.publishedSource==='owner'?'オーナーの選択':'自動'}）`:`受付終了（${day.answerUntil}）`):`${day.answerUntil}まで受付・${day.publishAt}公開`;
 return <section className={p.section} data-owner-pick="">
  <p className={p.status}>{day.day.slice(5).replace('-','/')} {status}{ruled?' ・AI判定なし（★は自分で）':''}</p>
  {day.state==='ready'?<>{/* Owner, Dec 11: the other candidates fold into a pull-down; opened, they list as before. */}
   <ol className={p.list}>{first.map(c=>card(c.id,{title:c.ja.title,summary:strip(c.ja.content),suggested:c.suggested.stars,time:storyTime(c.publishedAt,'ja')}))}</ol>
   {rest.length?<details className={p.more} data-owner-more=""><summary>その他のニュース（{rest.length}）</summary>
    <ol className={p.list}>{rest.map(c=>card(c.id,{title:c.ja.title,summary:strip(c.ja.content),suggested:c.suggested.stars,time:storyTime(c.publishedAt,'ja')}))}</ol></details>:null}</>
   :<p className={p.note}>{day.state==='processing'?'候補を作成中':'今日の候補はまだありません'}</p>}
  {added.length?<ol className={p.list}>{added.map(a=>card(a.id,{title:a.ja.title||'（見出しなし）',summary:a.ja.summary,suggested:null,extra:<div className={p.addedTools}>
   <details><summary>直す</summary><div className={s.field}>
    <label>見出し<input value={a.ja.title} maxLength={100} onChange={e=>editAdded(a.id,x=>({...x,ja:{...x.ja,title:e.target.value}}))} disabled={closed}/></label>
    <label>要約<textarea value={a.ja.summary} maxLength={400} rows={3} onChange={e=>editAdded(a.id,x=>({...x,ja:{...x.ja,summary:e.target.value}}))} disabled={closed}/></label></div></details>
   <button className={p.small} type="button" disabled={closed} onClick={()=>{setAdded(l=>l.filter(x=>x.id!==a.id));setOrder(o=>o.filter(x=>x!==a.id));}}>削除</button></div>}))}</ol>:null}
  {/* Owner, Dec 11: the publish button sits right under the last story, not floating over the list. */}
  <div className={p.bar} data-owner-bar="">
   {message?<p role="status" className={p.barNote}>{message}</p>:null}
   <button className={`${s.primary} ${p.publish}`} type="button" disabled={busy||closed||!order.length} onClick={()=>void submit()}>{closed?status:`公開する（${order.length}件・${day.answerUntil}まで）`}</button>
  </div>
  <div className={p.overall} data-owner-overall="">
   {/* Owner, Dec 11: the owner alone sees this, so a label, the field and 公開 only. */}
   <label className={p.overallLabel} htmlFor="owner-overall-ja">全体の一言（任意）</label>
   <OverallField id="owner-overall-ja" value={overall.ja} onChange={ja=>setOverall(o=>({...o,ja}))} placeholder=""/>
   {overall.ja.trim()?<><label className={p.overallLabel} htmlFor="owner-overall-en">英語</label>
    <OverallField id="owner-overall-en" value={overall.en} onChange={en=>setOverall(o=>({...o,en,enEdited:true}))} placeholder="" max={300}/></>:null}
   <button className={p.small} type="button" disabled={busy||!lineChanged(day,order,choice,overall)} onClick={()=>void submitLine()}>公開</button>
  </div>
  {closed?null:<div className={p.add} data-owner-add="">
   <label className={p.shot} aria-disabled={drafting||added.length>=day.maxAdded}>スクショで追加<input type="file" accept="image/*" multiple hidden disabled={drafting||added.length>=day.maxAdded} onChange={e=>{const f=[...(e.target.files??[])];e.target.value='';if(f.length)void draft(f,url);}}/></label>
   <input className={p.url} type="url" inputMode="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="記事のURL" aria-label="記事のURL"/>
   <button className={p.small} type="button" disabled={drafting||!/^https:\/\/\S+\.\S+/.test(url.trim())||added.length>=day.maxAdded} onClick={()=>void draft([],url)}>追加</button>
   {draftNote?<p role="status" className={p.note}>{draftNote}</p>:null}</div>}
 </section>;
}
/** One story from the morning mail's 「このニュースを直す」 (owner, Nov 27): only that story's ★ and RIZEL line, prefilled; 保存 saves the
 * whole pick set with only this story changed, so the other planned stories stay as they are. */
export function OwnerEditOne({day,id,onSaved,getToken=null}:{day:ShockDay|null;id:string;onSaved:()=>Promise<void>;getToken?:GetToken|null}){
 const base=day?(day.picks??day.planned):[],current=base.find(x=>x.id===id),part=`one-${id}`;
 const savedShow=!(day?.line?.hidden??[]).includes(id);
 const [show,setShow]=useState(savedShow);
 const [stars,setStars]=useState(current?.stars??3),[line,setLine]=useState(()=>noteOf(current?.rizel)),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 // eslint-disable-next-line react-hooks/set-state-in-effect -- the story's saved values (or the kept draft) arrive with the day
 useEffect(()=>{if(!current||!day)return;const kept=readDraft<{stars:number;line:string}>(day.day,day.revision,{part,anyRevision:true});setStars(kept?.value.stars??current.stars);setLine(kept?.value.line??noteOf(current.rizel));},[current,day,part]);
 useEffect(()=>{if(day?.open&&current&&(stars!==current.stars||line!==noteOf(current.rizel)))keepDraft(day.day,day.revision,{stars,line},{part});},[stars,line,current,day,part]);
 const story=day?.candidates.find(c=>c.id===id)??null,added=day?.added.find(a=>a.id===id)??null,title=story?.ja.title??added?.ja.title??'';
 if(!day||!current||!title)return null;
 async function save(){
  if(!day||busy)return;const picks=editedPicks(day,id,stars,line);if(!picks)return;setBusy(true);setMessage('保存中…');
  const r=await ownerPost('/api/resolute/risk/owner',{action:'picks',day:day.day,baseRevision:day.revision,picks,added:day.added},{getToken});
  // Only this story's tick changes; the edition line and the other stories' ticks stay as saved (ja omitted).
  if(r.ok&&show!==savedShow){const hidden=(day.line?.hidden??[]).filter(x=>x!==id);const l=await ownerPost('/api/resolute/risk/owner',{action:'line',day:day.day,hidden:show?hidden:[...hidden,id]},{getToken});
   if(!l.ok){setMessage(failureText(l,day.answerUntil));setBusy(false);return;}}
  if(r.ok){dropDraft(day.day,{part});setBusy(false);await onSaved().catch(()=>{});setMessage(`保存しました（${day.publishAt}に公開）`);return;}
  setMessage(failureText(r,day.answerUntil));setBusy(false);
 }
 return <section className={s.card} data-owner-edit-one="">
  <h2>{title}</h2>
  {story?<p>{strip(story.ja.content)}</p>:null}
  <Stars value={stars} onChange={setStars} label={`${title}の★`}/>
  <ShowLine value={show} onChange={setShow} disabled={!day.open} label={`${title}にリゼルの一言を入れる`}/>
  {day.line?.line?<p className={p.note}>全体の一言があるため、各ニュースの一言は表示されません</p>:null}
  <NoteField value={line} onChange={setLine} disabled={!day.open} label={`${title}のRIZELの一言`}/>
  <button className={s.primary} type="button" disabled={busy||!day.open} onClick={()=>void save()}>保存</button>
  {message?<p role="status">{message}</p>:null}
  <a href="/resolute/news/owner">すべての候補</a>
 </section>;
}

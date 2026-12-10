"use client";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {SUMMARY_QUESTION} from '@/lib/resolute/risk';
import {storyTime} from '@/lib/resolute/story-time';
import {editedPicks,pickLine,typedLine,RIZEL_LINES,RIZEL_MAX_CHARS,EDIT_TITLE_MAX,EDIT_SUMMARY_MAX,type AddedStory,type CopyEdit,type OwnerPick,type ShockCandidate} from '@/lib/resolute/shock-picks';
import {dropDraft,failureText,fitsBody,IMAGE_BUDGET,keepDraft,ownerPost,readDraft,SHRINK_STEPS,type GetToken} from '@/lib/resolute/owner-save';
import s from '../../diagnosis.module.css';
import p from './pick.module.css';
/** The day's owner pick as the owner API returns it (risk-store.mjs ownerShockDay). */
export type ShockDay={day:string;state:string;candidates:ShockCandidate[];planned:{id:string;stars:number;rizel?:{ja:string;en:string};ja?:CopyEdit}[];added:AddedStory[];picks:OwnerPick[]|null;pickedAt:string|null;revision:number;publishedSource:string|null;publishedAt:string|null;open:boolean;answerUntil:string;publishAt:string;maxStories:number;maxAdded:number};
/** title / summary: the owner's own headline and summary for a generated story (owner, Dec 10); undefined = as generated. */
type Choice={stars:number;rizel:string;title?:string;summary?:string};
/** What the owner typed, kept in localStorage until a save succeeds (owner, Dec 1). */
export type KeptPick={order:string[];choice:Record<string,Choice>;added:AddedStory[]};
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
 const picks=day.picks??day.planned.map(x=>({id:x.id,stars:x.stars,rizel:x.rizel}));
 return {order:picks.map(x=>x.id),choice:Object.fromEntries(picks.map(x=>{const ja=(x as {ja?:CopyEdit}).ja;return [x.id,{stars:x.stars,rizel:noteOf(x.rizel),...(ja?.title?{title:ja.title}:{}),...(ja?.summary?{summary:ja.summary}:{})}];})),added:day.added};
}
/** A kept draft, cleaned against today's stories (a story no longer listed is dropped from the order). */
export function restorable(day:ShockDay,kept:KeptPick):KeptPick{
 const added=Array.isArray(kept.added)?kept.added.slice(0,day.maxAdded):[],ids=new Set([...day.candidates.filter(c=>!c.withheld).map(c=>c.id),...added.map(a=>a.id)]);
 return {order:(kept.order??[]).filter(id=>ids.has(id)).slice(0,day.maxStories),choice:kept.choice??{},added};
}
/** The owner's daily pick: tick stories, set ★ (and, optionally, the RIZEL line), add a story from a screenshot or a URL, then 公開. */
export default function OwnerPickSection({day,onSaved,getToken=null}:{day:ShockDay|null;onSaved:()=>Promise<void>;getToken?:GetToken|null}){
 const [order,setOrder]=useState<string[]>([]),[choice,setChoice]=useState<Record<string,Choice>>({}),[added,setAdded]=useState<AddedStory[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [url,setUrl]=useState(''),[drafting,setDrafting]=useState(false),[draftNote,setDraftNote]=useState(''),[ready,setReady]=useState('');
 const key=day?`${day.day}:${day.revision}`:'';
 useEffect(()=>{if(!day)return;const base=baseChoices(day);
  const kept=day.open?readDraft<KeptPick>(day.day,day.revision,{anyRevision:true}):null,value=kept?restorable(day,kept.value):base;
  if(!day.open)dropDraft(day.day);
  setOrder(value.order);setChoice(value.choice);setAdded(value.added);setReady(`${day.day}:${day.revision}`);
  if(kept&&JSON.stringify(value)!==JSON.stringify(base))setMessage('保存前の入力を戻しました');},[day]);
 // Every change is kept on the phone until it is saved (owner, Dec 1: 10+ minutes of typing must survive anything).
 useEffect(()=>{if(!day||!day.open||ready!==key)return;const value={order,choice,added};
  if(JSON.stringify(value)===JSON.stringify(baseChoices(day)))dropDraft(day.day);else keepDraft<KeptPick>(day.day,day.revision,value);},[order,choice,added,ready,key,day]);
 if(!day)return <p className={p.note}>候補の保存先がまだありません</p>;
 const max=day.maxStories,closed=!day.open;
 const starsOf=(id:string,suggested:number|null)=>choice[id]?.stars??suggested??0;
 function toggle(id:string,suggested:number|null){setOrder(o=>o.includes(id)?o.filter(x=>x!==id):o.length>=max?o:[...o,id]);setChoice(c=>c[id]?c:{...c,[id]:{stars:suggested??0,rizel:''}});}
 const set=(id:string,patch:Partial<Choice>)=>setChoice(c=>({...c,[id]:{...c[id],stars:c[id]?.stars??0,rizel:c[id]?.rizel??'',...patch}}));
 function add(item:AddedStory){setAdded(a=>[...a,item]);setOrder(o=>o.length<max?[...o,item.id]:o);setChoice(c=>({...c,[item.id]:{stars:item.stars,rizel:''}}));}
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
 /** The owner's headline / summary for a generated story, only what differs from the generated copy (owner, Dec 10). */
 const copyEditOf=(id:string,c:Choice|undefined):CopyEdit|null=>{
  const story=day?.candidates.find(x=>x.id===id);if(!story||!c)return null;
  const title=c.title?.trim(),summary=c.summary?.trim();
  const out:CopyEdit={...(title&&title!==story.ja.title?{title}:{}),...(summary&&summary!==strip(story.ja.content)?{summary}:{})};
  return out.title||out.summary?out:null;
 };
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
  const picks=ids.map(id=>{const c=choice[id],line=typedLine(c?.rizel??'',storedLine(id)),ja=copyEditOf(id,c);return {id,stars:c?.stars??3,...(line?{rizel:line}:{}),...(ja?{ja}:{})};});
  const r=await ownerPost('/api/resolute/risk/owner',{action:'picks',day:day.day,baseRevision:day.revision,picks,added:complete},{getToken});
  if(r.ok){dropDraft(day.day);setMessage(`保存しました（${day.publishAt}に公開）`);setBusy(false);await onSaved().catch(()=>{});setMessage(`保存しました（${day.publishAt}に公開）`);return;}
  setMessage(failureText(r,day.answerUntil));setBusy(false);
 }
 const card=(id:string,o:{title:string;summary:string;suggested:number|null;time?:string|null;extra?:ReactNode;generated?:boolean})=>{
  const at=order.indexOf(id),on=at>=0,can=!(closed||!on&&order.length>=max),stars=starsOf(id,o.suggested);
  return <li key={id} className={p.card} data-on={on} data-story={id}>
   <div className={p.head}>
    <button type="button" role="checkbox" aria-checked={on} aria-label={`${o.title}を${on?'外す':'選ぶ'}`} className={p.check} disabled={!can} onClick={()=>toggle(id,o.suggested)}>{on?at+1:''}</button>
    <div className={p.headText} onClick={()=>{if(can)toggle(id,o.suggested);}}>
     <h3 className={p.title}>{choice[id]?.title?.trim()||o.title}</h3>
     {o.summary?<p className={p.summary}>{o.time?<span className={p.time} data-story-time>{o.time} </span>:null}{choice[id]?.summary?.trim()||o.summary}</p>:null}
    </div>
    {o.suggested?<span className={p.hint} aria-label={`おすすめ★${o.suggested}`}>★{o.suggested}</span>:null}
   </div>
   {on?<div className={p.choice}><Stars value={stars} suggested={o.suggested} onChange={v=>set(id,{stars:v})} label={`${o.title}の★`}/>
    <NoteField value={choice[id]?.rizel??''} onChange={rizel=>set(id,{rizel})} disabled={closed} label={`${o.title}のRIZELの一言`}/>
    {o.generated?<details className={p.addedTools} data-owner-fix=""><summary>直す</summary><div className={s.field}>
     <label>見出し<input value={choice[id]?.title??o.title} maxLength={EDIT_TITLE_MAX} onChange={e=>set(id,{title:e.target.value})} disabled={closed}/></label>
     <label>要約<textarea value={choice[id]?.summary??o.summary} maxLength={EDIT_SUMMARY_MAX} rows={3} onChange={e=>set(id,{summary:e.target.value})} disabled={closed}/></label></div></details>:null}</div>:null}
   {o.extra}
  </li>;};
 const {first,rest}=pageOrder(day),listed=[...first,...rest],ruled=listed.some(c=>c.suggested.by==='rule');
 const status=closed?(day.publishedAt?`公開済み（${day.publishedSource==='owner'?'オーナーの選択':'自動'}）`:`受付終了（${day.answerUntil}）`):`${day.answerUntil}まで受付・${day.publishAt}公開`;
 return <section className={p.section} data-owner-pick="">
  <p className={p.status}>{day.day.slice(5).replace('-','/')} {status}{ruled?' ・AI判定なし（★は自分で）':''}</p>
  {day.state==='ready'?<ol className={p.list}>{listed.map(c=>card(c.id,{title:c.ja.title,summary:strip(c.ja.content),suggested:c.suggested.stars,time:storyTime(c.publishedAt,'ja'),generated:true}))}</ol>
   :<p className={p.note}>{day.state==='processing'?'候補を作成中':'今日の候補はまだありません'}</p>}
  {added.length?<ol className={p.list}>{added.map(a=>card(a.id,{title:a.ja.title||'（見出しなし）',summary:a.ja.summary,suggested:null,extra:<div className={p.addedTools}>
   <details><summary>直す</summary><div className={s.field}>
    <label>見出し<input value={a.ja.title} maxLength={100} onChange={e=>editAdded(a.id,x=>({...x,ja:{...x.ja,title:e.target.value}}))} disabled={closed}/></label>
    <label>要約<textarea value={a.ja.summary} maxLength={400} rows={3} onChange={e=>editAdded(a.id,x=>({...x,ja:{...x.ja,summary:e.target.value}}))} disabled={closed}/></label></div></details>
   <button className={p.small} type="button" disabled={closed} onClick={()=>{setAdded(l=>l.filter(x=>x.id!==a.id));setOrder(o=>o.filter(x=>x!==a.id));}}>削除</button></div>}))}</ol>:null}
  {closed?null:<div className={p.add} data-owner-add="">
   <label className={p.shot} aria-disabled={drafting||added.length>=day.maxAdded}>スクショで追加<input type="file" accept="image/*" multiple hidden disabled={drafting||added.length>=day.maxAdded} onChange={e=>{const f=[...(e.target.files??[])];e.target.value='';if(f.length)void draft(f,url);}}/></label>
   <input className={p.url} type="url" inputMode="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="記事のURL" aria-label="記事のURL"/>
   <button className={p.small} type="button" disabled={drafting||!/^https:\/\/\S+\.\S+/.test(url.trim())||added.length>=day.maxAdded} onClick={()=>void draft([],url)}>追加</button>
   {draftNote?<p role="status" className={p.note}>{draftNote}</p>:null}</div>}
  <div className={p.bar} data-owner-bar="">
   {message?<p role="status" className={p.barNote}>{message}</p>:null}
   <button className={`${s.primary} ${p.publish}`} type="button" disabled={busy||closed||!order.length} onClick={()=>void submit()}>{closed?status:`公開する（${order.length}件・${day.answerUntil}まで）`}</button>
  </div>
 </section>;
}
/** One story from the morning mail's 「このニュースを直す」 (owner, Nov 27): only that story's ★ and RIZEL line, prefilled; 保存 saves the
 * whole pick set with only this story changed, so the other planned stories stay as they are. */
export function OwnerEditOne({day,id,onSaved,getToken=null}:{day:ShockDay|null;id:string;onSaved:()=>Promise<void>;getToken?:GetToken|null}){
 const base=day?(day.picks??day.planned):[],current=base.find(x=>x.id===id),part=`one-${id}`;
 const [stars,setStars]=useState(current?.stars??3),[line,setLine]=useState(()=>noteOf(current?.rizel)),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const storyOf=day?.candidates.find(c=>c.id===id)??null,savedCopy=(current as {ja?:CopyEdit}|undefined)?.ja;
 const [title,setTitle]=useState(()=>savedCopy?.title??storyOf?.ja.title??''),[summary,setSummary]=useState(()=>savedCopy?.summary??(storyOf?strip(storyOf.ja.content):''));
 // eslint-disable-next-line react-hooks/set-state-in-effect -- the story's saved values (or the kept draft) arrive with the day
 useEffect(()=>{if(!current||!day)return;const kept=readDraft<{stars:number;line:string}>(day.day,day.revision,{part,anyRevision:true});setStars(kept?.value.stars??current.stars);setLine(kept?.value.line??noteOf(current.rizel));},[current,day,part]);
 useEffect(()=>{if(day?.open&&current&&(stars!==current.stars||line!==noteOf(current.rizel)))keepDraft(day.day,day.revision,{stars,line},{part});},[stars,line,current,day,part]);
 const story=storyOf,added=day?.added.find(a=>a.id===id)??null,heading=story?.ja.title??added?.ja.title??'';
 if(!day||!current||!heading)return null;
 async function save(){
  if(!day||busy)return;
  // The owner's own headline and summary (owner, Dec 10): only what differs from the generated copy.
  const copy:CopyEdit|null=story?{...(title.trim()&&title.trim()!==story.ja.title?{title:title.trim()}:{}),...(summary.trim()&&summary.trim()!==strip(story.ja.content)?{summary:summary.trim()}:{})}:null;
  const picks=editedPicks(day,id,stars,line,story?(copy&&(copy.title||copy.summary)?copy:null):undefined);if(!picks)return;setBusy(true);setMessage('保存中…');
  const r=await ownerPost('/api/resolute/risk/owner',{action:'picks',day:day.day,baseRevision:day.revision,picks,added:day.added},{getToken});
  if(r.ok){dropDraft(day.day,{part});setBusy(false);await onSaved().catch(()=>{});setMessage(`保存しました（${day.publishAt}に公開）`);return;}
  setMessage(failureText(r,day.answerUntil));setBusy(false);
 }
 return <section className={s.card} data-owner-edit-one="">
  <h2>{story?title||story.ja.title:heading}</h2>
  {story?<p>{summary||strip(story.ja.content)}</p>:null}
  {story?<details data-owner-fix=""><summary>直す</summary><div className={s.field}>
   <label>見出し<input value={title} maxLength={EDIT_TITLE_MAX} onChange={e=>setTitle(e.target.value)} disabled={!day.open}/></label>
   <label>要約<textarea value={summary} maxLength={EDIT_SUMMARY_MAX} rows={3} onChange={e=>setSummary(e.target.value)} disabled={!day.open}/></label></div></details>:null}
  <Stars value={stars} onChange={setStars} label={`${heading}の★`}/>
  <NoteField value={line} onChange={setLine} disabled={!day.open} label={`${heading}のRIZELの一言`}/>
  <button className={s.primary} type="button" disabled={busy||!day.open} onClick={()=>void save()}>保存</button>
  {message?<p role="status">{message}</p>:null}
  <a href="/resolute/news/owner">すべての候補</a>
 </section>;
}

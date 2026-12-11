"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {failureText,ownerPost,type GetToken} from '@/lib/resolute/owner-save';
import s from '../../diagnosis.module.css';
import p from './pick.module.css';
import OwnerPickSection,{OwnerEditOne,type ShockDay} from './pick';
import {editableStory} from '@/lib/resolute/shock-picks';
type Snapshot={control:{enabled:boolean;revision:number};shock?:ShockDay|null;storyLines?:boolean};
/** The Shock Gauge owner page (owner, Dec 1: only the owner sees it; minimum text, no long scrolling). The day's candidates, the
 * stories the owner adds, one sticky 公開 button, and the publishing switch as one line. */
export default function OwnerScreen({edit=null,getToken=null}:{edit?:string|null;getToken?:GetToken|null}){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 // Clerk's getToken through a ref: a new function identity never reloads the page's data.
 const token=useRef(getToken);
 useEffect(()=>{token.current=getToken;},[getToken]);
 const load=useCallback(async()=>{
  const get=()=>fetch('/api/resolute/risk/owner',{cache:'no-store',credentials:'same-origin',redirect:'manual'});
  const refresh=async()=>{try{await token.current?.({skipCache:true});}catch{/* the request reports it */}};
  await refresh();
  let r=await get();
  if(r.status===401||r.type==='opaqueredirect'){await refresh();r=await get();}
  if(!r.ok)throw Object.assign(Error('LOAD'),{status:r.type==='opaqueredirect'?401:r.status});
  setSnapshot(await r.json());
 },[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- load() sets state only after its requests resolve
 useEffect(()=>{let active=true;load().catch((e:{status?:number})=>{if(active)setMessage(e?.status===401?'ログインが切れています。再ログインしてください':'管理APIに接続できません');});return()=>{active=false;};},[load]);
 async function toggle(){
  if(busy||!snapshot)return;setBusy(true);setMessage('');
  const r=await ownerPost('/api/resolute/risk/owner',{action:'toggle',enabled:!snapshot.control.enabled,baseRevision:snapshot.control.revision},{getToken});
  if(r.ok){await load().catch(()=>{});setMessage('切り替えました');}else setMessage(failureText(r));
  setBusy(false);
 }
 /** 「リゼルの一言 オン／オフ」 (owner, Dec 11): kept for every edition until changed. */
 async function switchLines(){
  if(busy||!snapshot)return;setBusy(true);setMessage('');const on=snapshot.storyLines===false;
  const r=await ownerPost('/api/resolute/risk/owner',{action:'rizel-switch',on},{getToken});
  if(r.ok){await load().catch(()=>{});setMessage(on?'リゼルの一言をオンにしました':'リゼルの一言をオフにしました（全体の一言は出ます）');}else setMessage(failureText(r));
  setBusy(false);
 }
 // One story from the morning mail: only its ★ and RIZEL line (owner, Nov 27). A story no longer in the plan opens the full page.
 if(edit&&!snapshot&&!message)return <main className={s.page}><div className={s.wrap}><p role="status">読み込み中…</p></div></main>;
 if(edit&&snapshot&&editableStory(snapshot.shock,edit))return <main className={s.page}><div className={s.wrap}><OwnerEditOne day={snapshot.shock??null} id={edit} onSaved={load} getToken={getToken}/></div></main>;
 return <main className={`${s.page} ${p.page}`}><div className={`${s.wrap} ${p.wrap}`}>
  <header className={p.top}><h1 className={p.h1}>衝撃度 管理</h1>
   {snapshot?<span className={p.switch} data-owner-switch=""><span>配信{snapshot.control.enabled?'オン':'停止中'}</span><button type="button" className={p.small} disabled={busy} onClick={()=>void toggle()}>{snapshot.control.enabled?'止める':'再開'}</button></span>:null}
   <a className={p.link} href="/resolute/news">チェッカー</a></header>
  {snapshot?<div className={p.lineSwitch} data-owner-line-switch={snapshot.storyLines===false?'off':'on'}>
   <span>リゼルの一言 <b>{snapshot.storyLines===false?'オフ':'オン'}</b></span>
   <button type="button" role="switch" aria-checked={snapshot.storyLines!==false} aria-label="リゼルの一言 オン／オフ" className={p.small} disabled={busy} onClick={()=>void switchLines()}>{snapshot.storyLines===false?'オンにする':'オフにする'}</button>
   {snapshot.storyLines===false?<small>各ニュースの一言は出ません。全体の一言は出ます</small>:null}</div>:null}
  {message?<p role="status" className={p.note}>{message}</p>:null}
  {snapshot?<OwnerPickSection day={snapshot.shock??null} onSaved={load} getToken={getToken}/>:<button className={s.secondary} onClick={()=>void load().then(()=>setMessage('')).catch(()=>setMessage('接続を確認できません'))}>再読み込み</button>}
 </div></main>;
}

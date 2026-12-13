"use client";
import {ReviewLink as Link} from '../review-context';
import Phrases from '../../research/phrases';
import type {TodayView} from '@/lib/resolute/today-tasks';
import s from './reference.module.css';

/** 衝撃度チェッカーの「今日やること」 (owner, Dec 13): the same day's result as the home card (lib/resolute/today-tasks.ts
 * todayViewWithAi, from the same member data and AI plan): its headline, its one line and its task rows, in this card's own green
 * box. It used to say 「なし」 (or 「ルールを読み返す」) with one fixed sentence every day. Ticking stays on the home card. */
export default function NewsTodayBlock({view,locale}:{view:TodayView;locale:'ja'|'en'}){
 const en=locale==='en';
 return <div className={s.today} data-kind={view.kind} data-source={view.source}>
  <div className={s.k}>{en?'What to do today':'今日やること'}</div>
  <div className={`${s.v} ${s.todayHead}`}><Phrases text={view.headline[locale]}/></div>
  {view.line?<p className={s.m}><Phrases text={view.line[locale]}/></p>:null}
  {view.tasks.length?<ul className={s.todayTasks}>{view.tasks.map(t=>{
   const words=<><span>{t.text[locale]}</span>{t.value?<b>{t.value[locale]}</b>:t.href?<i aria-hidden="true">›</i>:null}</>;
   return <li key={t.id}>{t.href?<Link href={t.href}>{words}</Link>:<div>{words}</div>}
    {t.list?<ul className={s.todayList} aria-label={en?'Stocks at a line':'ラインに届いた銘柄'}>{t.list.map(i=><li key={i.symbol}><b>{i.symbol}</b><span>−{i.linePct}%</span><span>{i.amount?.[locale]??''}</span></li>)}</ul>:null}</li>;})}</ul>:null}
 </div>;
}

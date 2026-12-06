"use client";
import {useState} from 'react';
import {gaugeReading,gaugeStatus,temperatureLabels,type ThermometerSnapshot} from '@/lib/resolute/thermometer-view';
import {chartTicks,fromFirstPct,lineAgreesWithMove,monthMarks,tickLabel} from '@/lib/resolute/chart-axis';
import {ReviewLink as Link} from '../review-context';
import s from './reference.module.css';

type Index='nas100'|'sox';
const NAME={nas100:{ja:'TP大型株100',en:'TP Large Cap 100'},sox:{ja:'TP半導体40',en:'TP Semiconductor 40'}} as const;
const signed=(n:number)=>`${n>0?'+':n<0?'−':''}${Math.abs(n).toFixed(1)}%`;
const W=300,H=120,PAD=4;
const yOf=(v:number,top:number,bottom:number)=>Math.round((PAD+(top-v)/((top-bottom)||1)*(H-PAD*2))*10)/10;

/** The chart (owner pack resolute-home-1206 §1): the line's points (x, y in the 300×120 box; oldest left, the last session right) as
 * % from the first day's close, and the gridlines (top first) that frame it. */
export function chartPoints(line:readonly {close:number}[]){
 if(line.length<2)return {points:[],ticks:[]};
 const values=fromFirstPct(line.map(b=>b.close));
 if(values.length<2||values.some(v=>!Number.isFinite(v)))return {points:[],ticks:[]};
 const ticks=chartTicks(values),top=ticks[0],bottom=ticks.at(-1)!;
 return {points:values.map((v,i)=>({x:Math.round(i/(values.length-1)*W*10)/10,y:yOf(v,top,bottom)})),ticks:ticks.map(v=>({v,y:yOf(v,top,bottom)}))};
}

/** A line whose last day disagrees with 「前日比」 is still drawn (both are the stored closes; hiding would make the chart vanish
 * for everyone with no sign of why) but is reported once per index and day in each server process and browser tab; the server
 * render logs it too, so it reaches the service logs. */
const reported=new Set<string>();
function reportMismatch(index:Index,line:readonly {date:string;close:number}[],move:{date:string;previousDate:string;changePercent:number}|null){
 const key=`${index}:${line.at(-1)?.date}`;if(reported.has(key))return;reported.add(key);
 console.error(JSON.stringify({event:'RESOLUTE_CHART_MOVE_MISMATCH',index,line:line.slice(-2),move}));
}

/** Home chart card (owner, Nov 25: 01 ホーム; pack resolute-home-1206 §1): TP大型株100 / TP半導体40 tabs, one line with the gauge
 * stage, 「前日比」 and the day's move (up green, down red) and the close date, then the last three months as a line that draws left to
 * right once, the last close glowing, with % from the first day on the right and the months underneath. Every number is the stored
 * gauge snapshot; nothing is drawn without it. */
export default function MarketChartCard({locale,snapshot,sample=false}:{locale:'ja'|'en';snapshot?:ThermometerSnapshot;sample?:boolean}){
 const en=locale==='en',[index,setIndex]=useState<Index>('nas100');
 const reading=sample?null:gaugeReading(snapshot,index);
 const label=sample?temperatureLabels[locale][4]:reading?temperatureLabels[locale][reading.band]:gaugeStatus(snapshot,index,en);
 const dayMove=reading?snapshot?.moves?.[index]??null:null,move=dayMove?.changePercent??null;
 const line=reading?snapshot?.trail?.[index]??null:null,{points,ticks}=line?chartPoints(line):{points:[],ticks:[]};
 if(line&&!lineAgreesWithMove(line,dayMove))reportMismatch(index,line,dayMove);
 const months=line&&points.length?monthMarks(line.map(b=>b.date),locale):[];
 const d=points.map((p,i)=>`${i?'L':'M'}${p.x} ${p.y}`).join(' '),last=points.at(-1);
 const close=reading?new Intl.DateTimeFormat(en?'en-US':'ja-JP',{month:en?'short':'numeric',day:'numeric',timeZone:'UTC'}).format(new Date(reading.asOf+'T12:00:00Z')):null;
 return <div className={s.chartCard}>
  <div className={s.chartTabs} role="group" aria-label={en?'Index':'指数'}>{(['nas100','sox'] as const).map(i=><button key={i} type="button" aria-pressed={index===i} onClick={()=>setIndex(i)}>{NAME[i][locale]}</button>)}</div>
  <div className={s.chartHead} aria-live="polite" aria-atomic="true">
   <Link href="/resolute/thermometer" className={`${s.chartStage} ${reading||sample?'':s.chartWaiting}`}>{label}</Link>
   {move!==null?<span className={s.chartMove}><span className={s.moveLabel}>{en?'1D':'前日比'}</span><span className={`${s.moveFigure} ${move>0?s.up:move<0?s.down:''}`}>{signed(move)}</span></span>:null}
   {sample?<small>{en?'Display sample':'表示見本'}</small>:close?<small>{en?`${close} close`:`${close} 終値`}</small>:null}
  </div>
  {d&&last?<div className={s.chartBox}><div className={s.chartPlot}>
   {ticks.map(t=><i key={`g-${index}-${t.v}`} className={`${s.grid} ${t.v===0?s.gridZero:''}`} style={{top:`${t.y/H*100}%`}} aria-hidden="true"/>)}
   {ticks.map(t=><span key={`t-${index}-${t.v}`} className={s.axisTick} style={{top:`${t.y/H*100}%`}} aria-hidden="true">{tickLabel(t.v)}</span>)}
   <svg className={s.chart} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
   <defs><linearGradient id={`fill-${index}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d8b36a" stopOpacity=".38"/><stop offset="1" stopColor="#d8b36a" stopOpacity="0"/></linearGradient></defs>
   <path key={`a-${index}`} className={s.chartArea} d={`${d} L${W} ${H} L0 ${H} Z`} fill={`url(#fill-${index})`}/>
   <path key={`l-${index}`} className={s.chartLine} d={d} pathLength={1}/>
  </svg><i key={`p-${index}`} className={`${s.chartDot} ${move!==null&&move<0?s.dotDown:''}`} style={{left:`${last.x/W*100}%`,top:`${last.y/H*100}%`}} aria-hidden="true"/></div>
  {months.length?<div className={s.months} aria-hidden="true">{months.map(m=><span key={m.label} data-align={m.align} style={{left:`${m.at*100}%`}}>{m.label}</span>)}</div>:null}</div>:null}
 </div>;
}

/** PC: the needle meter beside 今日やること (02_ホーム_PC). TP大型株100, as on the gauge page's first view. */
export function NeedleCard({locale,snapshot,sample=false}:{locale:'ja'|'en';snapshot?:ThermometerSnapshot;sample?:boolean}){
 const en=locale==='en',reading=sample?null:gaugeReading(snapshot,'nas100');
 const score=sample?86:reading?.score;
 const label=sample?temperatureLabels[locale][4]:reading?temperatureLabels[locale][reading.band]:gaugeStatus(snapshot,'nas100',en);
 const ticks=Array.from({length:5},(_,k)=>{const a=(180-k*45)*Math.PI/180;return {x1:150+96*Math.cos(a),y1:150-96*Math.sin(a),x2:150+84*Math.cos(a),y2:150-84*Math.sin(a)};});
 return <div className={s.needleCard}>
  <div className={s.row}><h2>{en?'Market gauge':'相場の温度計'}</h2><Link className={s.more} href="/resolute/thermometer">{en?'Details →':'くわしく →'}</Link></div>
  <small className={s.sampleLabel}>{NAME.nas100[locale]}{sample?` · ${en?'Display sample':'表示見本'}`:reading?` · ${reading.asOf} ${en?'US market close':'米国市場の終値'}`:''}</small>
  <svg className={s.needleSvg} viewBox="0 0 300 165" aria-hidden="true">
   <defs><linearGradient id="needle-arc" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#5d86c0"/><stop offset=".55" stopColor="#d8b36a"/><stop offset="1" stopColor="#e0604c"/></linearGradient></defs>
   <path d="M44 150 A106 106 0 0 1 256 150" fill="none" stroke="url(#needle-arc)" strokeWidth="13" strokeLinecap="round" opacity={score!==undefined?1:.3}/>
   {ticks.map((t,k)=><line key={k} {...t} stroke="#0a1018" strokeWidth="2"/>)}
   {score!==undefined?<line x1="150" y1="150" x2="150" y2="66" stroke="#f3dfae" strokeWidth="3" strokeLinecap="round" transform={`rotate(${score*1.8-90} 150 150)`}/>:null}
   <circle cx="150" cy="150" r="7" fill="#f3dfae"/>
  </svg>
  <div className={s.needleLabel} aria-live="polite">{label}</div>
  <div className={s.scale}><span>{en?'Cool':'冷えている'}</span><span>{en?'Hot':'熱い'}</span></div>

 </div>;
}

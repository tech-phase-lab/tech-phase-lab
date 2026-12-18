"use client";
import Link from 'next/link';
import { useResearchLanguage } from '../use-research-language';
import ResearchToolShell from '../research-tool-shell';
import CompanySwitcher, {type CompanyOption} from './company-switcher';
import type { Copy } from '@/lib/research/data';
import type { MuWatchCard, muWatchFacts } from '@/lib/research/mu-watch';
import QuoteCard from '../price/quote-card';
import type { FirstCard } from '@/lib/research/card-first-paint';
import CompanyActivity from './company-activity';
import DeepAnalysisPanel from '../deep-analysis-panel';
import styles from './mu-watch.module.css';
import {useWatchEarnings} from './use-watch-earnings';
import EarningsDive from './earnings-dive';
import { useOwnerAccount } from '../member-display-provider';
import DeepDive from './deep-dive';
import type { DeepDiveInput } from '@/lib/research/deep-dive';
type Props={companies:CompanyOption[];cards:MuWatchCard[]|null;titles:Copy[];facts:typeof muWatchFacts;source:string};
export default function MuWatch({companies,cards,titles,facts,source,initialCard=null,initialNow=null,deepDive=null}:Props&{initialCard?:FirstCard|null;initialNow?:number|null;deepDive?:DeepDiveInput|null}){
 const [lang,setLang]=useResearchLanguage();const ja=lang==='ja';
 const {live,failed,status,observedAt,unlocked,history}=useWatchEarnings();
 const owner=useOwnerAccount();const colon=ja?'：':': ';
 const shownSource=live?.sourceUrl??source;
 const money=(n:number)=>ja?`${(n/100).toFixed(2)}億ドル`:`$${(n/1000).toFixed(3)}B`;
 return <ResearchToolShell lang={lang} setLang={setLang} title={ja?"Micron（MU）":"Micron (MU)"} description="" showHeading={false}>
  <CompanySwitcher ticker="MU" companies={companies} lang={lang} compact/>
  <header className={styles.heading}><h1>{ja?"Micron（MU）":"Micron (MU)"}</h1></header>
  <QuoteCard ticker="MU" variant="gauge" from="watch" name="Micron" initial={initialCard} initialNow={initialNow}/>
  <CompanyActivity ticker="MU" lang={lang}/>
  {/* The new 決算の深掘り replaces 直近決算 and the old dive for the owner accounts until the owner approves it (lib/research/deep-dive-access.ts). */}
  {deepDive?<DeepDive input={deepDive} lang={lang}/>:<>
  <div className={styles.sectionTitle}><h2>{ja?'直近決算':'Latest earnings'}</h2><span>{live?.period??'FQ4 2026'}</span></div>
  {live ? <p className={styles.dates}>{ja?'決算発表':'Released'} {live.releasedOn} <span>{live.period}</span></p> : <p className={styles.dates}>{ja?'決算発表':'Released'} {facts.releasedOn}{ja?'（米国）／10月1日（日本）':' (US)'} <span>FQ4 2026 · {ja?'決算期末':'Period ended'} {facts.periodEnd}</span></p>}
  <section className={styles.numbers} aria-label={ja?'今回の決算':'Quarterly results'}>
   {live ? live.tiles.map(tile=><div key={tile.label.en}><span>{tile.label[lang]}</span><strong>{tile.value[lang]}</strong><small>{tile.note[lang]}</small></div>) : <><div><span>{ja?'売上高':'Revenue'}</span><strong>{money(facts.revenue.current)}</strong><small>{ja?'前四半期':'Prior quarter'} {money(facts.revenue.previous)}</small></div>
   <div><span>{ja?'調整後粗利益率':'Adjusted gross margin'}</span><strong>{facts.adjustedGrossMargin.current.toFixed(1)}%</strong><small>{ja?'前四半期':'Prior quarter'} {facts.adjustedGrossMargin.previous}%</small></div>
   <div><span>{ja?'次四半期の売上見通し':'Next-quarter revenue guidance'}</span><strong>{ja?'600–630億ドル':'$60–63B'}</strong><small>FQ1 2027 · {ja?'会社予想':'Company guidance'}</small></div></>}
  </section>
  {(failed||status==='partial') && <p className={styles.dates}>{ja?'更新を完了できていない項目があります。表示中の決算発表日をご確認ください。':'Some updates are incomplete. Check the release date shown.'}</p>}
  <EarningsDive lang={lang} name="Micron" ticker="MU" live={live} unlocked={unlocked} history={history} failed={failed} analysis={<DeepAnalysisPanel lang={lang} ticker="MU" kind="earnings" embedded ownerDraft/>}/></>}
  <details className={styles.sources}><summary>{ja?'資料・更新について':'Sources & updates'}</summary>{live ? <><p>{ja?'公式発表時刻':'Source published'}{colon}{live.publishedAt??(ja?'時刻未確認（日付のみ）':'Exact time unavailable; date only')}</p>{/* Review, Dec 1: the method, processing time and pipeline times are the operator's diagnostics, not members' reading. */}{owner?<><p>{ja?'方式：数値の定型生成（LLM不使用）':'Method: deterministic numeric templates (no LLM)'} · {live.processingMs} ms</p><p>{ja?'初取得':'First detected by Tech Phase'}{colon}{live.detectedAt}<br/>{ja?'原文取得':'Body ready'}{colon}{live.bodyReadyAt}<br/>{ja?'日英準備開始':'Analysis preparation started'}{colon}{live.preparedAt}<br/>{ja?'バックエンド公開':'Backend publication'}{colon}{live.publicAt}<br/>{ja?'この画面で更新を確認':'Update seen in this session'}{colon}{observedAt??'—'}</p><p>{ja?'発表→取得':'Source → detection'}{colon}{live.sourceToDetectionMs===null?'—':`${live.sourceToDetectionMs} ms`} · {ja?'取得→公開':'Detection → publication'}{colon}{live.detectionToPublicMs===null?'—':`${live.detectionToPublicMs} ms`}</p></>:null}</> : null}<a href={shownSource} target="_blank" rel="noreferrer">{ja?'公式決算発表（英語）':'Official earnings release'}</a><p>{ja?'B＝10億ドル。調整後粗利益率はnon-GAAP。実績と会社見通しを区別しています。':'B = billion USD. Adjusted gross margin is non-GAAP. Actual results and company guidance are shown separately.'}</p></details>
 </ResearchToolShell>;
}

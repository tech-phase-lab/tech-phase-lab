"use client";
import {useEffect,useState} from 'react';
import {quoteShown} from '@/lib/resolute/untranslated';
import {useRouter} from 'next/navigation';
import {useDesktop} from '../use-desktop';
import ToolShell from '../tool-shell';
import {RISK_PREVIEW_DETAILS} from '@/lib/resolute/risk-preview';
import {ReviewLink as Link,useReview} from '../review-context';
import {useRisk,riskStatus} from '../features/use-risk';
import {riskAction,parseQuote,previousEditionText,type RizelQuote} from '@/lib/resolute/risk';
import {ShockGaugeTitle,StarInfo} from '../features/shock-gauge';
import {ShockBadge,ImpactGauge,ShockTableView} from '../features/shock-card';
import {useImpactMember} from '../features/use-impact-member';
import {storyImpact} from '@/lib/resolute/impact';
import {RISK_POLICY} from '@/lib/resolute/risk-policy';
import {FirstLineMeter,useFirstLine} from './first-line-meter';
import {renewalHref} from '@/lib/resolute/renewal-link';
import {articleTime} from '@/lib/resolute/story-time';
import Phrases from "../../research/phrases";
import s from './reference.module.css';
import NewsTodayBlock from './today-block';
import {todayTaskInput,useTodayMember} from '../home/today-card';
import {todayViewWithAi} from '@/lib/resolute/today-tasks';
import {useThermometerSnapshot} from '../use-thermometer-snapshot';
import type {ThermometerSnapshot} from '@/lib/resolute/thermometer-view';
import {linkedStoryId,useStoryFlash} from '../features/linked-story';
/** Opened from 今日やること's 「★のニュースを読む」 (/resolute/news?story=<id>): that story's tab is shown first, brought into view and
 * highlighted briefly (owner, member-audit-1208 AD06). */
const linkedStory=linkedStoryId;
export default function NewsScreen({identityReady=true,snapshot}:{identityReady?:boolean;snapshot?:ThermometerSnapshot}){const current=useThermometerSnapshot(snapshot);return <ToolShell identityReady={identityReady}>{locale=><News locale={locale} snapshot={current}/>}</ToolShell>;}
function News({locale,snapshot}:{locale:'ja'|'en';snapshot?:ThermometerSnapshot}){const en=locale==='en',live=useRisk(locale),review=useReview(),impactMember=useImpactMember(review===null),feed=live.feed,status=live.status,[selected,setSelected]=useState(linkedStory);
 // A PC has no detail page: the home opens each story under its cards (owner, Nov 25). The owner preview keeps this page.
 const desktop=useDesktop(),router=useRouter();
 // The linked story goes with it: the home opens that card (AD06).
 useEffect(()=>{if(desktop&&!review){const id=linkedStoryId();router.replace(id?`/resolute?story=${encodeURIComponent(id)}#shock-gauge`:'/resolute#shock-gauge');}},[desktop,review,router]);
 const [linkedId]=useState(linkedStory);
 // Expired access (the feed answers 403) gets the same renewal link as the account screen, not a dead end.
 const prev=previousEditionText(feed,locale);
 const sample=!!review&&review.scenario!=='live',locked=review?.scenario==='expired'||!review&&status==='denied';
 const article=feed?.articles.find(a=>a.id===selected)??feed?.articles[0],copy=article?.[locale],flash=useStoryFlash(linkedId,!!linkedId&&article?.id===linkedId),published=article?articleTime(article,locale):null,high=article?riskAction(article.stars)==='review':false;
 // 最初のラインまで: the member's own first purchase level and the shared price copy; left out entirely until all of it is real.
 const firstLine=useFirstLine(!sample&&!locked&&!!article);
 // 今日やること: the home card's day (same member data, same AI plan, the tab's copy reused when the home was just open). Owner, Dec 13:
 // it used to be 「なし」 with one fixed sentence every day. The fixed words stay only for a member without rules or when it cannot load.
 const todayMember=useTodayMember(!sample&&!locked&&!!article,true);
 const todayView=feed&&todayMember?todayViewWithAi(todayTaskInput(feed,snapshot,todayMember),todayMember.ai):null;
 const [privateQuote,setPrivateQuote]=useState<{stars:number;quote:RizelQuote}|null>(null),[previewError,setPreviewError]=useState(false);
 const previewStars=review?.showRizel&&!locked&&article?article.stars:null;
 useEffect(()=>{if(previewStars===null)return;const c=new AbortController();void fetch(`/api/resolute/rizel-preview?stars=${previewStars}`,{cache:'no-store',signal:c.signal}).then(async r=>{if(!r.ok)throw Error();const q=parseQuote((await r.json()).quote);if(!c.signal.aborted){setPrivateQuote({stars:previewStars,quote:q});setPreviewError(false);}}).catch(()=>{if(!c.signal.aborted){setPrivateQuote(null);setPreviewError(true);}});return()=>c.abort();},[previewStars]);
 // The owner's private preview supplies its own copy. Otherwise the line is the approved quote the feed assigned to this story;
 // the frontend proxy only passes approved quotes to members once RESOLUTE_RIZEL_LINE_PUBLISHED is on (owner accounts always).
 const preview=previewStars!==null&&privateQuote?.stars===previewStars?privateQuote.quote:undefined;
 const assigned=!sample&&!locked&&article?.quoteId?feed?.quotes.find(q=>q.id===article.quoteId&&q.approved):undefined;
 const quote=preview??assigned;

 return <div className={s.root}><div className={s.wrap}>{review?<div className={s.rfoot}><p>{en?'Display test. Ratings and access are simulated. This is not an automatic news update.':'表示確認用です。★・利用期限はテスト状態で、自動更新ではありません。'}</p></div>:null}<div className={s.brand}>RESOLUTE</div><h1><ShockGaugeTitle locale={locale} compact center/></h1><p className={s.lead}>{en?'Put unsettling news in perspective with facts and your own rules.':<Phrases text='気になるニュースを、事実とあなたのルールで整理します。'/>}</p>{prev?<><div className={s.date} data-previous-edition={feed!.date??''}>{prev.label}</div><p className={s.lead} role="note">{prev.line}</p></>:feed?.date?<div className={s.date}>{new Intl.DateTimeFormat(en?'en-US':'ja-JP',{dateStyle:'long',timeZone:'UTC'}).format(new Date(feed.date+'T12:00:00Z'))}{review&&review.scenario!=='live'?<small> · {en?'Display sample':'表示見本'}</small>:null}</div>:null}
 {locked?<div className={s.card}><p>🔒 {en?'Renew to use the Shock Gauge.':'衝撃度チェッカーを使うには更新が必要です。'}</p><Link className={s.renew} href={renewalHref(locale)}>{en?'Renew for one year':'1年分を更新する'}</Link></div>:article&&copy?<><div className={s.tabs} role="tablist" aria-label={en?'News':'ニュース'}>{feed!.articles.map((a,i)=><button className={s.tab} role="tab" key={a.id} aria-selected={a.id===article.id} aria-controls="risk-panel" onClick={()=>setSelected(a.id)}>{review&&sample?RISK_PREVIEW_DETAILS[a.id]?.[locale]??`${en?'News':'ニュース'} ${i+1}`:`${en?'News':'ニュース'} ${i+1}`}</button>)}</div><div id="risk-panel" role="tabpanel" className={s.card} data-story-id={article.id} data-linked={flash||undefined}><div className={s.eyebrow}>NEWS</div><h2 className={s.head}>{copy.title}</h2><div className={s.risk}><span className={s.k}>{en?'Shock':'衝撃度'}<StarInfo locale={locale}/></span>{article.stars!==null?<ShockBadge stars={article.stars} locale={locale}/>:null}</div><div className={s.shockParts}><ImpactGauge impact={impactMember?storyImpact(article.impact,impactMember):undefined} locale={locale}/><ShockTableView market={article.market} locale={locale}/></div><dl className={s.kv}>{[[en?'Source':'出どころ',<>{copy.source}{published?<small className={s.when} data-story-time><time dateTime={article.publishedAt}>{en?`Published ${published}`:`発表 ${published}`}</time></small>:null}</>],[en?'What happened':'内容',copy.content],[en?'Date':'日付',copy.date]].map(([k,v])=><div key={String(k)}><dt>{k}</dt><dd style={{whiteSpace:'pre-line'}}>{v}</dd></div>)}</dl>{sample?<div className={s.meter}><div className={s.t}><span>{en?'Until your first price level':'最初のラインまで'}</span><b>{en?'20% away':'あと20%'}</b></div><div className={s.track} aria-hidden="true"><i style={{width:'40%'}}/><u style={{left:'40%'}}/></div><div className={s.scale}><span>{en?'Current price $100':'現在 $100'}</span><span>{en?'First level $80':'最初のライン $80'}</span></div><small className={s.rnote}>{en?'Display sample · fictional prices':'表示見本・価格は架空の数値です'}</small></div>:firstLine?<FirstLineMeter view={firstLine} locale={locale}/>:null}{todayView?<NewsTodayBlock view={todayView} locale={locale}/>:!sample&&todayMember===undefined?null:<div className={s.today}><div className={s.k}>{en?'What to do today':'今日やること'}</div><div className={s.v} style={high||sample?{fontSize:26}:undefined}>{high?<Link href="/resolute/notebook">{en?'Reread your rules':'ルールを読み返す'}</Link>:sample?<Link href="/resolute/notebook">{en?'Check your first price level':'最初のラインを確認する'}</Link>:(en?'Nothing for now':'なし')}</div><p className={s.m}>{en?'Follow your rules when the price reaches a level you’ve set. A headline alone doesn’t change them.':'あなたのルールが動くのは、価格がラインに届いたときだけです。ニュースでは動きません。'}</p></div>}</div>{!sample&&feed?.ownerLine?.[locale]?<div className={s.say} data-owner-line=""><div className={s.who}>{en?'A word from RIZEL':'リゼルの一言'}</div><p className={s.q} style={{whiteSpace:'pre-line'}}>{feed.ownerLine[locale]}</p></div>:null}{quote&&quoteShown(quote[locale],locale)?<div className={s.say}><div className={s.who}>{en?'A word from RIZEL':'リゼルの一言'}{preview?<span className={s.draft}>{en?'Private layout preview · not AI-selected':'非公開の表示見本・AI選択ではありません'}</span>:null}</div><p className={s.q} style={{whiteSpace:'pre-line'}}>{quote[locale].title}</p><ul>{quote[locale].reasons.slice(0,3).map((t,i)=><li key={i}>{t}</li>)}</ul></div>:null}</>:<p role="status" className={s.status}>{riskStatus(en,status,feed?.state)}</p>}
 {previewStars!==null&&previewError?<p role="status">{en?"The private copy bank is not connected yet.":"承認済み文章の非公開保存先は、まだ接続されていません。"}</p>:null}
 <p className={s.rfoot}>{RISK_POLICY.note[en?'en':'ja']}</p>
 {/* The price card shows no provider name or time (owner, Dec 13); the data credit is kept once, here at the foot. */}
 {firstLine&&!sample&&!locked?<p className={s.rfoot}>{en?'Price data provided by Twelve Data':'価格データ提供: Twelve Data'}</p>:null}</div></div>;
}

import type { ResearchEvent } from './data';
import providers from './providers.json' with { type: 'json' };
import { deduplicateResearchEvents } from './deduplicate-events.ts';

/** Facts per result (scripts/research/release_extras.py MAX_FACTS): Dec 2, the full card (GAAP and adjusted, segments, the outlook) of MRVL is 17;
 * Dec 15 (owner: 「取得の段階で全部とれるようにしなさい」), every figure the release states: up to 40. */
const MAX_FACTS = 40;
const SCALE_OF: Record<string, number> = { T: 1e12, B: 1e9, M: 1e6, K: 1e3, '': 1 };
const amountOf = (v: string) => { const m = /^(?:\$|€|NT\$|₩)?([-+]?\d+(?:\.\d+)?)([BMKT]?)$/i.exec(v); return m ? Number(m[1]) * SCALE_OF[m[2].toUpperCase()] : null; };
function plausibleYearAgo(value: string, year: string): boolean {
  if (value.endsWith('%') || year.endsWith('%')) return value.endsWith('%') && year.endsWith('%');
  const a = amountOf(value), b = amountOf(year);
  if (a === null || b === null) return false;
  if (a === 0 || b === 0) return true;
  const ratio = Math.abs(a / b);
  return ratio >= 1 / 20 && ratio <= 20;
}
export type ResultComparisons = { forecast?: string; previous?: string; previousRevisedFrom?: string; yearAgo?: string; growth?: string;
  /** An outlook's previous figure for the same period, as the release states it ("Previous FY27 $167.0"): 上方修正/下方修正 (Nov 28). */
  priorGuidance?: string;
  /** The market's expectation for this figure (scripts/research/release_consensus.py, Dec 2): read from a results post or a news
   * sentence that states it next to the company's own figure. Never estimated; the source's name is never shown (earnings-card-1202 §3). */
  consensus?: string };
/** 「決算資料のポイント」 facts the release states (release_extras.release_points): the page writes the sentence. */
export type ReleasePoint = { kind: 'acquisition'; target: string; agreedOn?: string; closeBy?: string };
export type ResultFact = { key:string; ja:string; en:string; value:string; comparisons?:ResultComparisons };
export type ResultBrief = {
  id:string; researchId:string; kind:'earnings'|'economic'; ticker:string; period:string;
  titleJa:string; titleEn:string; facts:ResultFact[];
  points?:ReleasePoint[];
  url:string; publisher:string; publishedAt:string; observedAt:string; publicAt:string;
  processingMs:number; sourceToDetectionMs:number|null; detectionToPublicMs:number|null;
};

/** `max`: the news feed carries at most 20; the calendar's results history (one month of every tracked company) more. */
export function parseResultBriefs(value: unknown, max = 20): ResultBrief[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length>max) throw Error('Invalid results');
  return value.map(raw => {
    if (!raw || typeof raw !== 'object') throw Error('Invalid result');
    const r=raw as Record<string,unknown>;
    const field=(name:string,max=180) => {const v=r[name]; if(typeof v!=='string'||!v.trim()||v.length>max||v.includes('\0')) throw Error('Invalid result field'); return v;};
    const id=field('id',24), kind=field('kind',12), ticker=field('ticker',10), researchId=field('researchId',40);
    const url=new URL(field('url',250));
    // A flash is either a post of a known X account (x-result-) or the headline numbers copied from the issuer's own results
    // table (ir-flash-, Nov 12): earnings only, and only from the issuer's newsroom or its SEC filing.
    const post=researchId===`x-result-${id}`&&url.origin==='https://x.com'&&/^\/(tipranks|theflynews|wallstengine|fabymetal4|trade_the_news)\/status\/\d+$/i.test(url.pathname);
    // "announced" line (ir-announce-): the company's own results page exists; no figures, only its official link.
    const hosts=new Set((providers as {ticker:string;allowedHosts:string[]}[]).find(p=>p.ticker===ticker)?.allowedHosts??[]);
    const announced=researchId===`ir-announce-${id}`&&kind==='earnings'&&url.protocol==='https:'&&hosts.has(url.hostname)&&!url.port;
    const issuer=announced||(researchId===`ir-flash-${id}`||researchId===`ir-monthly-${id}`)&&kind==='earnings'&&(
      // the company's own page (an official host configured for that company), e.g. NVIDIA's newsroom
      (url.protocol==='https:'&&hosts.has(url.hostname)&&!url.port)||
      (url.origin==='https://nebius.com'&&/^\/newsroom\/[a-z0-9-]+$/.test(url.pathname))
      ||(url.origin==='https://www.sec.gov'&&/^\/Archives\/edgar\/data\/\d+\/\d+\/[A-Za-z0-9_.-]+$/.test(url.pathname)));
    if(!/^\d+$/.test(id)||!(post||issuer)||!['earnings','economic'].includes(kind)||!/^([A-Z][A-Z0-9.-]{0,9})$/.test(ticker)
      ||url.search||url.hash||url.username||url.password) throw Error('Invalid result source');
    const date=(name:string)=>{const v=field(name,50);if(!/T.*(Z|[+-]\d\d:\d\d)$/.test(v)||!Number.isFinite(Date.parse(v)))throw Error('Invalid result date');return v;};
    if(!Array.isArray(r.facts)||r.facts.length>MAX_FACTS||(!r.facts.length&&!announced))throw Error('Invalid result facts');
    const checkedFact = (f: unknown): ResultFact => {
      if(!f||typeof f!=='object')throw Error('Invalid fact');
      const o=f as Record<string,unknown>;
      for(const k of ['key','ja','en','value'])if(typeof o[k]!=='string'||!(o[k] as string).trim()||(o[k] as string).length>80)throw Error('Invalid fact');
      // Oct 11: U.S. inflation keeps its index, core and basis; ASML (€),
      // TSMC (NT$) and SK hynix (₩) keep the currency they reported in.
      if(!/^(?:guidance-(?:fy-)?)?(?:revenue|eps|gross-margin|adjusted-gross-margin|operating-cash-flow|free-cash-flow|arr|revenue-mom|revenue-ytd|revenue-growth|data-center-revenue|communications-revenue|segment-[a-z]{2,20}-(?:revenue|gross-margin|operating-margin)|net-income|operating-income|adjusted-operating-income|operating-margin|adjusted-operating-margin|adjusted-ebitda|adjusted-net-income|adjusted-eps|adr-eps|capex|share-repurchases|dividends|cash|cash-and-investments|operating-expenses|adjusted-operating-expenses|actual|nonfarm-payrolls|unemployment-rate|hourly-earnings-mom|hourly-earnings-yoy)$|^(?:core-)?(?:cpi|ppi|pce)-(?:mom|yoy)$/.test(o.key as string)
        ||!/^(?:\$|€|NT\$|₩)?[-+]?\d+(?:\.\d+)?[BMKT%]?(?: ± (?:\$|€|NT\$|₩)?\d+(?:\.\d+)?[BMKT%]?|-(?:\$|€|NT\$|₩)?\d+(?:\.\d+)?[BMKT%]?)?$/i.test(o.value as string)
          // an outlook stated as a floor (Oracle, Dec 14: "total revenue above $90 billion" -> ">$90B"; "at least" -> ">=")
          && !((o.key as string).startsWith('guidance-') && /^>=?(?:\$|€|NT\$|₩)\d+(?:\.\d+)?[BMKT]?$/.test(o.value as string)))throw Error('Invalid fact value');
      const comparisons: ResultComparisons = {};
      // Optional detail is isolated from the already validated actual. It is
      // never allowed to turn an earnings estimate into an economic result.
      if (kind === 'economic' && o.comparisons && typeof o.comparisons === 'object' && !Array.isArray(o.comparisons)) {
        const raw = o.comparisons as Record<string, unknown>;
        const unit = /[BMK%]$/i.exec(o.value as string)?.[0].toUpperCase() ?? '';
        for (const key of ['forecast', 'previous', 'previousRevisedFrom'] as const) {
          const value = raw[key];
          if (typeof value === 'string' && value.length <= 80 && /^[-+]?\d+(?:\.\d+)?[BMK%]?$/i.test(value)
            && (/[BMK%]$/i.exec(value)?.[0].toUpperCase() ?? '') === unit) comparisons[key] = value;
        }
        if (!comparisons.previous) delete comparisons.previousRevisedFrom;
      }
      // Issuer-table flashes (ir-flash-) carry the same quarter one year earlier, read from the table's prior-year column.
      if (kind === 'earnings' && /^ir-(?:flash|monthly)-/.test(researchId) && o.comparisons && typeof o.comparisons === 'object' && !Array.isArray(o.comparisons)) {
        const year = (o.comparisons as Record<string, unknown>).yearAgo;
        if (typeof year === 'string' && year.length <= 80 && /^(?:\$|€|NT\$|₩)?[-+]?\d+(?:\.\d+)?[BMKT%]?$/i.test(year)
          // the same kind of figure: both percentages, or two amounts within 20x of each other. The scale letter may differ (Dec 2: MRVL's
          // net income "$693.1M" against "$1.9013B" a year earlier was dropped here, so its 前年比 read "—"); a year-ago figure 150x the
          // quarter's ("$-709M" against "$-110B") is still a misread unit and is dropped.
          && plausibleYearAgo(o.value as string, year)) comparisons.yearAgo = year;
        // A growth rate the release itself states ("ARR grew 25% year-over-year"), kept as printed (Nov 23).
        const growth = (o.comparisons as Record<string, unknown>).growth;
        if (typeof growth === 'string' && /^[+-]\d{1,4}(?:\.\d)?%$/.test(growth)) comparisons.growth = growth;
        // An outlook's previous figure for the same period, when the release states it (Nov 28): a plain amount or range, never a verdict.
        const prior = (o.comparisons as Record<string, unknown>).priorGuidance;
        if ((o.key as string).startsWith('guidance-') && typeof prior === 'string' && prior.length <= 40
          && /^(?:\$|€|NT\$|₩)?\d+(?:\.\d+)?[BMKT]?(?:-(?:\$|€|NT\$|₩)?\d+(?:\.\d+)?[BMKT]?)?$/i.test(prior)) comparisons.priorGuidance = prior;
      }
      if (kind === 'earnings' && researchId.startsWith('ir-flash-') && o.comparisons && typeof o.comparisons === 'object' && !Array.isArray(o.comparisons)) {
        const raw = o.comparisons as Record<string, unknown>;
        const sameKind = (v: string) => v.endsWith('%') === /%$/.test((o.key as string).startsWith('guidance-') ? String(o.value).split('-').pop()! : String(o.value));
        if (typeof raw.consensus === 'string' && /^\$?\d+(?:\.\d+)?[BM%]?$/.test(raw.consensus) && sameKind(raw.consensus)) comparisons.consensus = raw.consensus;
      }
      return {key:o.key as string,ja:o.ja as string,en:o.en as string,value:o.value as string,
        ...(Object.keys(comparisons).length ? {comparisons} : {})};
    };
    // Dec 15: one figure this page does not know (a newer monitor's key or wording) is left out on its own; it never hides the result.
    const facts=r.facts.flatMap(f=>{ try { return [checkedFact(f)]; } catch { return []; } });
    if(!facts.length&&!announced)throw Error('Invalid result facts');
    const duration=(name:string,nullable=false)=>{const v=r[name];if(nullable&&v===null)return null;if(typeof v!=='number'||!Number.isInteger(v)||v<0||v>7*86400000)throw Error('Invalid duration');return v;};
    const points:ReleasePoint[]=researchId.startsWith('ir-flash-')&&Array.isArray(r.points)?(r.points as unknown[]).slice(0,3).flatMap(raw=>{
      const p=raw as Record<string,unknown>;
      if(!p||p.kind!=='acquisition'||typeof p.target!=='string'||!/^[A-Z][A-Za-z0-9&-]{1,30}$/.test(p.target))return [];
      return [{kind:'acquisition' as const,target:p.target,...(typeof p.agreedOn==='string'&&/^20\d\d-\d\d-\d\d$/.test(p.agreedOn)?{agreedOn:p.agreedOn}:{}),
        ...(typeof p.closeBy==='string'&&/^20\d\d$/.test(p.closeBy)?{closeBy:p.closeBy}:{})}];
    }):[];
    return {...(points.length?{points}:{}),id,researchId,kind:kind as ResultBrief['kind'],ticker,period:field('period',40),titleJa:field('titleJa'),titleEn:field('titleEn'),facts,url:url.href,publisher:field('publisher',80),publishedAt:date('publishedAt'),observedAt:date('observedAt'),publicAt:date('publicAt'),processingMs:duration('processingMs')!,sourceToDetectionMs:duration('sourceToDetectionMs',true),detectionToPublicMs:duration('detectionToPublicMs',true)};
  });
}

export function resultEvents(briefs:ResultBrief[]): ResearchEvent[] {
  const events: ResearchEvent[] = briefs.filter(r=>r.kind==='earnings'&&r.facts.length>0).toSorted((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)||b.researchId.localeCompare(a.researchId)).map(r=>{
    const copy=(ja:string,en:string)=>({ja,en});
    const facts=r.facts.map(f=>({text:copy(`${f.ja}：${f.value}`,`${f.en}: ${f.value}`),sourceIds:[r.researchId]}));
    return {id:r.researchId,ticker:r.ticker,company:r.ticker,category: ['MU','SKHY','SNDK','NVDA','AMD','ARM','TSM','ASML','AMAT','INTC','AEHR'].includes(r.ticker)?'memory':['NBIS','IREN','MSFT','AMZN','GOOGL','META','PLTR','APP'].includes(r.ticker)?'cloud':'other',kind:'earnings',
      earningsPeriod:r.period,publishedOn:new Date(r.publishedAt).toISOString().slice(0,10),reviewedOn:new Date(r.publicAt).toISOString().slice(0,10),
      // The headline carries the first figures; the summary and the change line must not repeat them, because the figures are
      // listed below (Nov 12: the same revenue appeared twice, once as a sentence and once as a fact).
      title:copy(r.titleJa,r.titleEn),summary:copy(`${r.ticker} ${r.period}決算の主な数値です。`,`Key figures from ${r.ticker}'s ${r.period} results.`),change:copy(`${r.ticker} ${r.period}の決算が発表されました。`,`${r.ticker} reported ${r.period} results.`),facts,
      interpretation:r.facts.some(f=>f.key.startsWith('guidance-')) ? copy('実績と会社見通しを分けて掲載しています。','Reported results and company guidance are shown separately.') : r.researchId.startsWith('ir-flash-') ? copy('会社の決算発表の数値表から、数値をそのまま転記しています。','The figures are copied as published from the company\'s results table.') : copy('投稿に記載された決算実績を整理しています。','This note summarises the reported results in the source post.'),
      unknown:copy('速報に記載された数値を整理しています。市場予想は比較していません。','These are reported flash figures. Consensus is not compared.'),
      next:copy('会社の決算資料で実績と見通しを確認します。','Confirm the results and guidance against the company release.'),
      sources:[{id:r.researchId,url:r.url,title:r.period+' earnings',publisher:r.publisher,publishedOn:new Date(r.publishedAt).toISOString().slice(0,10),location:r.researchId.startsWith('ir-flash-')?'Headline results table of the company release':'Reported numbers in the source post'}],metrics:[]};
  });
  return deduplicateResearchEvents(events).map(event => {
    if (event.sources.length < 2) return event;
    const metricValues = new Map<string, Set<string>>();
    for (const fact of event.facts) {
      const [label, ...value] = fact.text.en.split(": ");
      const values = metricValues.get(label) ?? new Set<string>();
      values.add(value.join(": ")); metricValues.set(label, values);
    }
    const conflicts = new Set([...metricValues].filter(([, values]) => values.size > 1).map(([label]) => label));
    if (!conflicts.size) return event;
    const title = { ja: `${event.ticker} ${event.earningsPeriod}決算：情報源による数値の相違`,
      en: `${event.ticker} ${event.earningsPeriod} earnings: source figures differ` };
    const facts = event.facts.map(fact => {
      if (!conflicts.has(fact.text.en.split(": ")[0])) return fact;
      const publishers = [...new Set(fact.sourceIds.map(id => event.sources.find(source => source.id === id)?.publisher).filter(Boolean))].join(" / ");
      return { ...fact, text: { ja: `${fact.text.ja}（${publishers}）`, en: `${fact.text.en} (${publishers})` } };
    });
    return { ...event, title, summary: title, change: title, facts };
  });
}

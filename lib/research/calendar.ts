type Copy = { ja: string; en: string };
export type CalendarEvent = {
  id: string;
  kind: "earnings" | "economic";
  title: Copy;
  startsAt: string;
  sourceTimezone: string;
  sourceName: string;
  sourceUrl: string;
  ticker?: string;
  /** Results are due after the U.S. market closes (16:00 ET) that day; the exact time is not announced. */
  afterClose?: boolean;
  note?: Copy;
};
export type DateOnlyCalendarEvent = {
  id: string;
  kind: CalendarEvent["kind"];
  ticker?: string;
  date: string;
  sourceTimezone: string;
  title: Copy;
  sourceName: string;
  sourceUrl: string;
  checkedOn: string;
  note?: Copy;
};

export const calendarReviewedOn = "2026-12-14";
const blsUrl = "https://www.bls.gov/schedule/2026/";
const monthsEn = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// BLS's 2027 schedule (bls.gov/schedule/2027/home.htm, read 2026-11-28) for the releases from January 2027.
const blsUrl2027 = "https://www.bls.gov/schedule/2027/home.htm";
const labels: Record<string, Copy> = {
  jobs: { ja: "米国雇用統計", en: "U.S. employment report" },
  cpi: { ja: "米国CPI（消費者物価指数）", en: "U.S. Consumer Price Index" },
  ppi: { ja: "米国PPI（生産者物価指数）", en: "U.S. Producer Price Index" },
};

// Dates and Eastern Time from the BLS annual schedule, checked on calendarReviewedOn.
const blsReleases = [
  ["jobs", "2026-10-02T08:30:00-04:00"],
  ["cpi", "2026-10-14T08:30:00-04:00"],
  ["ppi", "2026-10-15T08:30:00-04:00"],
  ["jobs", "2026-11-06T08:30:00-05:00"],
  ["cpi", "2026-11-10T08:30:00-05:00"],
  ["ppi", "2026-11-13T08:30:00-05:00"],
  ["jobs", "2026-12-04T08:30:00-05:00"],
  ["cpi", "2026-12-10T08:30:00-05:00"],
  ["ppi", "2026-12-15T08:30:00-05:00"],
  // BLS 2027 schedule (blsUrl2027), checked 2026-11-28; January 8, 13 and 14 read again 2026-12-07 and 2026-12-14 (bls.gov/schedule/2027/01_sched.htm); February 5, 11 and 12 read 2026-12-14 (02_sched.htm)
  ["jobs", "2027-01-08T08:30:00-05:00"],
  ["cpi", "2027-01-13T08:30:00-05:00"],
  ["ppi", "2027-01-14T08:30:00-05:00"],
  ["jobs", "2027-02-05T08:30:00-05:00"],
  ["cpi", "2027-02-11T08:30:00-05:00"],
  ["ppi", "2027-02-12T08:30:00-05:00"],
  // BLS 2027 schedule (blsUrl2027), checked 2026-12-02: March releases (all before daylight time begins on March 14)
  ["jobs", "2027-03-05T08:30:00-05:00"],
  ["cpi", "2027-03-10T08:30:00-05:00"],
  ["ppi", "2027-03-12T08:30:00-05:00"],
];
/** Weekly jobless claims (U.S. Department of Labor), every Thursday at 8:30 a.m. ET, for the opened result's 「次回」 line (owner, Nov 28:
 * claims had no next date). DOL's schedule (oui.doleta.gov/unemploy/claims_arch.asp, read 2026-11-28) lists the only releases on a day
 * other than Thursday: Wednesday, November 25, 2026, then Wednesday, November 10 and November 24, 2027. So every Thursday from
 * December 3, 2026 through March 25, 2027 is a release day (December 24 and 31 included: the holidays fall on the Fridays; read again
 * 2026-12-02). 8:30 EST until daylight time begins on March 14, 2027, then 8:30 EDT (March 18 and 25). These are not calendar rows. */
export const claimsReleases: { id: string; at: string }[] = Array.from({ length: 17 }, (_, week) => new Date(Date.UTC(2026, 11, 3 + week * 7)).toISOString().slice(0, 10))
  .map(day => ({ id: `claims-release-${day}`, at: `${day}T08:30:00${day >= "2027-03-14" ? "-04:00" : "-05:00"}` }));

/** The next release dates of the indicators that have no calendar row, for the opened result's 「次回」 line. Not calendar rows.
 * - Retail sales: the Census Bureau's release schedule (census.gov/retail/release_schedule.html, read 2026-11-28), 8:30 a.m. ET.
 * - GDP: BEA's release schedules for 2026 and 2027 (bea.gov/news/schedule/full and /news/schedule/next-year, read 2026-11-28):
 *   Q3 third estimate Dec 23, Q4 advance Jan 28, Q4 second Feb 25, Q4 third Mar 31 (read again 2026-12-02), each at 8:30 a.m. ET.
 *   Retail sales read again 2026-12-02: Dec 16, Jan 15, Feb 17 and Mar 16 (February's data; after daylight time begins, so EDT).
 * - ISM manufacturing PMI: 10:00 a.m. ET on the first business day of the month, except January (the second). December 1, 2026 is stated
 *   in ISM's October report (PR Newswire, Nov 2); January 5, 2027 is stated in ISM's November report (PR Newswire, Dec 1: "in January
 *   ... the second business day", "Tuesday, January 5, 2027"; it was January 4 here until Dec 6). February 1 and March 1, 2027 (Mondays)
 *   follow the rule, as ISM's own calendar page could not be read (it answers a captcha or a sign-in).
 * - ISM services PMI (ISM非製造業景況指数; owner, Dec 6): 10:00 a.m. ET on the third business day of the month, except January (the
 *   fourth). December 3, 2026 is stated in ISM's October Services report (PR Newswire, Nov 4); January 7, 2027 in its November report
 *   (PR Newswire, Dec 3: "Thursday, January 7, 2027"). February 3 and March 3, 2027 (Wednesdays) follow the rule stated there. Every
 *   release needs an "ismsvc-" watch in scripts/research/event_watches.json. */
export const indicatorReleases: { id: string; at: string }[] = [
  ["retail", "2026-12-16T08:30:00-05:00"], ["retail", "2027-01-15T08:30:00-05:00"], ["retail", "2027-02-17T08:30:00-05:00"],
  ["gdp", "2026-12-23T08:30:00-05:00"], ["gdp", "2027-01-28T08:30:00-05:00"], ["gdp", "2027-02-25T08:30:00-05:00"],
  ["retail", "2027-03-16T08:30:00-04:00"], ["gdp", "2027-03-31T08:30:00-04:00"],
  ["ism", "2026-12-01T10:00:00-05:00"], ["ism", "2027-01-05T10:00:00-05:00"], ["ism", "2027-02-01T10:00:00-05:00"], ["ism", "2027-03-01T10:00:00-05:00"],
  ["ismsvc", "2026-12-03T10:00:00-05:00"], ["ismsvc", "2027-01-07T10:00:00-05:00"], ["ismsvc", "2027-02-03T10:00:00-05:00"], ["ismsvc", "2027-03-03T10:00:00-05:00"],
].map(([key, at]) => ({ id: `${key}-release-${at.slice(0, 10)}`, at }));

export const calendarEvents: CalendarEvent[] = [
  // IBM official announcement checked on 2026-10-18 (JST); owner requested a 50th company.
  {
    id: "ibm-q3-2026-call", ticker: "IBM", kind: "earnings" as const, title: { ja: "IBM 決算説明会（2026年Q3）", en: "IBM Q3 2026 earnings call" },
    startsAt: "2026-10-21T17:00:00-04:00", sourceTimezone: "America/New_York", sourceName: "IBM Newsroom",
    sourceUrl: "https://newsroom.ibm.com/2026-10-07-ibm-to-announce-third-quarter-2026-financial-results",
    note: { ja: "説明会の開始予定です。決算資料は説明会前に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. The earnings release is due before the webcast; no exact publication time was announced." },
  },
  ...blsReleases.map(([type, startsAt]) => ({ id: `${type}-${startsAt.slice(0, 10)}`, kind: "economic" as const, title: labels[type], startsAt, sourceTimezone: "America/New_York", sourceName: "BLS", sourceUrl: startsAt.startsWith("2027") ? blsUrl2027 : blsUrl })),
  // ADP National Employment Report (owner, Nov 4: it was missing from the indicator calendar). It comes on the Wednesday two days before the BLS jobs
  // report, at 8:15 a.m. ET (Aug 5, Sep 2 and Sep 30 were confirmed on ADP's release pages). Nov 4 and Dec 2 are stated in ADP's own
  // September and October releases ("will be released on ..."). Jan 6, Feb 3, Mar 3 and Mar 31, 2027 are ADP's own calendar (the data its
  // report page draws, adpemploymentreport.com/ner_production.json "futureReports", read 2026-12-02); Jan 6 is also stated in the November release.
  // Every release here needs an ADP watch in scripts/research/event_watches.json (Dec 2: November's had none and never appeared).
  ...[["10", "2026-11-04T08:15:00-05:00"], ["11", "2026-12-02T08:15:00-05:00"], ["12", "2027-01-06T08:15:00-05:00"], ["1", "2027-02-03T08:15:00-05:00"],
    ["2", "2027-03-03T08:15:00-05:00"], ["3", "2027-03-31T08:15:00-04:00"]].map(([month, startsAt]) => ({
    id: `adp-${startsAt.slice(0, 10)}`, kind: "economic" as const,
    title: { ja: `ADP雇用統計（${month}月）`, en: `ADP employment report (${monthsEn[Number(month) - 1]})` },
    startsAt, sourceTimezone: "America/New_York", sourceName: "ADP", sourceUrl: "https://mediacenter.adp.com/",
    note: { ja: "民間企業の雇用者数の変化です。BLSの雇用統計（金曜）の2日前、米東部時間8:15に発表されます。発表日はADPの公表している予定です。", en: "Tracks changes in private-sector employment. Released at 8:15 a.m. ET, two days before Friday's BLS jobs report. Dates follow ADP's published schedule." },
  })),
  ...[
    ["2026-08", "2026-09-30T08:30:00-04:00"],
    ["2026-09", "2026-10-29T08:30:00-04:00"],
    ["2026-10", "2026-11-25T08:30:00-05:00"],
    ["2026-11", "2026-12-23T08:30:00-05:00"],
    // BEA's 2027 schedule (bea.gov/news/schedule/next-year, read 2026-11-28)
    ["2026-12", "2027-01-28T08:30:00-05:00"],
    ["2027-01", "2027-02-25T08:30:00-05:00"],
    // BEA's 2027 schedule, read 2026-12-02 (after daylight time begins)
    ["2027-02", "2027-03-31T08:30:00-04:00"],
  ].map(([period, startsAt]) => ({
    id: `pce-${period}`, kind: "economic" as const,
    title: { ja: `米国PCE物価指数（${Number(period.slice(5))}月）`, en: `U.S. PCE price index (${monthsEn[Number(period.slice(5)) - 1]})` },
    startsAt, sourceTimezone: "America/New_York", sourceName: "BEA",
    sourceUrl: "https://www.bea.gov/news/schedule/full",
    note: { ja: "個人所得・消費支出の発表に含まれます。総合・コアの前月比と前年比を確認します。", en: "Part of Personal Income and Outlays. Check headline and core monthly and annual changes." },
  })),
  {
    id: "mu-fq4-2026-call", ticker: "MU", kind: "earnings" as const, title: { ja: "MU 決算説明会（2026年度Q4）", en: "MU fiscal Q4 2026 earnings call" },
    startsAt: "2026-09-30T14:30:00-06:00", sourceTimezone: "America/Denver", sourceName: "Micron IR",
    sourceUrl: "https://investors.micron.com/news/press-release/2026/Micron-Technology-to-Report-Fiscal-Fourth-Quarter-Results-on-September-30-2026/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  // Official announcements read on Oct 15 from the company's own release or SEC filing (owner: all 37 roster companies belong in the calendar).
  {
    id: "msft-fq1-2027-call", afterClose: true, ticker: "MSFT", kind: "earnings" as const, title: { ja: "Microsoft 決算説明会（2027年度Q1）", en: "Microsoft fiscal Q1 2027 earnings call" },
    startsAt: "2026-10-28T14:30:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Microsoft IR",
    sourceUrl: "https://news.microsoft.com/source/2026/10/07/microsoft-announces-quarterly-earnings-release-date/",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "be-q3-2026-call", afterClose: true, ticker: "BE", kind: "earnings" as const, title: { ja: "Bloom Energy 決算説明会（2026年Q3）", en: "Bloom Energy Q3 2026 earnings call" },
    startsAt: "2026-10-22T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Bloom Energy IR",
    sourceUrl: "https://www.bloomenergy.com/news/bloom-energy-to-announce-third-quarter-2026-financial-results-on-october-22-2026/",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "tsla-q3-2026-webcast", afterClose: true, ticker: "TSLA", kind: "earnings" as const, title: { ja: "Tesla 決算説明会（2026年Q3）", en: "Tesla Q3 2026 results webcast" },
    startsAt: "2026-10-21T16:30:00-05:00", sourceTimezone: "America/Chicago", sourceName: "Tesla (SEC Form 8-K)",
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/0001318605/000162828026064366/exhibit991111111.htm",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "meta-q3-2026-call", afterClose: true, ticker: "META", kind: "earnings" as const, title: { ja: "Meta 決算説明会（2026年Q3）", en: "Meta Q3 2026 earnings call" },
    startsAt: "2026-10-21T13:30:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Meta IR (press release)",
    sourceUrl: "https://s21.q4cdn.com/399680738/files/doc_news/Meta-to-Announce-Third-Quarter-2026-Results-2026.pdf",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "now-q3-2026-call", afterClose: true, ticker: "NOW", kind: "earnings" as const, title: { ja: "ServiceNow 決算説明会（2026年Q3）", en: "ServiceNow Q3 2026 earnings call" },
    startsAt: "2026-10-28T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "ServiceNow IR (press release)",
    sourceUrl: "https://s205.q4cdn.com/916135447/files/doc_news/ServiceNow-to-Announce-Third-Quarter-2026-Financial-Results-on-October-28-2026.pdf",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "stx-fq1-2027-call", afterClose: true, ticker: "STX", kind: "earnings" as const, title: { ja: "Seagate 決算説明会（2027年度Q1）", en: "Seagate fiscal Q1 2027 earnings call" },
    startsAt: "2026-10-27T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Seagate Newsroom",
    sourceUrl: "https://www.seagate.com/gb/en/stories/articles/seagate-technology-to-report-fiscal-first-quarter-2027-financial-results-on-october-27-2026-pr/",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "intc-q3-2026-call", afterClose: true, ticker: "INTC", kind: "earnings" as const, title: { ja: "Intel 決算説明会（2026年Q3）", en: "Intel Q3 2026 earnings call" },
    startsAt: "2026-10-29T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Intel IR",
    sourceUrl: "https://www.intc.com/news-events/press-releases/detail/1782/intel-to-report-third-quarter-2026-financial-results",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "amzn-q3-2026-call", ticker: "AMZN", kind: "earnings" as const, title: { ja: "Amazon 決算説明会（2026年Q3）", en: "Amazon Q3 2026 earnings call" },
    startsAt: "2026-10-29T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Amazon",
    sourceUrl: "https://www.aboutamazon.com/md/news/company-news/amazon-earnings-q3-2026-report",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  {
    id: "skhy-3q26-call", ticker: "SKHY", kind: "earnings" as const, title: { ja: "SK hynix 決算説明会（2026年Q3）", en: "SK hynix 3Q26 earnings call" },
    startsAt: "2026-10-28T09:00:00+09:00", sourceTimezone: "Asia/Seoul", sourceName: "SK hynix (SEC Form 6-K)",
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/0002120882/000119312526420934/d413172d6k.htm",
    note: { ja: "説明会の開始予定（韓国時間）です。決算資料は同日にIRサイトへ掲載予定です。", en: "Scheduled call start (Seoul time). Materials are posted on the IR site the same day." },
  },
  {
    id: "amd-q3-2026-call", afterClose: true, ticker: "AMD", kind: "earnings" as const, title: { ja: "AMD 決算説明会（2026年Q3）", en: "AMD Q3 2026 earnings call" },
    startsAt: "2026-11-03T17:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "AMD IR",
    sourceUrl: "https://ir.amd.com/news-events/press-releases/detail/1300/amd-to-report-fiscal-third-quarter-2026-financial-results",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "anet-q3-2026-call", afterClose: true, ticker: "ANET", kind: "earnings" as const, title: { ja: "Arista 決算説明会（2026年Q3）", en: "Arista Q3 2026 earnings call" },
    startsAt: "2026-11-03T13:30:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Arista IR",
    sourceUrl: "https://www.arista.com/company/news/press-release/24817-pr-20261006",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "arm-fq2-2027-call", afterClose: true, ticker: "ARM", kind: "earnings" as const, title: { ja: "Arm 決算説明会（2027年度Q2）", en: "Arm fiscal Q2 2027 earnings call" },
    startsAt: "2026-11-04T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Arm Newsroom",
    sourceUrl: "https://newsroom.arm.com/news/arm-announces-earnings-release-date-for-second-quarter-fiscal-year-ending-2027",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "lite-fq1-2027-call", afterClose: true, ticker: "LITE", kind: "earnings" as const, title: { ja: "Lumentum 決算説明会（2027年度Q1）", en: "Lumentum fiscal Q1 2027 earnings webcast" },
    startsAt: "2026-11-05T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Lumentum IR",
    sourceUrl: "https://investor.lumentum.com/financial-news-releases/news-details/2026/Lumentum-Announces-Reporting-Date-for-Fiscal-First-Quarter-2027-Financial-Results/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "vst-q3-2026-call", ticker: "VST", kind: "earnings" as const, title: { ja: "Vistra 決算説明会（2026年Q3）", en: "Vistra Q3 2026 earnings call" },
    startsAt: "2026-11-06T10:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "Vistra IR",
    sourceUrl: "https://investor.vistracorp.com/2026-09-29-Vistra-to-Report-Third-Quarter-Results-on-Nov-6,-2026",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  {
    id: "nflx-q3-2026-release", ticker: "NFLX", kind: "earnings" as const, title: { ja: "Netflix 決算発表（2026年Q3）", en: "Netflix Q3 2026 results release" },
    startsAt: "2026-10-20T13:01:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Netflix IR",
    sourceUrl: "https://ir.netflix.net/investor-news-and-events/financial-releases/press-release-details/2026/Netflix-to-Announce-Third-Quarter-2026-Financial-Results/default.aspx",
    note: { ja: "公開は予定時刻の前後です。経営陣インタビューは44分後を予定しています。", en: "Approximate release time. The management interview is scheduled 44 minutes later." },
  },
  {
    id: "asml-q3-2026-release", ticker: "ASML", kind: "earnings" as const, title: { ja: "ASML 決算発表（2026年Q3）", en: "ASML Q3 2026 results release" },
    startsAt: "2026-10-14T07:00:00+02:00", sourceTimezone: "Europe/Amsterdam", sourceName: "ASML IR",
    sourceUrl: "https://investor.asml.com/quarterly-results",
    note: { ja: "公式IRが示す決算資料の公開予定時刻です。ウェブ掲載はその直後を予定しています。", en: "Official scheduled results release time; website publication is expected shortly afterward." },
  },
  {
    id: "asml-q3-2026-call", ticker: "ASML", kind: "earnings" as const, title: { ja: "ASML 決算説明会（2026年Q3）", en: "ASML Q3 2026 investor call" },
    startsAt: "2026-10-14T15:00:00+02:00", sourceTimezone: "Europe/Amsterdam", sourceName: "ASML IR",
    sourceUrl: "https://investor.asml.com/quarterly-results",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻とは別です。", en: "Scheduled investor call start, separate from the results release time." },
  },
  {
    id: "sndk-fq1-2027-call", ticker: "SNDK", kind: "earnings" as const, title: { ja: "Sandisk 決算説明会（2027年度Q1）", en: "Sandisk fiscal Q1 2027 earnings call" },
    startsAt: "2026-10-29T16:30:00-04:00", sourceTimezone: "America/New_York", sourceName: "Sandisk IR",
    sourceUrl: "https://investor.sandisk.com/news-events/events",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  {
    id: "tsm-q3-2026-call", ticker: "TSM", kind: "earnings" as const, title: { ja: "TSMC 決算説明会（2026年Q3）", en: "TSMC Q3 2026 earnings conference and call" },
    startsAt: "2026-10-15T14:00:00+08:00", sourceTimezone: "Asia/Taipei", sourceName: "TSMC IR",
    sourceUrl: "https://investor.tsmc.com/english/financial-calendar",
    note: { ja: "公式カレンダーに掲載された説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled conference start from the official calendar, not the publication time of the earnings release." },
  },
  {
    id: "lrcx-september-2026-call", ticker: "LRCX", kind: "earnings" as const, title: { ja: "Lam Research 決算説明会（2026年9月期）", en: "Lam Research September 2026 quarter earnings call" },
    startsAt: "2026-10-21T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Lam Research IR",
    sourceUrl: "https://investor.lamresearch.com/2026-09-30-Lam-Research-Corporation-Announces-September-Quarter-Financial-Conference-Call",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  {
    id: "klac-fq1-2027-call", ticker: "KLAC", kind: "earnings" as const, title: { ja: "KLA 決算説明会（2027年度Q1）", en: "KLA fiscal Q1 2027 earnings webcast" },
    startsAt: "2026-10-28T14:00:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "KLA IR",
    sourceUrl: "https://ir.kla.com/news-events/press-releases/detail/522/kla-announces-first-quarter-fiscal-year-2027-earnings-date",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled webcast start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "gev-q3-2026-webcast", ticker: "GEV", kind: "earnings" as const, title: { ja: "GE Vernova 決算説明会（2026年Q3）", en: "GE Vernova Q3 2026 earnings webcast" },
    startsAt: "2026-10-28T07:30:00-04:00", sourceTimezone: "America/New_York", sourceName: "GE Vernova IR",
    sourceUrl: "https://www.gevernova.com/investors/events/3rd-quarter-2026-earnings-webcast",
    note: { ja: "ウェブキャストの開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled webcast start, not the publication time of the earnings release." },
  },
  {
    id: "adbe-fq4-2026-call", ticker: "ADBE", kind: "earnings" as const, title: { ja: "Adobe 決算説明会（2026年度Q4・通期）", en: "Adobe fiscal Q4 and FY2026 earnings call" },
    startsAt: "2026-12-09T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Adobe IR",
    sourceUrl: "https://www.adobe.com/investor-relations/events-presentations.html",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  // Company-announced dates read on 2026-10-28 (owner: confirmed dates were missing). Only dates the company itself announced are listed.
  {
    id: "googl-q3-2026-call", afterClose: true, ticker: "GOOGL", kind: "earnings" as const, title: { ja: "Alphabet（Google）決算説明会（2026年Q3）", en: "Alphabet Q3 2026 earnings call" },
    startsAt: "2026-10-28T13:30:00-07:00", sourceTimezone: "America/Los_Angeles", sourceName: "Alphabet IR",
    sourceUrl: "https://abc.xyz/investor/events/event-details/",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "vrt-q3-2026-call", ticker: "VRT", kind: "earnings" as const, title: { ja: "Vertiv 決算説明会（2026年Q3）", en: "Vertiv Q3 2026 earnings call" },
    startsAt: "2026-10-28T11:00:00-04:00", sourceTimezone: "America/New_York", sourceName: "Vertiv (SEC Form 8-K)",
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/0001674101/000162828026067707/q32026exhibit991vrt10282026.htm",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場の開始前に公開されます。", en: "Scheduled call start. Results are released before the U.S. market opens that day." },
  },
  {
    id: "aapl-fq4-2026-call", afterClose: true, ticker: "AAPL", kind: "earnings" as const, title: { ja: "Apple 決算説明会（2026年度Q4）", en: "Apple fiscal Q4 2026 earnings call" },
    startsAt: "2026-11-02T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Apple Investor Relations",
    sourceUrl: "https://investor.apple.com/investor-relations/event-details/2026/FY-26-Fourth-Quarter-Results/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "pltr-q3-2026-webcast", afterClose: true, ticker: "PLTR", kind: "earnings" as const, title: { ja: "Palantir 決算説明会（2026年Q3）", en: "Palantir Q3 2026 earnings webcast" },
    startsAt: "2026-11-02T17:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "Palantir IR (press release)",
    sourceUrl: "https://investors.palantir.com/",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "alab-q3-2026-call", afterClose: true, ticker: "ALAB", kind: "earnings" as const, title: { ja: "Astera Labs 決算説明会（2026年Q3）", en: "Astera Labs Q3 2026 earnings call" },
    startsAt: "2026-11-03T16:30:00-05:00", sourceTimezone: "America/New_York", sourceName: "Astera Labs IR",
    sourceUrl: "https://ir.asteralabs.com/news-releases/news-release-details/astera-labs-announces-conference-call-review-third-quarter-2026",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "qcom-fq4-2026-call", afterClose: true, ticker: "QCOM", kind: "earnings" as const, title: { ja: "Qualcomm 決算説明会（2026年度Q4）", en: "Qualcomm fiscal Q4 2026 earnings call" },
    startsAt: "2026-11-04T13:45:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Qualcomm IR",
    sourceUrl: "https://investor.qualcomm.com/news-events/investor-events/events/event-details/2026/Q4-FY26-Earnings-Conference-Call-2026-zipgVlNz63/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "cohr-fq1-2027-call", afterClose: true, ticker: "COHR", kind: "earnings" as const, title: { ja: "Coherent 決算説明会（2027年度Q1）", en: "Coherent fiscal Q1 2027 earnings webcast" },
    startsAt: "2026-11-04T16:30:00-05:00", sourceTimezone: "America/New_York", sourceName: "Coherent (press release)",
    sourceUrl: "https://ir.coherent.com/news-events/financial-releases",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "ionq-q3-2026-call", afterClose: true, ticker: "IONQ", kind: "earnings" as const, title: { ja: "IonQ 決算説明会（2026年Q3）", en: "IonQ Q3 2026 earnings call" },
    startsAt: "2026-11-05T16:30:00-05:00", sourceTimezone: "America/New_York", sourceName: "IonQ IR",
    sourceUrl: "https://investors.ionq.com/events-and-presentations/events/event-details/2026/IonQ-Third-Quarter-2026-Earnings-Call/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "aaoi-q3-2026-call", afterClose: true, ticker: "AAOI", kind: "earnings" as const, title: { ja: "Applied Optoelectronics 決算説明会（2026年Q3）", en: "Applied Optoelectronics Q3 2026 earnings call" },
    startsAt: "2026-11-05T16:30:00-05:00", sourceTimezone: "America/New_York", sourceName: "Applied Optoelectronics IR",
    sourceUrl: "https://investors.ao-inc.com/news-events/press-releases",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "iren-fq1-2027-call", afterClose: true, ticker: "IREN", kind: "earnings" as const, title: { ja: "IREN 決算説明会（2027年度Q1）", en: "IREN fiscal Q1 2027 earnings call" },
    startsAt: "2026-11-05T17:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "IREN IR",
    sourceUrl: "https://iren.com/investors/news",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "ceg-q3-2026-call", ticker: "CEG", kind: "earnings" as const, title: { ja: "Constellation Energy 決算説明会（2026年Q3）", en: "Constellation Energy Q3 2026 earnings call" },
    startsAt: "2026-11-09T09:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "Constellation Energy IR",
    sourceUrl: "https://investors.constellationenergy.com/events/event-details/q3-2026-constellation-energy-corporation-earnings-conference-call",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  {
    id: "crwv-q3-2026-call", afterClose: true, ticker: "CRWV", kind: "earnings" as const, title: { ja: "CoreWeave 決算説明会（2026年Q3）", en: "CoreWeave Q3 2026 earnings call" },
    startsAt: "2026-11-10T17:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "CoreWeave IR",
    sourceUrl: "https://investors.coreweave.com/news/news-details/2026/CoreWeave-Announces-Date-of-Third-Quarter-2026-Financial-Results-and-Conference-Call/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "amat-fq4-2026-call", afterClose: true, ticker: "AMAT", kind: "earnings" as const, title: { ja: "Applied Materials 決算説明会（2026年度Q4）", en: "Applied Materials fiscal Q4 2026 earnings call" },
    startsAt: "2026-11-12T16:30:00-05:00", sourceTimezone: "America/New_York", sourceName: "Applied Materials IR",
    sourceUrl: "https://ir.appliedmaterials.com/news-releases/news-release-details/applied-materials-report-fourth-quarter-and-fiscal-2026-results",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  // NVIDIA's own announcement (checked 2026-10-31): results at about 1:20 p.m. PT, call at 2 p.m. PT on Nov 17.
  {
    id: "nvda-q3-fy2027-call", afterClose: true, ticker: "NVDA", kind: "earnings" as const, title: { ja: "NVIDIA 決算説明会（2027年度Q3）", en: "NVIDIA fiscal Q3 2027 earnings call" },
    startsAt: "2026-11-17T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "NVIDIA Newsroom",
    sourceUrl: "https://nvidianews.nvidia.com/news/nvidia-sets-conference-call-for-third-quarter-financial-results-6928873",
    note: { ja: "説明会の開始予定です。決算資料は同日の太平洋時間13:20ごろに公開される予定です。", en: "Scheduled call start. The results are due at about 1:20 p.m. PT that day." },
  },
  // Nebius's own notice (Oct 30, 2026): results on Thursday Nov 12 before the U.S. open, conference call at 8:00 a.m. ET (22:00 JST).
  {
    id: "nbis-q3-2026-call", ticker: "NBIS", kind: "earnings" as const, title: { ja: "Nebius 決算発表（2026年Q3）", en: "Nebius Q3 2026 results" },
    startsAt: "2026-11-12T08:00:00-05:00", sourceTimezone: "America/New_York", sourceName: "Nebius IR",
    sourceUrl: "https://nebius.com/newsroom/nebius-group-announces-date-of-third-quarter-2026-results-and-conference-call",
    note: { ja: "Nebiusの公式発表（10月30日）です。決算は米国市場の開始前に発表され、説明会は東部時間の午前8時（日本時間22時）に始まります。", en: "From Nebius's announcement (Oct 30): results are released before the U.S. market opens, and the call starts at 8:00 a.m. ET (22:00 JST)." },
  },
  // Official date notices read on 2026-11-09 (owner: Marvell reports on Dec 1; look for other companies that can be added).
  {
    id: "panw-fq1-2027-webcast", afterClose: true, ticker: "PANW", kind: "earnings" as const, title: { ja: "Palo Alto Networks 決算説明会（2027年度Q1）", en: "Palo Alto Networks fiscal Q1 2027 earnings webcast" },
    startsAt: "2026-11-18T13:30:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Palo Alto Networks (press release)",
    sourceUrl: "https://www.paloaltonetworks.com/company/press/2026/palo-alto-networks-to-announce-fiscal-first-quarter-2027-financial-results-on-wednesday--november-18--2026",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開される予定です。", en: "Scheduled webcast start. Results are due after the U.S. market closes that day." },
  },
  {
    id: "mrvl-fq3-2027-call", afterClose: true, ticker: "MRVL", kind: "earnings" as const, title: { ja: "Marvell 決算説明会（2027年度Q3）", en: "Marvell fiscal Q3 2027 earnings call" },
    startsAt: "2026-12-01T13:30:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Marvell IR (press release)",
    sourceUrl: "https://investor.marvell.com/news-events/press-releases/detail/1041/marvell-technology-inc-announces-conference-call-to-review-third-quarter-of-fiscal-year-2027-financial-results",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    // Moved (CrowdStrike's results release, SEC 8-K Ex. 99.1 of Nov 23, 2026): the call "originally scheduled for December 1, 2026,
    // has been cancelled and replaced with a conference call today, November 23, 2026 at 5:00 a.m. Pacific time" (Zscaler acquisition
    // announced the same day). Results came out before the U.S. market opened, so this is not an after-close row.
    id: "crwd-fq3-2027-call", ticker: "CRWD", kind: "earnings" as const, title: { ja: "CrowdStrike 決算説明会（2027年度Q3）", en: "CrowdStrike fiscal Q3 2027 earnings call" },
    startsAt: "2026-11-23T05:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "CrowdStrike (SEC Form 8-K)",
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/1535527/000153552726000035/crwd-20261123xex991.htm",
    note: { ja: "説明会の開始時刻です。当初の12月1日の予定は取り消され、11月23日に前倒しされました。決算資料は同日の米国市場の開始前に公開されました。", en: "Call start. The call first set for December 1 was cancelled and moved up to November 23; results were released before the U.S. market opened that day." },
  },
  {
    id: "snow-fq3-2027-call", afterClose: true, ticker: "SNOW", kind: "earnings" as const, title: { ja: "Snowflake 決算説明会（2027年度Q3）", en: "Snowflake fiscal Q3 2027 earnings call" },
    startsAt: "2026-12-02T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Snowflake (press release)",
    sourceUrl: "https://www.snowflake.com/en/news/press-releases/fy27-q3-earnings-date-announcement/",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  // Official date notices read on 2026-11-22 from each company's own investor feed.
  {
    id: "dell-fq3-2027-call", afterClose: true, ticker: "DELL", kind: "earnings" as const, title: { ja: "Dell 決算説明会（2027年度Q3）", en: "Dell Technologies fiscal Q3 2027 earnings call" },
    startsAt: "2026-11-24T15:30:00-06:00", sourceTimezone: "America/Chicago", sourceName: "Dell Technologies IR (press release)",
    sourceUrl: "https://investors.delltechnologies.com/news-events/press-releases/detail/1661/dell-technologies-to-hold-conference-call-nov-24-to-discuss-third-quarter-fiscal-2027-financial-results",
    note: { ja: "説明会は米中部時間15:30に始まる予定です。決算資料は説明会の前に公開される予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start (3:30 p.m. CST). Results are released before the call, but no exact publication time was announced." },
  },
  {
    id: "crdo-fq2-2027-call", afterClose: true, ticker: "CRDO", kind: "earnings" as const, title: { ja: "Credo 決算説明会（2027年度Q2）", en: "Credo fiscal Q2 2027 earnings call" },
    startsAt: "2026-12-01T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Credo IR (press release)",
    sourceUrl: "https://investors.credosemi.com/news-events/news/news-details/2026/Credo-Schedules-Second-Quarter-Fiscal-Year-2027-Financial-Results-Conference-Call/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  // Official date notices read on 2026-11-26 (owner, 11/26: the stock cards showed "—" for 次回決算 although these dates were announced;
  // the provider's earnings list carries no future dates, so the reviewed calendar is where an announced date comes from).
  {
    id: "avgo-fq4-2026-call", afterClose: true, ticker: "AVGO", kind: "earnings" as const, title: { ja: "Broadcom 決算説明会（2026年度Q4）", en: "Broadcom fiscal Q4 2026 earnings call" },
    startsAt: "2026-12-09T14:00:00-08:00", sourceTimezone: "America/Los_Angeles", sourceName: "Broadcom IR (press release)",
    sourceUrl: "https://investors.broadcom.com/news-releases/news-release-details/broadcom-inc-announce-fourth-quarter-and-fiscal-year-2026",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  {
    id: "mu-fq1-2027-call", ticker: "MU", kind: "earnings" as const, title: { ja: "MU 決算説明会（2027年度Q1）", en: "MU fiscal Q1 2027 earnings call" },
    startsAt: "2026-12-17T14:30:00-07:00", sourceTimezone: "America/Denver", sourceName: "Micron IR",
    sourceUrl: "https://investors.micron.com/news/press-release/2026/Micron-Technology-to-Report-Fiscal-First-Quarter-Results-on-December-17-2026/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled call start, not the publication time of the earnings release." },
  },
  // Weekly review 2026-12-14: Oracle's own release of Dec 7 (investor.oracle.com) sets fiscal Q2 2027 results for Monday, December 14,
  // after the market close, with the call at 4:00 p.m. Central Time.
  {
    id: "orcl-fq2-2027-call", afterClose: true, ticker: "ORCL", kind: "earnings" as const, title: { ja: "Oracle 決算説明会（2027年度Q2）", en: "Oracle fiscal Q2 2027 earnings call" },
    startsAt: "2026-12-14T16:00:00-06:00", sourceTimezone: "America/Chicago", sourceName: "Oracle IR (press release)",
    sourceUrl: "https://investor.oracle.com/investor-news/news-details/2026/Oracle-Sets-the-Date-for-its-Second-Quarter-Fiscal-Year-2027-Earnings-Announcement/default.aspx",
    note: { ja: "説明会の開始予定です。決算資料は同日の米国市場終了後に公開予定ですが、正確な公開時刻は公表されていません。", en: "Scheduled call start. Results are due after the U.S. market closes that day, but no exact publication time was announced." },
  },
  // Weekly review 2026-12-07 (webcast time read again 2026-12-14): GE Vernova's own investor events page lists the Q4 2026 webcast (the release time is not stated there).
  {
    id: "gev-q4-2026-webcast", ticker: "GEV", kind: "earnings" as const, title: { ja: "GE Vernova 決算説明会（2026年Q4）", en: "GE Vernova Q4 2026 earnings webcast" },
    startsAt: "2027-01-27T07:30:00-05:00", sourceTimezone: "America/New_York", sourceName: "GE Vernova IR",
    sourceUrl: "https://www.gevernova.com/investors/events/4th-quarter-2026-earnings-webcast",
    note: { ja: "ウェブキャストの開始予定です。決算資料の公開時刻を示すものではありません。", en: "Scheduled webcast start, not the publication time of the earnings release." },
  },
  {
    id: "fomc-2026-10-28", kind: "economic" as const, title: { ja: "FOMC 声明発表（会合最終日）", en: "FOMC statement (final day of meeting)" },
    startsAt: "2026-10-28T14:00:00-04:00", sourceTimezone: "America/New_York", sourceName: "Federal Reserve",
    sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
    note: { ja: "声明の公表は米東部時間14:00の予定です。議長会見はその後に行われます。", en: "The statement is scheduled for 2:00 p.m. ET; the chair's press conference follows." },
  },
].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

export function calendarDateKey(startsAt: string, timezone = "Asia/Tokyo") {
  const parts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(startsAt));
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}
export function selectCalendarEvents(events: CalendarEvent[], kind: "all" | CalendarEvent["kind"], period: string, now: number, timezone = "Asia/Tokyo") {
  return events.filter((event) => (kind === "all" || event.kind === kind) && (period === "today-upcoming" ? calendarDateKey(event.startsAt, timezone) >= calendarDateKey(new Date(now).toISOString(), timezone) : period === "upcoming" ? Date.parse(event.startsAt) >= now : calendarDateKey(event.startsAt, timezone).startsWith(period)));
}

/** One quarter written either way, for matching a calendar row with a stored result: "Q3 FY2027", "Q3 FY27", "Q2 FYE27" -> "Q3-2027"
 * (the stored results' `period`), and a calendar id's "-fq3-2027-" / "-q3-fy2027-" / "-q3-2026-" -> "Q3-2027" / "Q3-2026". A company writes its
 * quarters one way throughout, so the fiscal marker is left out. */
export function earningsPeriodKey(period: string): string | null {
  const match = /\bQ([1-4])\s*(?:FYE?\s*)?(\d{4}|\d{2})\b/i.exec(period);
  return match ? `Q${match[1]}-${match[2].length === 2 ? `20${match[2]}` : match[2]}` : null;
}
export function calendarPeriodKey(event: { id: string; kind: CalendarEvent["kind"] }): string | null {
  const match = event.kind === "earnings" ? /-f?q([1-4])-(?:fy)?(\d{4})-/.exec(event.id) : null;
  return match ? `Q${match[1]}-${match[2]}` : null;
}
/** A posted result the agenda leaves out: `ticker` is the company (or "econ:<indicator>"), `period` the stored quarter, when known. */
export type ReportedRow = { ticker: string; at: number; period?: string | null };
/** Whether a calendar row's result is already posted, so the row is no longer upcoming (owner, Oct 15): the same company or indicator
 * within 36 hours of the row, or (Nov 29: CrowdStrike moved its Dec 1 call to Nov 23, and the Dec 1 row stayed listed after the
 * result was stored) a stored result of the same company and the same fiscal quarter, whenever it came out. */
export function resultPosted(event: { id: string; kind: CalendarEvent["kind"]; ticker?: string; startsAt?: string; date?: string }, reported: ReportedRow[]): boolean {
  const key = event.ticker ?? (event.kind === "economic" ? `econ:${/^[a-z]+/.exec(event.id)?.[0]}` : undefined);
  if (!key) return false;
  const at = event.startsAt ? Date.parse(event.startsAt) : NaN;
  const period = calendarPeriodKey(event);
  return reported.some(row => row.ticker === key && ((Number.isFinite(at) && Math.abs(row.at - at) <= 36 * 3_600_000)
    || (!!period && !!row.period && earningsPeriodKey(row.period) === period)));
}

// Date-only announcements must never be turned into fictitious midnight timestamps.
export const dateOnlyEvents: DateOnlyCalendarEvent[] = [
  {
    id: "klac-fq1-2027-results", kind: "earnings", ticker: "KLAC", date: "2026-10-28", sourceTimezone: "America/Los_Angeles",
    title: { ja: "KLA 決算発表（2027年度Q1）", en: "KLA fiscal Q1 2027 results" }, sourceName: "KLA IR",
    sourceUrl: "https://ir.kla.com/news-events/press-releases/detail/522/kla-announces-first-quarter-fiscal-year-2027-earnings-date", checkedOn: "2026-10-01",
    note: { ja: "米国市場終了後の公開予定です。公式発表に正確な公開時刻がないため、日付のみ掲載しています。", en: "Due after the U.S. market closes. Only the date is shown because the announcement does not give an exact publication time." },
  },
  {
    // Election Day is fixed by law: the Tuesday after the first Monday in November (2026: November 3).
    id: "us-midterm-2026-11-03", kind: "economic", date: "2026-11-03", sourceTimezone: "America/New_York",
    title: { ja: "米国中間選挙（投開票日）", en: "U.S. midterm elections (Election Day)" }, sourceName: "USA.gov",
    sourceUrl: "https://www.usa.gov/election-day", checkedOn: "2026-11-04",
    note: { ja: "連邦議会（下院の全議席と上院の一部）などの選挙日です。投票の締め切りと開票の時刻は州ごとに異なるため、日付のみ掲載しています。結果は日本時間の翌日以降に出そろいます。", en: "Election day for Congress (all House seats and part of the Senate) and other offices. Poll-closing and counting times differ by state, so only the date is shown." },
  },
  // Final days from the Fed's calendar (federalreserve.gov/monetarypolicy/fomccalendars.htm, last updated Nov 18, read 2026-11-28):
  // December 8-9, 2026, then January 26-27 and March 16-17, 2027 (2027 has seven meetings; read again 2026-12-02, 2026-12-07 and 2026-12-14 for the January meeting).
  // These dates must match fomcMeetings in scripts/research/indicator_sources.json, which the statement reader follows.
  ...["2026-12-09", "2027-01-27", "2027-03-17"].map((date): DateOnlyCalendarEvent => ({
    id: `fomc-${date}`, kind: "economic", date, sourceTimezone: "America/New_York",
    title: { ja: "FOMC会合 最終日", en: "FOMC meeting final day" }, sourceName: "Federal Reserve",
    sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm", checkedOn: calendarReviewedOn,
    note: { ja: "公式会合予定で確認できる日付のみを掲載しています。政策発表・会見の時刻は未公表です。", en: "Only the official meeting date is shown. Policy announcement and press-conference times have not been published." },
  })),
];
/** audit-fixes-1208 B2: the FOMC statement always comes at 14:00 ET on the meeting's final day, so the calendar lists each meeting above
 * as a timed row at that moment (12/10 04:00 JST for the Dec 9 meeting) instead of a 「時刻未定」 date-only row. Same ids, so a posted result
 * still removes the row. The date-only entries stay for the monitor's statement watch (release-schedule.ts). */
function fomcStatementAt(date: string): string {
  for (const offset of ["-04:00", "-05:00"]) {
    const candidate = `${date}T14:00:00${offset}`;
    const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hour12: false }).format(new Date(candidate));
    if (hour === "14") return candidate;
  }
  throw new Error("fomc-time-unresolved");
}
export const fomcStatementEvents: CalendarEvent[] = dateOnlyEvents.filter((event) => event.id.startsWith("fomc-")).map((event) => ({
  id: event.id, kind: "economic", title: { ja: "FOMC 声明発表（会合最終日）", en: "FOMC statement (final day of meeting)" },
  startsAt: fomcStatementAt(event.date), sourceTimezone: "America/New_York", sourceName: event.sourceName, sourceUrl: event.sourceUrl,
  note: { ja: "声明の公表は米東部時間14:00の予定です。議長会見はその後に行われます。", en: "The statement is scheduled for 2:00 p.m. ET; the chair's press conference follows." },
}));
/** The calendar page's lists: the timed rows with the FOMC statements, and the date-only rows without them. */
export const calendarShownEvents: CalendarEvent[] = [...calendarEvents, ...fomcStatementEvents].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
export const dateOnlyShownEvents = dateOnlyEvents.filter((event) => !event.id.startsWith("fomc-"));
export const dateOnlyEarnings = dateOnlyEvents.filter((event) => event.kind === "earnings");
export function selectDateOnlyEvents(events: DateOnlyCalendarEvent[], kind: "all" | CalendarEvent["kind"], period: string, now: number) {
  return events.filter((event) => (kind === "all" || event.kind === kind) && ((period === "upcoming" || period === "today-upcoming")
    ? event.date >= calendarDateKey(new Date(now).toISOString(), event.sourceTimezone)
    : event.date.startsWith(period)));
}
export function selectDateOnlyEarnings(period: string, now: number) {
  return selectDateOnlyEvents(dateOnlyEarnings, "earnings", period, now);
}

// Confirmed official results, separate from scheduled future events. A fallback only: the monitor keeps every indicator result in
// event_results for good (scripts/research/economic_archive.py, /api/research/economic-results), and a stored result of the same id
// replaces the row here. These rows cover the releases from before that store began (2026-11-28) and a monitor that cannot be reached.
export const economicResults = [{
  // Voting was Nov 3 (U.S.); the calls came on the night of Nov 3 Eastern, i.e. the afternoon of Nov 4 in Japan. Seat counts differed between sources, so no number is shown.
  id: "us-midterm-2026-11-03", title: { ja: "米国中間選挙（現地11月3日投票・日本時間4日に結果）", en: "U.S. midterm elections (voting Nov 3; results the night of Nov 3 ET)" },
  sourceName: "CBS News・NBC News ほか(報道)", sourceNameEn: "CBS News, NBC News and others (reports)", releasedAt: "2026-11-03T23:30:00-05:00",
  result: { ja: "民主党が下院・上院とも多数を獲得（主要メディアが当確を報道）", en: "Democrats win control of both the House and the Senate (called by major outlets)" },
  detail: { ja: "CBS、NBC、ワシントン・ポストなど主要メディアが、現地11月3日の夜に当確を報じました。議席数は報道ごとに違い、集計は続いています。各州の公式な認定は数週間かかるため、最終の議席数は今後変わる可能性があります。", en: "CBS, NBC, The Washington Post and other major outlets called both chambers on the night of November 3 (U.S. local). Seat counts differ between reports and counting continues. States certify their results over the following weeks, so final seat counts may still change." },
  sourceUrl: "https://www.cbsnews.com/live-updates/election-day-2026-midterms/",
  verifiedOn: "2026-11-04",
}, {
  id: "fomc-2026-10", title: { ja: "FOMC 政策金利の発表（10月会合）", en: "FOMC rate decision (October 2026)" },
  sourceName: "Federal Reserve", releasedAt: "2026-10-28T14:00:00-04:00",
  result: { ja: "政策金利（誘導目標レンジ3.75〜4.00%）を据え置き。採決は10対2", en: "Target range held at 3.75%-4.00%; vote 10-2" },
  detail: { ja: "クック理事とハマック・クリーブランド連銀総裁が、0.25ポイントの利上げを主張して反対。声明は「インフレ率は高止まりしている」と指摘。ウォーシュ議長は会見で、2027年から会合の回数を減らすと表明。金利・採決・反対意見は11月28日にFRBの声明原文と照合済み。会合回数の変更は会見での発言です。",
    en: "Governor Cook and Cleveland Fed President Hammack dissented, preferring a quarter-point hike. The statement says inflation remains elevated. Chair Warsh said the number of meetings will be reduced from 2027. The rate, the vote and the dissents were checked against the Federal Reserve's statement (2026-11-28); the meeting change was said at the press conference." },
  sourceUrl: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm",
  verifiedOn: "2026-11-28",
}, {
  // Checked on Dec 2 against ADP's own release on PR Newswire (+76,000; October revised from 86,000 to 67,000). The automatic reader had no
  // watch for this release; it replaces this row (same id) once it reads the same figure.
  id: "adp-2026-11", title: { ja: "ADP雇用統計（11月）", en: "ADP employment report (November)" },
  sourceName: "ADP", releasedAt: "2026-12-02T08:15:00-05:00",
  result: { ja: "民間の雇用者数 +76,000人", en: "Private-sector employment +76,000" },
  detail: { ja: "ADPの発表（PR Newswire）で、11月の民間の雇用者数の変化は+76,000人でした。10月分は+86,000人から+67,000人に修正されました。", en: "ADP's release (PR Newswire) shows private-sector employment up 76,000 in November; October was revised from 86,000 to 67,000." },
  sourceUrl: "https://www.prnewswire.com/news-releases/adp-national-employment-report-private-sector-employment-increased-by-76-000-jobs-in-november-302955374.html",
  verifiedOn: "2026-12-02",
}, {
  // Dec 6 (owner): ISM's services PMI had no reader before this day, so the November report (Dec 3) was never stored. Checked against
  // ISM's own release on PR Newswire (55.8; October's figure 54.5). The automatic reader replaces this row (same id) when it reads it.
  id: "ismsvc-2026-12", title: { ja: "ISM非製造業景況指数（11月）", en: "ISM services PMI (November)" },
  sourceName: "ISM", releasedAt: "2026-12-03T10:00:00-05:00",
  result: { ja: "非製造業景況指数 55.8（50が拡大と縮小の境目）", en: "Services PMI 55.8 (50 separates expansion from contraction)" },
  detail: { ja: "ISMの発表（PR Newswire）で、11月の非製造業景況指数は55.8でした。10月の54.5から1.3ポイント上昇しました。", en: "ISM's release (PR Newswire) shows the Services PMI at 55.8 in November, up 1.3 points from October's 54.5." },
  sourceUrl: "https://www.prnewswire.com/news-releases/services-pmi-at-55-8-november-2026-ism-services-pmi-report-302955892.html",
  verifiedOn: "2026-12-06",
}, {
  // Confirmed on the night of Nov 4 (ADP's own release on PR Newswire, CNBC and others all give +86,000). The automatic reader replaces this row (same id) when it has the same figure from the sources.
  id: "adp-2026-10", title: { ja: "ADP雇用統計（10月）", en: "ADP employment report (October)" },
  sourceName: "ADP", releasedAt: "2026-11-04T08:15:00-05:00",
  result: { ja: "民間の雇用者数 +86,000人", en: "Private-sector employment +86,000" },
  detail: { ja: "ADPの発表（PR Newswire）で、10月の民間の雇用者数の変化は+86,000人でした。CNBCなどの報道も、同じ数字を伝えています。", en: "ADP's release (PR Newswire) shows private-sector employment up 86,000 in October; CNBC and other outlets report the same figure." },
  sourceUrl: "https://www.prnewswire.com/news-releases/adp-national-employment-report-private-sector-employment-increased-by-86-000-jobs-in-october-302929216.html",
  verifiedOn: "2026-11-04",
}, {
  id: "jobs-2026-09", title: { ja: "米国雇用統計（9月）", en: "U.S. employment report (September 2026)" },
  sourceName: "BLS", releasedAt: "2026-10-02T08:30:00-04:00",
  result: { ja: "非農業部門雇用者数 +29,000人／失業率 4.2%", en: "Nonfarm payrolls +29,000; unemployment rate 4.2%" },
  detail: { ja: "平均時給：前月比+0.1%・前年比+3.0%。雇用者数修正：7月 +21,000人→-10,000人、8月 +162,000人→+133,000人。2か月合計で60,000人の下方修正。BLS公式本文と照合して掲載。", en: "Average hourly earnings: +0.1% MoM and +3.0% YoY. Payroll revisions: July +21,000 to -10,000; August +162,000 to +133,000. Combined downward revision: 60,000. Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/empsit_10022026.htm",
  verifiedOn: "2026-10-02",
}, {
  id: "adp-2026-09", title: { ja: "ADP雇用統計（9月）", en: "ADP employment report (September)" },
  sourceName: "ADP",
  releasedAt: "2026-09-30T08:15:00-04:00",
  result: { ja: "民間雇用 +9万人", en: "Private employment +90,000" },
  detail: { ja: "基本給は前年比3.2%増。", en: "Base pay rose 3.2% year over year." },
  sourceUrl: "https://mediacenter.adp.com/2026-09-30-ADP-National-Employment-Report-Private-Sector-Employment-Increased-by-90,000-Jobs-in-September",
  verifiedOn: "2026-09-30",
}, {
  // Dec 6: the monitor's BLS reader failed on this release's wording ("was essentially unchanged in November (-6,000)") and stored
  // nothing. The row the calendar showed came from a result post (flash:7036), which the feed keeps for 24 hours only, so it went
  // away on Dec 5. Checked against BLS's release; a stored result of the same id replaces it.
  id: "jobs-2026-11", title: { ja: "米国雇用統計（11月）", en: "U.S. employment report (November 2026)" },
  sourceName: "BLS", releasedAt: "2026-12-04T08:30:00-05:00",
  result: { ja: "非農業部門雇用者数 -6,000人／失業率 4.0%", en: "Nonfarm payrolls -6,000; unemployment rate 4.0%" },
  detail: { ja: "平均時給：前月比+0.2%・前年比+3.0%。雇用者数修正：9月 +60,000人→+3,000人、10月は21,000人の下方修正。2か月合計で78,000人の下方修正。BLS公式本文と照合して掲載。", en: "Average hourly earnings: +0.2% MoM and +3.0% YoY. Payroll revisions: September +60,000 to +3,000; October revised down by 21,000. Combined downward revision: 78,000. Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/empsit_12042026.htm",
  verifiedOn: "2026-12-06",
}, {
  // Read from BLS's release (2026-11-28); a stored result of the same id replaces it.
  id: "jobs-2026-10", title: { ja: "米国雇用統計（10月）", en: "U.S. employment report (October 2026)" },
  sourceName: "BLS", releasedAt: "2026-11-06T08:30:00-05:00",
  result: { ja: "非農業部門雇用者数 +165,000人／失業率 4.1%", en: "Nonfarm payrolls +165,000; unemployment rate 4.1%" },
  detail: { ja: "平均時給：前月比+0.4%・前年比+3.1%。雇用者数修正：8月 +133,000人→+186,000人、9月 +29,000人→+60,000人。2か月合計で84,000人の上方修正。BLS公式本文と照合して掲載。", en: "Average hourly earnings: +0.4% MoM and +3.1% YoY. Payroll revisions: August +133,000 to +186,000; September +29,000 to +60,000. Combined upward revision: 84,000. Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/empsit_11062026.htm",
  verifiedOn: "2026-11-28",
}, {
  // BLS could not publish 12-month changes for October 2026: no October 2025 data was collected during the 2025 lapse in appropriations.
  id: "cpi-2026-10", title: { ja: "米国CPI（消費者物価指数）（10月）", en: "U.S. Consumer Price Index (2026-10)" },
  sourceName: "BLS", releasedAt: "2026-11-10T08:30:00-05:00",
  result: { ja: "総合 前月比+0.4%／コア 前月比+0.3%", en: "Headline +0.4% MoM; core +0.3% MoM" },
  detail: { ja: "2025年10月のデータが政府閉鎖で集計されなかったため、前年比は公表されていません。BLS公式本文と照合して掲載。", en: "No 12-month change was published (October 2025 data were not collected during the 2025 lapse in appropriations). Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/cpi_11102026.htm",
  verifiedOn: "2026-11-28",
}, {
  id: "cpi-2026-09", title: { ja: "米国CPI（消費者物価指数）（9月）", en: "U.S. Consumer Price Index (2026-09)" },
  sourceName: "BLS", releasedAt: "2026-10-14T08:30:00-04:00",
  result: { ja: "総合 前月比+0.6%・前年比+3.7%／コア 前月比+0.3%・前年比+2.6%", en: "Headline +0.6% MoM, +3.7% YoY; core +0.3% MoM, +2.6% YoY" },
  detail: { ja: "BLS公式本文と照合して掲載。", en: "Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/cpi_10142026.htm",
  verifiedOn: "2026-11-28",
}, {
  id: "ppi-2026-10", title: { ja: "米国PPI（生産者物価指数）（10月）", en: "U.S. Producer Price Index (2026-10)" },
  sourceName: "BLS", releasedAt: "2026-11-13T08:30:00-05:00",
  result: { ja: "最終需要 前月比+0.3%・前年比+6.5%／コア 前月比+0.5%・前年比+4.9%", en: "Final demand +0.3% MoM, +6.5% YoY; core +0.5% MoM, +4.9% YoY" },
  detail: { ja: "コアは食品・エネルギー・貿易サービスを除く最終需要。9月は+1.3%から+1.4%に改定。BLS公式本文と照合して掲載。", en: "Core is final demand less foods, energy, and trade services. September was revised from +1.3% to +1.4%. Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/ppi_11132026.htm",
  verifiedOn: "2026-11-28",
}, {
  id: "ppi-2026-09", title: { ja: "米国PPI（生産者物価指数）（9月）", en: "U.S. Producer Price Index (2026-09)" },
  sourceName: "BLS", releasedAt: "2026-10-15T08:30:00-04:00",
  result: { ja: "最終需要 前月比+1.3%・前年比+6.3%／コア 前月比+0.5%・前年比+5.0%", en: "Final demand +1.3% MoM, +6.3% YoY; core +0.5% MoM, +5.0% YoY" },
  detail: { ja: "コアは食品・エネルギー・貿易サービスを除く最終需要。BLS公式本文と照合して掲載。", en: "Core is final demand less foods, energy, and trade services. Checked against the official BLS release." },
  sourceUrl: "https://www.bls.gov/news.release/archives/ppi_10152026.htm",
  verifiedOn: "2026-11-28",
}, {
  id: "pce-2026-09", title: { ja: "米国PCE物価指数（9月）", en: "U.S. PCE price index (September)" },
  sourceName: "BEA", releasedAt: "2026-10-29T08:30:00-04:00",
  result: { ja: "総合：前月比+0.5%・前年比+3.6%", en: "Headline: +0.5% month over month; +3.6% year over year" },
  detail: { ja: "コア（食品・エネルギー除く）：前月比+0.3%・前年比+3.1%。BEA公式発表を確認して掲載。", en: "Core (excluding food and energy): +0.3% month over month; +3.1% year over year. Checked against the official BEA release." },
  sourceUrl: "https://www.bea.gov/news/2026/personal-income-and-outlays-september-2026",
  verifiedOn: "2026-11-28",
}, {
  // The same id as the GDP reader's (scripts/research/indicator_results.py), which replaces this row once it stores the estimate.
  id: "gdp-2026-q3-second", title: { ja: "米国GDP（7〜9月期・改定値）", en: "U.S. GDP (Q3 2026, second estimate)" },
  sourceName: "BEA", releasedAt: "2026-11-25T08:30:00-05:00",
  result: { ja: "実質GDP 前期比年率+4.3%", en: "Real GDP +4.3% annualized" },
  detail: { ja: "速報値の+3.4%から0.9ポイントの上方修正。BEA公式発表を確認して掲載。", en: "Revised up 0.9 percentage point from the advance estimate (+3.4%). Checked against the official BEA release." },
  sourceUrl: "https://www.bea.gov/news/2026/gdp-second-estimate-and-corporate-profits-3rd-quarter-2026",
  verifiedOn: "2026-11-28",
}, {
  id: "pce-2026-08", title: { ja: "米国PCE物価指数（8月）", en: "U.S. PCE price index (August)" },
  sourceName: "BEA", releasedAt: "2026-09-30T08:30:00-04:00",
  result: { ja: "総合：前月比+0.3%・前年比+3.4%", en: "Headline: +0.3% month over month; +3.4% year over year" },
  detail: { ja: "コア（食品・エネルギー除く）：前月比+0.2%・前年比+3.0%。BEA公式発表を確認して掲載。", en: "Core (excluding food and energy): +0.2% month over month; +3.0% year over year. Checked against the official BEA release." },
  sourceUrl: "https://www.bea.gov/news/2026/personal-income-and-outlays-august-2026",
  verifiedOn: "2026-09-30",
}];

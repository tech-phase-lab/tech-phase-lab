/** Opinion takes, rumour round-ups, consumer-hardware leak pieces and feature stories are not news events (owner, Dec 9: 速報 showed
 * 「ジェンセン・フアン氏の『スーパーパワー』はエヌビディアにとって『スーパーウィークネス』でもある：ディープウォーター」 (a Deepwater commentary),
 * 「AMD Zen 6デスクトップ：Ryzen 10000に関するこれまでの全情報」 (Notebookcheck's "everything we know so far") and
 * 「AIドラマーアンソロピックの新規株式公開とジェンセン・フアンのエヌビディア物語」 (Fair Observer's "AI Drama — … NVIDIA Saga")). Matched on the
 * English title:
 * - commentators' takes (Deepwater / Gene Munster, Jim Cramer) and opinion, column, editorial and op-ed labels;
 * - "everything we know", rumour and leak round-ups, "release date, price, specs";
 * - leaks, benchmarks and specs of consumer PC chips and graphics cards (Ryzen, Radeon, GeForce, Core Ultra, Zen 6 …), unless the headline
 *   is about a delay, a cancellation, a shortage, a price change, tariffs, export rules or a lawsuit;
 * - narrative features ("saga", "the story of", "inside the rise of", "AI drama", "superpower / kryptonite / Achilles' heel", "the robot
 *   revolution is just beginning", "was never going to");
 * - first-person reviews ("I tried", "listened to my", "hands-on with") and Seeking Alpha contributor titles ("CoreWeave: The Worst Of The
 *   Neoclouds (NASDAQ:CRWV)").
 * Like MARKETING_SHOWCASE these drop a headline only when it reports no concrete event (CONCRETE_EVENT in wire-stories.ts), so results,
 * guidance, deals, launches and rating or target changes are kept. FEATURE_STORY_EN is FEATURE_STORY_EN in scripts/research/company_wire.py,
 * which drops such headlines before translation; keep the two in step (a test compares them). */
export const FEATURE_STORY_EN = new RegExp([
  String.raw`\bDeepwater(?: Asset Management|.s (?:Gene )?Munster)\b|[:|–—-]\s*Deepwater\s*$|\bGene Munster\b|\bJim Cramer\b|\bCramer(?:.s)? (?:says|thinks|likes|picks|on)\b|\bMad Money\b`,
  String.raw`|^\s*(?:column|editorial|op-ed|perspective|viewpoint|guest (?:column|post|essay)|my view)\s*[:|–—-]|[:|–—-]\s*(?:opinion|column|commentary|editorial|op-ed|analysis)\s*$|\bop-ed\b|\bguest (?:column|essay)\b`,
  String.raw`|\b(?:everything|all) (?:we|you) (?:know|need to know)\b|\bwhat we know so far about\b`,
  String.raw`|\brumou?r(?:s|ed)? (?:round-?up|mill|recap|wrap)\b|\b(?:leaks?|specs?) (?:round-?up|recap)\b|\bround-?up of (?:the )?(?:latest )?(?:leaks|rumou?rs)\b`,
  String.raw`|\brelease date,? (?:price|specs|pricing)\b|\bprice,? (?:specs|release date),? (?:and|&)\b`,
  String.raw`|^(?!.*\b(?:delay(?:s|ed)?|cancel(?:s|led|ed)?|shortages?|tariffs?|bans?|recalls?|exports?|lawsuits?|sues|antitrust|price (?:hikes?|increases?|cuts?))\b)`,
  String.raw`.*(?:\b(?:Ryzen|Radeon|GeForce|RTX ?\d{4}|RX ?\d{4}|Core Ultra|Arc [AB]\d{3}|Zen ?\d+|Nova Lake|Arrow Lake|Panther Lake|Lunar Lake|Strix (?:Halo|Point)|Medusa (?:Point|Ridge|Halo)|Navi ?\d+|Threadripper)\b`,
  String.raw`.{0,120}\b(?:leaks?|leaked|rumou?rs?|rumou?red|spotted|tipped|benchmarks?|benchmarked|Geekbench|PassMark|Cinebench|3DMark|specs?|specifications|surfaces?|everything we know)\b`,
  String.raw`|\b(?:leaks?|leaked|rumou?red|spotted|benchmarks?|benchmarked|Geekbench|PassMark|Cinebench|3DMark)\b.{0,120}`,
  String.raw`\b(?:Ryzen|Radeon|GeForce|RTX ?\d{4}|RX ?\d{4}|Core Ultra|Arc [AB]\d{3}|Zen ?\d+|Nova Lake|Arrow Lake|Panther Lake|Lunar Lake|Strix (?:Halo|Point)|Medusa (?:Point|Ridge|Halo)|Navi ?\d+|Threadripper)\b)`,
  String.raw`|\bsaga\b|\b(?:the )?(?:inside |untold |real |full |improbable |remarkable |unlikely |secret )?story (?:of|behind)\b|\binside the (?:rise|fall|making|mind|world|battle|race|culture|saga|quest)\b|\brise and fall\b`,
  String.raw`|\b(?:AI|boardroom|corporate|courtroom|succession|IPO|merger|leadership|tech|Silicon Valley) drama\b|\bdrama\s*[:|–—]`,
  String.raw`|\b(?:super ?powers?|super ?weakness(?:es)?|kryptonite|achilles.? heel)\b|\b(?:revolution|boom|era|reckoning) is (?:just )?(?:beginning|getting started|here|coming|over)\b|\bwas never going to\b`,
  String.raw`|\bI (?:tried|tested|spent|wore|lived with)\b|\blistened to my\b|\bhands-on (?:with|review)\b|\bfirst (?:look|impressions)\s*[:|–—-]|^\s*review\s*[:|]|[:|–—-]\s*review\s*$`,
  String.raw`|^[^:]{2,80}:\s[^:]{3,120}\((?:NASDAQ|NYSE|NYSEARCA|NYSEAMERICAN|AMEX|OTC[A-Z]*)\s*:\s*[A-Z.]{1,8}\)\s*$`,
].join(""), "i");
/** The same pieces as they were translated (judged only when the English title reports no concrete event). */
export const FEATURE_STORY_JA = /これまでの全情報|(?:これまでに|現時点で)(?:分かって|わかって|判明して)いる(?:こと|すべて|全て)|知っておくべき(?:すべて|全て)|(?:噂|うわさ|リーク(?:情報)?)(?:の)?まとめ|サーガ|物語|(?:AI|ＡＩ)ドラマ|スーパーウィークネス|アキレス腱|ディープウォーター|ジム・クレイマー/;

/** The name a 「出典」 link shows. Some relationship sources carry the reviewer's English check memo in their label ("Garmin official
 * product / disclosure / listing scope; checked October17,2026", "NVIDIA / LITE · official disclosure reviewed October 18, 2026").
 * Members never see those memos (pre-launch QA, Dec 5): the label keeps the source's own name, else the site's address. The data files
 * stay as they are; this runs where a label is drawn. */
const MONTH = String.raw`(?:January|February|March|April|May|June|July|August|September|October|November|December)`;
/** "; checked October 17, 2026", "; manufacturing scope independently read October17,2026", " · official disclosure reviewed October 18, 2026", " — primary relationship source; checked …". */
const CHECK_TAIL = new RegExp(String.raw`\s*(?:[;,·—–-]\s*)?(?:(?:primary|official)\s+relationship\s+source\s*[;,]?\s*|official\s+disclosure\s+)?(?:checked|reviewed|(?:independently\s+)?read)\s+${MONTH}\s?\d{1,2},?\s?\d{4}\s*$`, "i");
/** What the memo said about the source after its name: "official product / listing", "/ listed identity", "/ product / listing disclosure". */
const MEMO_WORDS = /\s*(?:\/\s*|\bofficial\s+)(?:(?:official|commercial|product|disclosure|listing|listed|identity|scope|group|corporate)\b[\s/]*)+$/i;
/** A label that is only the memo ("Official commercial disclosure", "Official product scope"). */
const MEMO_ONLY = /^(?:official\s+)?(?:(?:commercial|product|disclosure|listing|listed|identity|scope|group|corporate)\b[\s/]*)+$/i;
/** A trailing "/ TICKER" the memo added to name the company it was checked for. */
const TICKER_TAIL = /\s*\/\s*[A-Z]{1,5}(?:\.[A-Z])?$/;

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

export function plainSourceLabel(label: string, url: string): string {
  const raw = label.replace(/\s+/g, " ").trim();
  if (!CHECK_TAIL.test(raw)) return raw;
  let name = raw.replace(CHECK_TAIL, "").trim();
  name = name.replace(/;\s*[^;]*\bscope$/i, "").replace(MEMO_WORDS, "").replace(TICKER_TAIL, "").replace(/[\s;,·—–/-]+$/, "").trim();
  if (!name || MEMO_ONLY.test(name)) return host(url) || raw.replace(CHECK_TAIL, "").trim();
  return name;
}

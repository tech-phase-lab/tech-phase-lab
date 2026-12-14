"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CHAIN_TAGS, chainAbove, chainBoxNames, chainBoxWord, chainCounts, chainLabel, chainNodeLabel, chainTag, chainTagGroup, chainTags, chainText } from "@/lib/research/chain-map-core";
import type { ChainCompany, ChainMapData, ChainSource, ChainTag, ChainTone } from "@/lib/research/chain-map-core";
import { groupSources, needsPressMark, SourceList, useSourcesSlot } from "./source-list";
import type { SourceBlock, SourceInput, SourceRow } from "./source-list";
import styles from "./stock-chain-map.module.css";
import { keepTail } from "../../keep-tail";

type Line = { d: string; tone: ChainTone; on: boolean };
const CARD = "chain-card-";
/** From this many rivals on, only the main rivals show; the rest open behind a ＋. */
const RIVAL_FOLD = 6;
/** A map row with more chips than this folds to MAP_KEEP chips plus a "＋" chip. */
const MAP_FOLD = 8, MAP_KEEP = 6;
/** PC (1024px+, owner Nov 29): the wider map shows more companies on a row before the 「＋」 chip. */
const MAP_FOLD_PC = 16, MAP_KEEP_PC = 14;
const PC_QUERY = "(min-width:1024px)";
const subscribePc = (notify: () => void) => { const media = window.matchMedia(PC_QUERY); media.addEventListener("change", notify); return () => media.removeEventListener("change", notify); };
const useDesktopTable = () => useSyncExternalStore(subscribePc, () => window.matchMedia(PC_QUERY).matches, () => false);
/** A list group of other kinds folds after this many cards. */
const GROUP_FOLD = 8, GROUP_KEEP = 5;
/** The main rivals first, topped up to five from the rest of the group. */
function foldRivals(members: ChainCompany[], main: string[], keep: number) {
  const first = members.filter(company => main.includes(company.id));
  const rest = members.filter(company => !main.includes(company.id));
  const shown = [...first, ...rest.slice(0, Math.max(0, keep - first.length))];
  return { shown, more: members.filter(company => !shown.includes(company)) };
}

/** A card is one company and its one-line text; every source is gathered in the one 「出典」 at the bottom (owner, Nov 25). */
/** The stock page's only rival sentence in every map ("X competes with <root>") adds nothing beside the tag and the source, so it is not shown (owner, Oct 20). */
const standardRival = (relation: ChainCompany["relations"][number], root: ChainMapData["root"], ja: boolean) =>
  relation.type === "rival" && (ja ? relation.text === `${root.name}と競合する` : relation.text_en === `Competes with ${root.name_en ?? root.name}`);

/** A card's line never leaves a word or a few characters alone on its last line (wrap-fix-1208). A short Japanese line of two short
 * sentences (「NVIDIAが20億ドル出資。NVLink Fusionで連携」), when the card is too narrow for one line, moves its second sentence whole
 * to the second line; both parts are short enough for a line of their own, so it never takes more than the two lines it would take
 * anyway. Any other line keeps its last phrase or last two words together (keepTail). */
function cardLine(text: string | undefined, ja: boolean) {
  if (!text) return text;
  const parts = ja ? /^([^。]{1,19}。)([^。]{1,18})$/.exec(text) : null;
  return parts ? <>{parts[1]}<span className={styles.lnRest}>{parts[2]}</span></> : keepTail(text, !ja);
}

function Card({ company, lang, data, anchor = true }: { company: ChainCompany; lang: "ja" | "en"; data: ChainMapData; anchor?: boolean }) {
  const ja = lang === "ja";
  const line = company.relations.find(relation => !standardRival(relation, data.root, ja));
  const tags = chainTags(data, company);
  // A company without a U.S. ticker is named once, by its name, not by the map's own id (owner, Nov 29: 「ACTIII」).
  const name = (ja ? company.name : (company.name_en ?? company.name)).replace(/([A-Za-z0-9])\(/g, "$1 (");
  return <div className={styles.it} id={anchor ? CARD + company.id : undefined} data-tone={tags[0]}>
    <div className={styles.itHead}>{company.listed === false ? <b data-name="">{name}</b> : <><b>{company.ticker}</b><span>{name}</span></>}
      {tags.map(tag => <span key={tag} className={styles.tg} data-tone={tag}>{chainText(tag, "tag", lang)}</span>)}</div>
    {line && <p className={styles.ln}>{cardLine(ja ? line.text : line.text_en, ja)}</p>}
  </div>;
}

/** The one footer line under every relationship map (owner, Nov 25). */
export const CHAIN_NOTE = { ja: "公式資料で確認できた関係のみ", en: "Only relationships confirmed in official materials" } as const;

const farLabel = (byId: Map<string, ChainCompany>, id: string, lang: "ja" | "en") => { const company = byId.get(id); return company ? chainNodeLabel(company, lang) : id; };

/** Every relation's and far link's source as blocks: one per document and quote, listing each company it backs (owner, Nov 25). */
export function chainSourceBlocks(data: ChainMapData, lang: "ja" | "en"): SourceBlock[] {
  const ja = lang === "ja";
  const byId = new Map(data.companies.map(company => [company.id, company]));
  const input = (source: ChainSource, row: SourceRow): SourceInput => {
    const label = ja ? source.label : source.label_en;
    return { url: source.url, label, press: source.level === "press" && needsPressMark(label, lang), date: source.date, dateKind: "published", quote: source.quote, note: (ja ? source.note : source.note_en) || undefined, row };
  };
  return groupSources([
    ...data.companies.flatMap(company => company.relations.map(relation => input(relation.source, { who: chainLabel(company, lang), tone: chainTag(data, company, relation), tag: chainText(chainTag(data, company, relation), "tag", lang),
      text: standardRival(relation, data.root, ja) ? "" : ja ? relation.text : relation.text_en }))),
    ...data.far.map(link => input(link.source, { who: `${farLabel(byId, link.from, lang)} × ${farLabel(byId, link.to, lang)}`, tone: "far", tag: chainText("far", "tag", lang),
      text: ja ? link.text : link.text_en })),
  ]);
}

/** A company name on one line (owner pack fix-1213 §4): a name wider than its box is set smaller, that name only, never cut or wrapped. */
const MIN_NAME_PX = 7;
const BOX_SYMBOL: Record<string, string> = { SKHY: "SKHY", Anthropic: "ANT" };
/** What a box can say, longest first: a company shown by name has shorter forms too (chainBoxNames), and its first word as a last resort. */
type BoxForms = { forms: string[]; word: string | null };
const boxForms = (company: ChainCompany, lang: "ja" | "en"): BoxForms => {
  const symbol = BOX_SYMBOL[company.ticker], name = chainNodeLabel(company, lang);
  if (symbol) return { forms: [symbol], word: null };
  return company.listed === false ? { forms: chainBoxNames(name), word: chainBoxWord(name) } : { forms: [name], word: null };
};
/** Below this size a name tries its first word alone (chainBoxWord) before it is set smaller still. */
const READABLE_NAME_PX = 8.5;
/** How a name is set: on one line (""), on two lines broken between words ("keep") or anywhere a Japanese line may break ("any"). */
type Two = "" | "keep" | "any";
const TWO_ORDER: Two[] = ["", "keep", "any"];
/** The largest size a name is set in on two lines: two lines of it fit the height of one line of the usual size and the gap above it. */
const TWO_LINE_MAX_PX = 9;
/** Each name's box shows the first of its forms that fits inside the box (owner, Dec 14: 「Lenovo Group」「京元電子(KYEC)」 ran out of their boxes:
 * 「2行にするか略して書くべき」). The box's own width is the measure; the name's line grows with its text, so its own width never showed the
 * overflow. A name with no form that fits on one line is set a little smaller, on one line or on two lines in the height the one line and the gap
 * above it take, so the box keeps its size; the first line leaves room for the tone dots. Returns the form each box shows. */
function fitChipNames(board: HTMLElement, chips: Record<string, HTMLButtonElement | null>, formsOf: (id: string) => BoxForms | null) {
  const shown: Record<string, string> = {};
  // The forms are tried on a hidden copy of the box in a contained area of its own, so a try lays out that copy only, not the page.
  let host: HTMLElement | null = null;
  const text = document.createRange();
  for (const [id, chip] of Object.entries(chips)) {
    const label = chip?.querySelector<HTMLElement>(":scope > b[data-long], :scope > b[data-name]"), { forms = [], word = null } = formsOf(id) ?? {};
    if (!chip || !label || !forms.length) continue;
    label.style.fontSize = ""; label.style.lineHeight = ""; label.style.height = ""; label.style.removeProperty("--dots"); label.style.removeProperty("--dots-h"); delete label.dataset.two;
    const box = getComputedStyle(chip), style = getComputedStyle(label);
    const room = chip.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
    const base = parseFloat(style.fontSize), line = style.lineHeight, height = label.getBoundingClientRect().height + parseFloat(style.marginTop);
    // Two lines start at the top of the box's inside, beside the dots: the first line ends before them, and a word too long for it moves under them.
    const dots = chip.querySelector(":scope > span[aria-hidden]");
    const inside = chip.getBoundingClientRect(), dotsRect = dots?.childElementCount ? dots.getBoundingClientRect() : null;
    const dotsRoom = dotsRect ? Math.ceil(inside.right - parseFloat(box.borderRightWidth) - parseFloat(box.paddingRight) - dotsRect.left) + 2 : 0;
    const dotsDown = dotsRect ? Math.ceil(dotsRect.bottom - inside.top - parseFloat(box.borderTopWidth) - parseFloat(box.paddingTop)) + 1 : 0;
    const dotsSpace = (element: HTMLElement) => { element.style.setProperty("--dots", `${dotsRoom}px`); element.style.setProperty("--dots-h", `${dotsDown}px`); };
    if (!host) {
      host = document.createElement("div");
      host.className = chip.parentElement?.className ?? "";
      host.setAttribute("aria-hidden", "true");
      Object.assign(host.style, { position: "absolute", left: "0", top: "0", width: "400px", height: "200px", visibility: "hidden", contain: "strict", pointerEvents: "none" });
      board.appendChild(host);
    }
    const copy = chip.cloneNode(false) as HTMLElement, probe = label.cloneNode(false) as HTMLElement;
    copy.removeAttribute("aria-pressed");
    // Laid out at the copy's own height, not stretched to the area's.
    Object.assign(copy.style, { width: `${chip.offsetWidth}px`, alignSelf: "start" });
    probe.removeAttribute("style");
    Object.assign(probe.style, { width: `${room}px`, alignSelf: "start" });
    dotsSpace(probe);
    copy.appendChild(probe);
    host.replaceChildren(copy);
    // One line ends before the dots, as a ticker does (owner, Dec 14: OpenAI ran into them). Two lines break between words first ("keep").
    const fits = (form: string, px: number, two: Two) => {
      probe.textContent = form;
      probe.style.fontSize = `${px}px`;
      if (two) probe.dataset.two = two; else delete probe.dataset.two;
      text.selectNodeContents(probe);
      const rect = text.getBoundingClientRect(), left = probe.getBoundingClientRect().left;
      return rect.right - left <= (two ? room : room - dotsRoom) + 0.25 && (!two || probe.getBoundingClientRect().height <= height + 0.25);
    };
    // The largest size, in half pixels, at which a form fits a way of setting (0: none down to the smallest size). One line scales with the size.
    const largest = (form: string, two: Two) => {
      let px = two ? Math.min(TWO_LINE_MAX_PX, base) : base;
      if (!two && !fits(form, px, two)) {
        text.selectNodeContents(probe);
        px = Math.min(px - 0.5, Math.floor(base * (room - dotsRoom) / Math.max(1, text.getBoundingClientRect().width) * 2) / 2);
      }
      while (px >= MIN_NAME_PX && !fits(form, px, two)) px -= 0.5;
      return px >= MIN_NAME_PX ? px : 0;
    };
    // The largest size wins; at one size one line comes before two lines broken between words, before two lines broken anywhere, and the forms
    // keep their order. The forms are tried at a readable size first, then with the first word alone (chainBoxWord) down to the smallest size.
    const tries: [string, number, Two, number][] = [];
    const all = word ? [...forms, word] : forms;
    all.forEach((form, index) => tries.push([form, largest(form, ""), "", index]));
    const best = () => {
      for (const smallest of [READABLE_NAME_PX, MIN_NAME_PX]) {
        const usable = tries.filter(([form, px]) => px >= smallest && (smallest === MIN_NAME_PX || forms.includes(form)));
        if (usable.length) return usable.sort((x, y) => y[1] - x[1] || TWO_ORDER.indexOf(x[2]) - TWO_ORDER.indexOf(y[2]) || x[3] - y[3])[0];
      }
      return null;
    };
    // Two lines are tried only when no form fits one line above their largest size.
    if (!tries.some(([form, px]) => px > TWO_LINE_MAX_PX && forms.includes(form)))
      for (const two of ["keep", "any"] as const) all.forEach((form, index) => tries.push([form, largest(form, two), two, index]));
    const pick = best();
    const [form, px, two] = pick ?? [word ?? forms[forms.length - 1], MIN_NAME_PX, "any" as Two];
    if (px !== base) label.style.fontSize = `${px}px`;
    // A smaller name on one line keeps the line's height, so the box keeps its size and the label under it stays level with the other boxes'.
    if (px !== base && !two) label.style.lineHeight = line;
    if (two) { label.dataset.two = two; label.style.height = `${height}px`; dotsSpace(label); }
    shown[id] = form;
  }
  host?.remove();
  // A ticker that runs into the tone dots keeps the line every other box uses (owner, Dec 14: names line up across a row) and is set
  // just small enough to end before the dots (OpenAI overlapped them).
  for (const label of board.querySelectorAll<HTMLElement>("button > b:not([data-long]):not([data-name])")) {
    label.style.fontSize = "";
    label.style.lineHeight = "";
    const dots = label.parentElement?.querySelector("span[aria-hidden]");
    if (!dots || !dots.childElementCount) continue;
    const text = document.createRange();
    text.selectNodeContents(label);
    const style = getComputedStyle(label), line = style.lineHeight;
    let size = parseFloat(style.fontSize);
    // The line keeps its height, so the label under it stays level with the other boxes'.
    while (text.getBoundingClientRect().right > dots.getBoundingClientRect().left - 2 && size > MIN_NAME_PX) { size -= 0.5; label.style.fontSize = `${size}px`; label.style.lineHeight = line; }
  }
  return shown;
}

/** `sample`: the PRO feature tour leaves out the rival chips (the map shows them) and numbers the map heading 05; the stock page is unchanged. */
export function StockChainMap({ data, lang, sample = false }: { data: ChainMapData; lang: "ja" | "en"; sample?: boolean }) {
  const ja = lang === "ja";
  const t = (jaText: string, enText: string) => ja ? jaText : enText;
  const [sel, setSel] = useState<string | null>(null);
  const [openRows, setOpenRows] = useState<number[]>([]);
  const desktop = useDesktopTable();
  const [lines, setLines] = useState<Line[]>([]);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [boxNames, setBoxNames] = useState<Record<string, string>>({});
  const map = useRef<HTMLDivElement>(null);
  const chips = useRef<Record<string, HTMLButtonElement | null>>({});
  const root = data.root.ticker;
  const byId = useMemo(() => new Map(data.companies.map(company => [company.id, company])), [data]);
  const counts = chainCounts(data);
  const sources = useMemo(() => chainSourceBlocks(data, lang), [data, lang]);
  const merged = useSourcesSlot(sources);
  const picked = sel ? byId.get(sel) ?? null : null;
  const related = (id: string) => !!sel && (id === sel || data.far.some(link => (link.from === sel && link.to === id) || (link.to === sel && link.from === id)));

  // The names are fitted when the boxes or the language change, not on every tap (a tap only redraws the lines).
  const fit = useCallback(() => {
    const board = map.current;
    if (!board) return;
    const names = fitChipNames(board, chips.current, id => { const company = byId.get(id); return company ? boxForms(company, lang) : null; });
    setBoxNames(old => Object.keys(names).length === Object.keys(old).length && Object.entries(names).every(([id, name]) => old[id] === name) ? old : names);
  }, [byId, lang]);
  const draw = useCallback(() => {
    const board = map.current, rootChip = chips.current[root];
    if (!board || !rootChip) return;
    const area = board.getBoundingClientRect();
    const rect = (id: string) => chips.current[id]!.getBoundingClientRect();
    const point = (id: string, side: "t" | "b", dx = 0): [number, number] => {
      const r = rect(id);
      return [r.left - area.left + r.width / 2 + dx, (side === "b" ? r.bottom : r.top) - area.top];
    };
    const spread = (list: ChainCompany[], id: string) => list.length < 2 ? 0 : (list.findIndex(company => company.id === id) / (list.length - 1) - 0.5) * (rect(root).width - 24);
    // Companies folded behind a row's "＋" have no chip, so they get no line either.
    const shown = data.companies.filter(company => chips.current[company.id]);
    const upstream = shown.filter(company => chainAbove(data, company.row)), downstream = shown.filter(company => !chainAbove(data, company.row));
    const out: Line[] = [];
    const curve = (a: [number, number], b: [number, number], tone: ChainTone, on: boolean) => {
      const [x1, y1] = a, [x2, y2] = b, dy = Math.max(26, Math.abs(y2 - y1) * 0.5);
      out.push({ d: `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`, tone, on });
    };
    for (const company of shown) {
      const kinds = chainTags(data, company), on = sel === company.id;
      kinds.forEach((kind, index) => {
        const dx = (index - (kinds.length - 1) / 2) * 6;
        if (chainAbove(data, company.row)) curve(point(company.id, "b", dx), point(root, "t", spread(upstream, company.id)), kind, on);
        else curve(point(root, "b", spread(downstream, company.id)), point(company.id, "t", dx), kind, on);
      });
    }
    data.far.forEach((link, index) => {
      const on = sel === link.from || sel === link.to;
      const a = point(link.from, "b"), target = rect(link.to);
      if (byId.get(link.from)!.row === byId.get(link.to)!.row) {
        const x2 = target.left - area.left + target.width / 2, d = 14 + index * 5;
        out.push({ d: `M${a[0]},${a[1]} C${a[0]},${a[1] + d} ${x2},${a[1] + d} ${x2},${a[1]}`, tone: "far", on });
      } else curve(a, point(link.to, "t"), "far", on);
    });
    setBox({ width: area.width, height: area.height });
    setLines(out);
  }, [data, sel, root, byId]);

  // Before the paint, so a box never shows a name in another form's size for a frame.
  useLayoutEffect(() => { fit(); }, [fit, openRows, desktop]);
  useEffect(() => { draw(); }, [draw, lang, openRows, desktop]);
  useEffect(() => {
    const board = map.current;
    if (!board) return;
    const update = () => { fit(); draw(); };
    const observer = new ResizeObserver(update);
    observer.observe(board);
    document.fonts?.ready.then(update);
    return () => observer.disconnect();
  }, [draw, fit]);

  function select(id: string | null) {
    // The page does not move (owner, Oct 18): the tapped company's card opens just under the map instead.
    setSel(id && sel === id ? null : id);
  }

  const chipOf = (company: ChainCompany) => {
    // SK hynix and Anthropic boxes show their symbols like the other boxes (owner, Dec 14); their cards keep the names. A long name shows the
    // first of its shorter forms that fits the box (fitChipNames).
    const kinds = chainTags(data, company), { forms, word } = boxForms(company, lang), fitted = boxNames[company.id];
    const label = fitted && (forms.includes(fitted) || fitted === word) ? fitted : forms[0];
    return <button type="button" key={company.id} ref={element => { chips.current[company.id] = element; }} className={`${styles.chip} ${related(company.id) ? styles.on : ""}`}
      data-tone={kinds[0]} onClick={() => select(company.id)} aria-pressed={sel === company.id}>
      <span className={styles.dots} aria-hidden="true">{kinds.map(kind => <i key={kind} data-tone={kind} />)}</span>
      <b data-long={forms[0].length > 6 || undefined} data-name={(!BOX_SYMBOL[company.ticker] && company.listed === false) || undefined}>{label}</b><small title={ja ? company.sub : company.sub_en}>{ja ? company.sub_short ?? company.sub : company.sub_short_en ?? company.sub_en}</small>
    </button>;
  };
  // A crowded row shows its main companies and a "＋" chip for the rest, so the map stays readable (owner, Oct 19).
  const rowChips = (row: number) => {
    const all = data.companies.filter(company => company.row === row);
    const fold = desktop ? MAP_FOLD_PC : MAP_FOLD, keepCount = desktop ? MAP_KEEP_PC : MAP_KEEP;
    if (all.length <= fold || openRows.includes(row)) return <>{all.map(chipOf)}{all.length > fold && <button type="button" className={styles.more} onClick={() => setOpenRows(openRows.filter(index => index !== row))}>{t("閉じる", "Fold")}</button>}</>;
    const first = all.filter(company => data.rivals.includes(company.id)), rest = all.filter(company => !data.rivals.includes(company.id));
    const keep = [...first, ...rest].slice(0, keepCount);
    return <>{keep.map(chipOf)}<button type="button" className={styles.more} onClick={() => setOpenRows([...openRows, row])}>{ja ? `＋${all.length - keep.length}社` : `+${all.length - keep.length}`}</button></>;
  };

  // Rows with no company are left out, so a stock with no suppliers (or no customers) just has a shorter map.
  const rowsOf = (above: boolean) => data.rows.map((row, index) => ({ row, index })).filter(({ index }) => chainAbove(data, index) === above && data.companies.some(company => company.row === index))
    .map(({ row, index }) => <section className={styles.row} key={index}><h4>{ja ? row.ja : row.en}</h4><div className={styles.chips}>{rowChips(index)}</div></section>);

  // The profile's cards run 01–04; 05 is 「競合は？」 when it is shown, and the map takes the next number, never leaving a gap (owner, Nov 29: BJRI had
  // no rivals and went 04 → 06).
  const rivalsShown = !sample && data.rivals.length > 0;
  return <section className={styles.chain} aria-label={t("企業の連鎖マップ", "Company relationships")}>
    {rivalsShown && <div className={styles.rivals}>
      <h3><span>05</span>{t("競合は？", "Who competes with it?")}</h3>
      <div>{data.rivals.map(id => <span key={id}>{farLabel(byId, id, lang)}</span>)}</div>
    </div>}
    <h3 className={styles.mapHeading}><span>{rivalsShown ? "06" : "05"}</span>{t("どこと繋がる？", "Who does it work with?")}</h3>
    <div className={styles.card}>
      <div className={styles.head}>
        <h3>{t("企業の連鎖マップ", "Company relationships")}</h3>
        <div className={styles.id}><div><span className={styles.tk}>{root}</span><span className={styles.nm}>{ja ? data.root.name : (data.root.name_en ?? data.root.name)}</span></div>
          <span className={styles.cnt}>{ja ? `${counts.companies}社 · ${counts.relations}の関係` : `${counts.companies} companies · ${counts.relations} relationships`}</span></div>
        <div className={styles.legend}>{([...CHAIN_TAGS.filter(tag => data.companies.some(company => chainTags(data, company).includes(tag))), ...(data.far.length > 0 ? ["far"] : [])] as ChainTone[]).map(tone => <span key={tone} data-tone={tone}><i />{chainText(tone, "legend", lang)}</span>)}</div>
      </div>
      <div className={styles.mapWrap}>
      <div className={`${styles.map} ${sel ? styles.hasSel : ""}`} ref={map}>
        <svg viewBox={`0 0 ${box.width} ${box.height}`} aria-hidden="true">
          {lines.map((line, index) => <path key={index} className={`${styles.p} ${line.on ? styles.lineOn : ""}`} data-tone={line.tone} d={line.d} />)}
        </svg>
        {rowsOf(true)}
        <section className={`${styles.row} ${styles.rootRow}`}><div className={styles.chips}>
          <button type="button" ref={element => { chips.current[root] = element; }} className={`${styles.chip} ${styles.root}`} onClick={() => select(null)}><b>{root}</b><small>{ja ? data.root.name : (data.root.name_en ?? data.root.name)}</small></button>
        </div></section>
        {rowsOf(false)}
      </div>
      {picked && <div className={styles.picked} role="status">
        <button type="button" className={styles.close} onClick={() => setSel(null)} aria-label={t("閉じる", "Close")}>×</button>
        <Card company={picked} lang={lang} data={data} anchor={false} />
      </div>}
      </div>
      <div className={styles.lists}>
        <h3>{t(`${root}との関係`, `Relationships with ${root}`)}</h3>
        {CHAIN_TAGS.map((kind: ChainTag) => {
          const members = chainTagGroup(data, kind);
          return members.length > 0 && <div className={styles.grp} data-tone={kind} key={kind}>
            <h4 className={styles.gh}><i />{chainText(kind, "group", lang)} <small>{ja ? `${members.length}社` : members.length}</small></h4>
            {members.length >= (kind === "rival" ? RIVAL_FOLD : GROUP_FOLD)
              // The main companies stay as cards; the rest open behind a ＋ (owner, Oct 19).
              ? (() => {
                const { shown, more } = foldRivals(members, kind === "rival" ? data.rivals : [], kind === "rival" ? 5 : GROUP_KEEP);
                return <>
                  <div className={styles.items}>{shown.map(company => <Card key={company.id} company={company} lang={lang} data={data} />)}</div>
                  <details className={styles.more}>
                    <summary>{ja ? `＋ 残り${more.length}社を開く` : `+ Show ${more.length} more`}</summary>
                    <div className={styles.items}>{more.map(company => <Card key={company.id} company={company} lang={lang} data={data} />)}</div>
                  </details>
                </>;
              })()
              : <div className={styles.items}>{members.map(company => <Card key={company.id} company={company} lang={lang} data={data} />)}</div>}
          </div>;
        })}
        {data.far.length > 0 && <div className={styles.grp} data-tone="far">
          <h4 className={styles.gh}><i />{chainText("far", "group", lang)} <small>{ja ? `${data.far.length}件` : data.far.length}</small></h4>
          <div className={styles.items}>{data.far.map((link, index) => <div className={styles.it} key={index}>
            <div className={styles.itHead}><b>{farLabel(byId, link.from, lang)}</b><span>×</span><b>{farLabel(byId, link.to, lang)}</b><span className={styles.tg} data-tone="far">{chainText("far", "tag", lang)}</span></div>
            <p className={styles.ln}>{cardLine(ja ? link.text : link.text_en, ja)}</p>
          </div>)}</div>
        </div>}
      </div>
    </div>
    {/* On the stock page the one 「出典」 and the one note sit below the profile (owner, Nov 25); the PRO tour keeps both here. */}
    {!merged && <><p className={styles.note}>{t(CHAIN_NOTE.ja, CHAIN_NOTE.en)}</p>
      <SourceList blocks={sources} lang={lang} /></>}
  </section>;
}

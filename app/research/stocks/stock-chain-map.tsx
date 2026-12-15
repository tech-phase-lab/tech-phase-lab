"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { chainBoxInitials, chainBoxNames, chainBoxWord } from "@/lib/research/chain-box-names";
import { CHAIN_TAGS, chainAbove, chainCounts, chainLabel, chainNodeLabel, chainTag, chainTagGroup, chainTags, chainText } from "@/lib/research/chain-map-core";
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
    {/* A ticker that is the name itself (「Samsung」 in the PRO sample's data) is shown once (owner, Dec 15: 「Samsung Samsung」). */}
    <div className={styles.itHead}>{company.listed === false || sameWords(company.ticker, name) ? <b data-name="">{name}</b> : <><b>{company.ticker}</b><span>{name}</span></>}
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

/** The smallest size the ticker check below sets a ticker to end before the tone dots (owner, Dec 14). Names are never set smaller. */
const MIN_NAME_PX = 7;
// Samsung's box shows its U.S. OTC symbol: 「Samsung」 in the ticker face does not fit before the tone dots at the usual size (owner, Dec 15).
const BOX_SYMBOL: Record<string, string> = { SKHY: "SKHY", Anthropic: "ANT", Samsung: "SSNLF" };
/** A symbol used only up to this many tone dots: more dots leave 「SSNLF」 too little room at the usual size, and the box keeps the name instead. */
const BOX_SYMBOL_DOTS: Record<string, number> = { Samsung: 1 };
// A symbol that replaces a box shown by name until Dec 15 (「SSNLF」 for Samsung) takes the name's line height, so the box keeps its size.
const boxSymbol = (company: ChainCompany, dots: number) => dots <= (BOX_SYMBOL_DOTS[company.ticker] ?? Infinity) ? BOX_SYMBOL[company.ticker] : undefined;
const sameWords = (a: string, b: string) => a.toLowerCase().replace(/[\s・.,()（）-]/g, "") === b.toLowerCase().replace(/[\s・.,()（）-]/g, "");
/** A box's second line. When it says the same as the box's first line (「CRM」 under CRM, 「Samsung」 under Samsung), it is said once (owner, Dec 15:
 * 「2つ同じなら1つでよくね？」): the full label takes its place when that is short and says something else, otherwise the second line is left
 * empty and keeps its height, so the box keeps its size (owner: box sizes never change). */
function boxSub(label: string, short: string | undefined, full: string | undefined) {
  if (!short || !sameWords(label, short)) return short;
  const room = /[\u3040-\u30ff\u3400-\u9fff]/.test(full ?? "") ? 5 : 9;
  return full && !sameWords(label, full) && !full.toLowerCase().includes(label.toLowerCase()) && Array.from(full).length <= room ? full : undefined;
}
/** What a box can say, in order of preference: the name, its shorter forms (chainBoxNames), its first word (chainBoxWord), for a Japanese box the
 * English name and its shorter forms, and the initials of the English name (chainBoxInitials). */
const boxForms = (company: ChainCompany, lang: "ja" | "en", dots: number): string[] => {
  const symbol = boxSymbol(company, dots), name = chainNodeLabel(company, lang), en = chainNodeLabel(company, "en");
  if (symbol) return [symbol];
  if (company.listed !== false) return [name];
  const of = (label: string) => [...chainBoxNames(label), chainBoxWord(label) ?? ""];
  return [...new Set([...of(name), ...(lang === "ja" ? of(en) : []), chainBoxInitials(en) ?? ""].filter(Boolean))];
};
/** Each name's box shows the first of its forms that fits inside the box on one line at the usual size (owner, Dec 14: 「Lenovo Group」「京元電子(KYEC)」
 * ran out of their boxes; Dec 15: a name is never set smaller). The box's own width is the measure: the name's line grows with its text, so its
 * own width never showed the overflow. Two lines at the usual size (2 × 14.7px) do not fit the box's 19.7px for the name, so a name is always
 * written short instead. Returns the form each box shows. */
function fitChipNames(board: HTMLElement, chips: Record<string, HTMLButtonElement | null>, formsOf: (id: string) => string[] | null) {
  const shown: Record<string, string> = {};
  // The forms are tried on a hidden copy of the box in a contained area of its own, so a try lays out that copy only, not the page.
  let host: HTMLElement | null = null;
  const text = document.createRange();
  for (const [id, chip] of Object.entries(chips)) {
    const label = chip?.querySelector<HTMLElement>(":scope > b[data-name]"), forms = formsOf(id);
    if (!chip || !label || !forms?.length) continue;
    const box = getComputedStyle(chip);
    const room = chip.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
    if (!host) {
      host = document.createElement("div");
      host.className = chip.parentElement?.className ?? "";
      host.setAttribute("aria-hidden", "true");
      Object.assign(host.style, { position: "absolute", left: "0", top: "0", width: "400px", height: "200px", visibility: "hidden", contain: "strict", pointerEvents: "none" });
      board.appendChild(host);
    }
    const copy = chip.cloneNode(false) as HTMLElement, probe = label.cloneNode(false) as HTMLElement;
    copy.removeAttribute("aria-pressed");
    Object.assign(copy.style, { width: `${chip.offsetWidth}px`, alignSelf: "start" });
    probe.removeAttribute("style");
    copy.appendChild(probe);
    host.replaceChildren(copy);
    const fits = (form: string) => {
      probe.textContent = form;
      text.selectNodeContents(probe);
      return text.getBoundingClientRect().width <= room + 0.25;
    };
    shown[id] = forms.find(fits) ?? forms.reduce((short, form) => form.length < short.length ? form : short);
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
    const names = fitChipNames(board, chips.current, id => { const company = byId.get(id); return company ? boxForms(company, lang, chainTags(data, company).length) : null; });
    setBoxNames(old => Object.keys(names).length === Object.keys(old).length && Object.entries(names).every(([id, name]) => old[id] === name) ? old : names);
  }, [byId, lang, data]);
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
    const kinds = chainTags(data, company), forms = boxForms(company, lang, kinds.length), fitted = boxNames[company.id];
    const label = fitted && forms.includes(fitted) ? fitted : forms[0];
    const sub = boxSub(label, ja ? company.sub_short ?? company.sub : company.sub_short_en ?? company.sub_en, ja ? company.sub : company.sub_en);
    return <button type="button" key={company.id} ref={element => { chips.current[company.id] = element; }} className={`${styles.chip} ${related(company.id) ? styles.on : ""}`}
      data-tone={kinds[0]} onClick={() => select(company.id)} aria-pressed={sel === company.id}>
      <span className={styles.dots} aria-hidden="true">{kinds.map(kind => <i key={kind} data-tone={kind} />)}</span>
      <b data-long={forms[0].length > 6 || undefined} data-name={(!boxSymbol(company, kinds.length) && company.listed === false) || undefined}
        data-as-name={(BOX_SYMBOL_DOTS[company.ticker] !== undefined && !!boxSymbol(company, kinds.length) && company.listed === false) || undefined}>{label}</b>{sub ? <small title={ja ? company.sub : company.sub_en}>{sub}</small> : <small aria-hidden="true">{"\u00a0"}</small>}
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

import { parseLegal } from "@/lib/legal/parse";
import { prose } from "../keep-tail";
import s from "./legal.module.css";

/** Every line of text breaks between phrases and keeps its end together (audit-fixes-1214: 「パークフロ／ント新宿」, 「す。」 alone).
 * hideTitle: the legal sheet shows the title in its own top bar (app/legal/legal-doc-sheet.tsx), so the article skips it. */
export default function LegalDocument({ source, hideTitle = false }: { source: string; hideTitle?: boolean }) {
  return <article className={s.doc}>
    {parseLegal(source).map((block, i) => {
      if (block.kind === "title") return hideTitle ? null : <h1 key={i}>{block.text}</h1>;
      if (block.kind === "heading") return <h2 key={i}>{prose(block.text)}</h2>;
      if (block.kind === "bullets") return <ul key={i}>{block.items.map((item, j) => <li key={j}>{prose(item)}</li>)}</ul>;
      if (block.kind === "table") return <div key={i} className={s.tableWrap}><table className={s.table}><thead><tr>{block.header.map((cell, j) => <th key={j} scope="col">{cell}</th>)}</tr></thead>
        <tbody>{block.rows.map((row, j) => <tr key={j}>{row.map((cell, k) => k === 0 ? <th key={k} scope="row">{cell}</th> : <td key={k}>{prose(cell)}</td>)}</tr>)}</tbody></table></div>;
      if (block.kind === "items") return <div key={i} className={s.items}>{block.items.map((item, j) => <p key={j}><span className={s.no}>{item.no}.</span><span>{prose(item.text)}</span></p>)}</div>;
      return <p key={i}>{prose(block.text)}</p>;
    })}
  </article>;
}

import { Fragment } from "react";
import { phraseChunks } from "@/lib/research/phrase-breaks";

/** A short Japanese line that breaks only between phrases and never leaves its last one to three characters alone on a line (owner
 * pack audit-fixes-1208 §C1; lib/research/phrase-breaks.ts). The words keep together (keep-all) and break at the <wbr> between
 * chunks; a chunk longer than its box still breaks anywhere rather than spill. The last chunk (4 to 10 characters) is kept on one
 * line so a break after its own punctuation cannot leave a stub. English and other text without Japanese is returned unchanged. */
export default function Phrases({ text }: { text: string }) {
  const chunks = phraseChunks(text);
  if (chunks.length === 1 && chunks[0] === text && !/[ぁ-ヿ㐀-鿿]/.test(text)) return <>{text}</>;
  const last = chunks.at(-1)!, keepLast = [...last].length <= 10;
  return <span style={{ wordBreak: "keep-all", overflowWrap: "anywhere" }}>
    {chunks.map((chunk, i) => <Fragment key={i}>{i ? <wbr /> : null}{i === chunks.length - 1 && keepLast ? <span style={{ whiteSpace: "nowrap" }}>{chunk}</span> : chunk}</Fragment>)}
  </span>;
}

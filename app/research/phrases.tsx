/** Plain text (owner, Dec 15: 「文章はただ繋げるだけ。途中で改行とかない」). This used to break only between phrases (keep-all and <wbr>);
 * the text now simply flows and wraps where a line is full. */
export default function Phrases({ text }: { text: string }) {
  return <>{text}</>;
}

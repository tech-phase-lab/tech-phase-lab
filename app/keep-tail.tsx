import type { ReactNode } from "react";

/* Owner, Dec 15 (launch day): 「文章はただ繋げるだけ。途中で改行とかない」. Text simply flows: the browser wraps where a line is full,
 * in Japanese and English alike. These helpers used to keep a paragraph's end, its last words or its phrases together; they now return
 * the text unchanged, so every call site renders plain text. */

/** Plain text (was: the last phrase or last two words kept together). */
export function keepTail(text: string, _en: boolean): ReactNode {
  void _en;
  return text;
}

/** Plain text (was: the last four characters kept together). */
export function keepProse(text: string, _en: boolean): ReactNode {
  void _en;
  return text;
}

/** Plain text (was: breaks only between phrases). */
export function phrases(text: string, _en: boolean): ReactNode {
  void _en;
  return text;
}

/** Plain text. */
export const prose = (text: string): ReactNode => text;

/** The node as it is (was: keepProse on every plain-text <p>, <li> and <summary> of the RESOLUTE LP). */
export function keepEnds(node: ReactNode): ReactNode {
  return node;
}

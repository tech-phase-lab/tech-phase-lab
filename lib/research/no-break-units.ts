/** Keeps a number together with its unit when a Japanese line wraps ("日本時間4日" must not break between 4 and 日; owner, Nov 6).
 * A word joiner (U+2060) is invisible and only forbids a line break at that spot. */
export const noBreakUnits = (text: string) => text.replace(/(\d)(?=[日月年時分秒%％件社人円ドル])/g, "$1⁠");

/** A figure's range stays on one line in both languages ("利上げ 4.00〜4.25%", "Hike 4.00–4.25%"; audit-fixes-1214 #6 found
 * 「4.00〜／4.25%」 at 360px): word joiners on both sides of the 〜 or – between two numbers. */
export const noBreakRange = (text: string) => text.replace(/(\d)([〜~–-])(?=[+\-−]?\d)/g, "$1⁠$2⁠");

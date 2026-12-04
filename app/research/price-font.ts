import styles from "./price-font.module.css";
/** The plan cards' price font (price-font.module.css). Not preloaded here, so every page without a plan card is unaffected. */
export const priceFont = { variable: styles.variable };
/** The same file, preloaded by the pages that show a plan card (the PRO page and the account page; owner pack pro-page-flash-1204). */
export const PRICE_FONT_URL = "/fonts/price/noto-serif-jp-0f4b3132c5be.woff2";

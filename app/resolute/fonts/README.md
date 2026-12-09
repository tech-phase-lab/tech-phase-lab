# RESOLUTE fonts

Noto Sans JP and Noto Serif JP match Claude's reference HTML. They are served locally with `next/font/local`, so viewing the screens makes no Google Fonts request and production builds do not depend on downloading Japanese font subsets.

These variable WOFF2 files are subsets of Google Fonts' official sources under the adjacent SIL Open Font Licenses. They contain ASCII and the characters used in `app/resolute` and `lib/resolute` as of this change (expanded on October 17, 2026 for the home screen, weekday dates, checkout and test-access copy, preserving the earlier notebook and news characters). Other characters fall back to the system Japanese font.

Expanded again on December 6, 2026 (「平常」's 平 and 196 other characters were missing, so they were drawn in the phone's own font). The character list now comes from `node scripts/resolute/font-charset.mjs`: the string literals, template text and JSX text of every file under `app/resolute` and `lib/resolute` and of every module they import elsewhere in the repo (the legal documents, shared research helpers), leaving out `data/` and `services/`. `tests/resolute-font-coverage.test.mjs` fails when a RESOLUTE string uses a character that is not in both subsets; the few symbols Noto Sans/Serif JP do not have at all are listed there.

To regenerate: subset each source font with FontTools (`fontTools.subset`, WOFF2 flavor with Brotli) to the union of the current subset's characters, ASCII U+0020–U+007E and the script's output (keep the trailing-space-sensitive output whole: it starts with U+00A0), with `layout_features=['*']`, `name_IDs=['*']`, `name_languages=['*']`, `name_legacy`, `notdef_outline` and hinting kept. Sizes on December 6: Sans 321,272 → 375,324 bytes, Serif 450,484 → 527,028 bytes (1,069 characters each, 縮 included from the merged research-preview copy). December 7: ノ and 列 added for privacy policy drafts; 列 is still used there (1,071 characters; Sans 376,392 bytes, Serif 528,476 bytes). December 8: 緩 added for 「利益が出ても、ルールを緩めない」 (member-audit-1208 AD04; 1,072 characters; Sans 376,508 bytes, Serif 529,152 bytes). December 8, later: 併 渉 編 裂 added for the Shock Gauge headlines the headline rule writes (「テスラとスペースX、合併交渉が決裂」; 合併 and 再編 replace coined words such as 「メガマージャー」). The fixed words the Shock Gauge generators add from `services/` (the safe RIZEL lines, the replacement words, the added company names) are checked by a test of their own in `tests/resolute-font-coverage.test.mjs` (1,076 characters; Sans 378,112 bytes, Serif 530,404 bytes). December 9: 店 振 義 added for お振込のご案内 (RESOLUTE bank transfer, owner pack resolute-bank-1209: 銀行振込, 支店, 名義; 1,079 characters; Sans 378,572 bytes, Serif 530,948 bytes).

Dynamic text (the news headlines, summaries and RIZEL lines the AI writes) uses the same font stack: a character the subset lacks is drawn by the next font in the page's `font-family` (Hiragino Kaku Gothic ProN, Yu Gothic, or the system's sans-serif), one character at a time; nothing is ever missing or shown as a box.

- Sans source: https://github.com/google/fonts/blob/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf
  SHA-256: c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f
- Serif source: https://github.com/google/fonts/blob/main/ofl/notoserifjp/NotoSerifJP%5Bwght%5D.ttf
  SHA-256: 2fd527ba12b6a44ec30d796d633360da0aeba6c5d4af1304ce12bb4dc15a7dfc

Do not replace these with remote stylesheet links or change Tech Phase's fonts outside RESOLUTE.

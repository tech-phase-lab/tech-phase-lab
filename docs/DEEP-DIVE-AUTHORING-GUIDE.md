# 決算の深掘り 手書きの文の書き方（2026-12-18）

オーナー決定（12月18日）: 22銘柄の「決算の深掘り」の文は、オーナーが承認した手書きの文を使う。
手書きの文があれば、その四半期はモデルの文より優先して表示する。数字はすべて、引用した元の文書の一文に結びつける。

## 置き場所

- 1社1ファイル: `lib/research/deep-dive/authored/<TICKER>.json`
- 見本: `lib/research/deep-dive/authored/MU.json`（Micron FQ1 FY27、オーナー承認済みの見本）
- 22社すべてにファイルがある（12月18日）。MU 以外の21社は原稿の段階で、`release.json` に載るまではオーナーのアカウントにだけ表示される。
- 引用元の文書の写しは `tests/fixtures/deep-dive-sources/<TICKER>/`（本文を文字にして gzip）、URL との対応は同じ場所の `manifest.json`。
- 数字（表・グラフ）はこれまでどおり `lib/research/deep-dive/facts/<TICKER>.json` から出る。手書きするのは文だけ。

## ファイルの形

```json
{
  "ticker": "MU",
  "period": "FQ1 2027",                // facts/<TICKER>.json の period と同じ四半期
  "approvedBy": "owner (日付と一言)",
  "note": "何の文か",
  "sources": [                         // 引用する文書。https の URL と、リポジトリに保存した写し（fixture）
    { "key": "R", "url": "https://...", "title": "...", "fixture": "tests/fixtures/....txt" }
  ],
  "quotes": {                          // 文書からそのまま写した一文。空白以外は一字一句同じであること
    "dram": { "source": "P", "text": "Fiscal Q1 DRAM revenue was a record $46.5 billion, ..." }
  },
  "copy": {                            // 画面に出る文。形は MU.json と同じ
    "headline": { "ja": "...", "en": "...", "cite": [] },
    "bullets": [ { "ja": "...", "en": "...", "cite": ["calc"] } ],
    "themes": [ ... ], "mix": { ... }, "cycle": { ... }, "cash": { ... }, "branches": [ ... ]
  }
}
```

計算した数字は quotes に計算として書く（チェッカーが検算する）:

```json
"dc_share": { "calc": "(4802-2977)/(11031-8965)*100", "of": ["end"], "text": "88% of the revenue increase" }
```

式の数字はすべて `of` に挙げた引用の中にあること（1・2・100・1000 は単位の換算として使える）。週数や日数のように文書にない数は
`"given": {"13": "理由"}` に理由つきで書く。`text` の最初の数字が式の答え（その桁で丸めた値）でなければ失敗する。
表の数字が「百万ドル単位」のような単位なしの数のときは、`{"calc": "3209.8/100", "of": ["inv"], "text": "32.10億ドル"}` のように
単位を換算した計算を作って cite する。

コミット済みの facts より新しい四半期の原稿（例: AVGO Q4 FY2026、MRVL Q3 FY2027、CRDO Q2 FY2027）は `"newerThanFacts": true` を付け、
period にその四半期を書く。この場合 `"calc"`（サービスの計算値、古い四半期のもの）は cite できない。ページの数字がその四半期に
なったときだけ表示される。

`cite` は、その部分（とその下の文）の数字の根拠となる quote の id の並び。`"calc"` は、サービスが facts から計算した数字
（前期比、粗利益率、見通しの中央値など。`scripts/research/dive_evidence.py` の `evidence_lines`）を根拠にするという意味。

## 決まり（チェッカーが確かめる）

- 数字を含む文は必ず `cite` を持ち、日本語・英語どちらの数字も引用文か計算値の中にあること（465億ドル と $46.5 billion は同じ数として読む）。
  「1桁半ば」「20%台前半」「4分の3」「約3倍」のような言い方は、引用文に mid-single-digit / low 20s / three-quarters / three-to-one などの言葉があるときだけ通る。
- 見出しは日本語20文字以内、数字なし。ポイント2〜3個、テーマカード2〜4枚（compare2 / timeline / stats3 / bullets）、分岐は base・upside・reassessment の3つ。
- 使わない言葉: 今回比、見通しの上限を…上回る、▲▼、「」、改行、売買の助言や目標株価。日本語の金額は日本語の単位（$ や billion は使わない）。
  日本語の中に英単語を入れない（ティッカーと略語は可）。

## 手順

1. `facts/<TICKER>.json` の四半期と同じ決算の発表文（と説明資料）を `tests/fixtures/` に保存し、`sources` に書く。
2. 使う一文を `quotes` に写す。
3. MU.json を見本に `copy` を書き、各部分に `cite` を付ける。
4. 確認: `python3 scripts/research/check_deep_dive_authored.py <TICKER>`（0 problem になるまで直す）。
5. `lib/research/deep-dive-stored.ts` で JSON を import し、`STORED_AUTHORED` に足す。
6. 会員に見せるのはオーナーの承認後。`lib/research/deep-dive/release.json` の `proVisible` にティッカーを足す
   （載っていない会社はオーナーのアカウントにだけ表示される）。

CI では `tests/test_deep_dive_authored.py` が全ファイルにチェッカーをかけ、1つでも問題があれば失敗する。
`tests/deep-dive-final5.test.mjs` は、画面側（parseDeepCopy）が各ファイルの部品を1つも落とさないこと（文字数の上限など）を確かめる。
次の四半期の facts が入ると period が合わなくなり、その会社の手書きの文は表示されない（新しい四半期の文を書き直す）。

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
- 見出しは日本語20文字以内、数字なし。ポイント2〜3個、テーマカード2〜8枚（compare2 / timeline / stats3 / bullets。会社ごとに違う着眼点で。比べる行は1列2行まで、時系列は3点、数字は3つまで）。シクリカルの欄は景気の波で動く銘柄（lib/research/deep-dive.ts の CYCLICAL）だけに表示される、分岐は base・upside・reassessment の3つ。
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

## 自動の原稿（決算後30分以内、12月18日）

`scripts/research/auto_dive.py` が、監視22社の決算リリースを見つけると同じ形式の原稿を自動で作る。

1. 資料を同時に集める: リリース、同じ SEC 提出書類の別の添付（CFO コメンタリー・株主への手紙・説明資料）、会社の IR 資料、保存済みの過去のリリース。
2. 比較の数字はコードで計算（dive_evidence）。
3. モデル1回で quotes と copy を書く。手本は MU・NVDA・AVGO のファイル。
4. このチェッカー（`check_detail`、集めた文書そのものと照合）と、安いモデル1回の見直し（循環・断定・助言）。
5. 不合格の部分だけ1回だけ書き直し。まだ不合格の部分は外す（見出し・ポイント2つ・テーマ2つ・分岐3つがそろわなければ保留）。
6. 原稿はオーナーのアカウントにすぐ表示し、スマホに通知（`dive-draft-ready`）。

- 有料の呼び出しは `RESEARCH_DIVE_AUTO=true` のときだけ（初期値はオフ）。1決算で最大3回（書く・見直し・書き直し）。
- 会員への公開は `RESEARCH_DIVE_AUTO_PUBLISH_HOURS`（提案は6）時間後、オーナーが止めていなければ。未設定（初期値）なら公開しない。
- 止める: `POST /admin/auto-dive/hold {"subject": "NVDA"}`（`"release": true` で解除）。
- 見直しのモデルは `RESEARCH_DIVE_CHECK_MODEL`（未設定なら深掘りと同じモデル）。

// RESOLUTE payment screens brought in line with today's PRO fixes (owner, Dec 14: 「RESOLUTEも決済周り同じ感じだと思うので、直さなきゃいけないところは直して」).
// 1. The RESOLUTE card auto-renewal stop guide (account page) as PRO's CardStopGuide (card-stop-1214 / #1431): only the 自動課金番号, in a box
//    with its label and a copy button; the form opens with the 決済番号 filled in (tid). 2. The thanks page's mail line breaks only between phrases.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RESOLUTE card stop guide: heading, owner wording with RESOLUTE, only the 自動課金番号 in a box with copy, form below', () => {
  const view = read('../app/research/account/account-view.tsx');
  const fn = view.slice(view.indexOf('function ResoluteCardRenewalRows('));
  const stop = fn.slice(fn.indexOf('{card.stopRequested && <div'), fn.indexOf('\n  </>;'));
  assert.ok(stop.includes('<Phrases text={t("カード決済の自動課金を止める", "Cancel automatic card payments")} />'));
  // As PRO's guide (#1435): one sentence, never broken inside 「退会フォームを開き、」.
  assert.ok(stop.includes('<Phrases text="下記の番号をコピーしたあとに" /><wbr /><span style={{ whiteSpace: "nowrap" }}>退会フォームを開き、</span><wbr /><Phrases text={"解約の手続きを進めてください。止めたあとも" + (until ?? "期間の終わり") + "まではRESOLUTEの通知サービスが使えます。"} />'));
  assert.ok(stop.includes('"Copy the number below, then open the cancellation form and follow the steps. You can keep using RESOLUTE alerts until " + (until ?? "the end of the paid period") + "."'));
  assert.doesNotMatch(stop, /決済番号|Payment number|card\.paymentNumber\}/, 'no 決済番号 in the stop guide');
  assert.match(stop, /\{card\.autoChargeNumber && <div className=\{styles\.resStopBox\} data-card-numbers="">/);
  assert.match(stop, /<CopyButton ja=\{ja\} value=\{card\.autoChargeNumber\}/);
  assert.ok(stop.indexOf('resStopBox') < stop.indexOf('rpFormUrl(card.stopUrl, card.paymentNumber, ja)'), 'the form link comes after the number');
  // The failed-charge (card change form) rows are unchanged: its text still asks for the two numbers.
  assert.match(fn, /\{card\.retrying && numbers\}/);
  const css = read('../app/research/account/account.module.css');
  assert.match(css, /\.page \.resStopBox\{display:flex;flex-direction:column;align-items:center;gap:8px;margin:20px 0 0;padding:14px 12px;border:1px solid #5a3a20;border-radius:14px\}/);
  assert.match(css, /\.page \.resStopLabel\{font-size:12px;color:#8c95a8\}/);
  assert.match(css, /\.page \.resStopNumber\{font-size:22px;font-weight:700;letter-spacing:\.04em/);
  assert.match(css, /\.page \.link\.resStopForm\{margin-top:18px\}/);
});

test('RESOLUTE thanks: the Japanese mail line breaks only between phrases; the other lines are unchanged', () => {
  const screen = read('../app/resolute/thanks/screen.tsx');
  assert.match(screen, /\{!en && order\?\.email && line === c\.paid\.mailTo\(order\.email\) \? <Phrases text=\{line\} \/> : line\}/);
  assert.match(read('../app/resolute/thanks/styles.module.css'), /\.lines>span\{display:block;overflow-wrap:anywhere\}/);
});

// Owner, Dec 14: the RESOLUTE stop guide's link reads 「退会フォームを開く」, the same label as PRO's (card-stop.tsx), English too.
test('RESOLUTE card stop guide link: the same 「退会フォームを開く」 / "Open cancellation form" label as PRO, same target', () => {
  const view = read('../app/research/account/account-view.tsx');
  const fn = view.slice(view.indexOf('function ResoluteCardRenewalRows('));
  const pro = read('../app/research/account/cancel/card-stop.tsx');
  assert.ok(pro.includes('{t("退会フォームを開く", "Open cancellation form")}'));
  assert.ok(fn.includes('href={rpFormUrl(card.stopUrl, card.paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("退会フォームを開く", "Open cancellation form")}</a>'));
  assert.doesNotMatch(view, /停止フォームを開く|Open stop form/);
});

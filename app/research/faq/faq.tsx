"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import Phrases from "../phrases";
import styles from "./styles.module.css";
import { SNS_URLS } from "@/lib/research/sns-links";

/** External audit F17 (Dec 12): the error-report answer links to RIZEL's X (the same account as the site's X button for each language). */
const REPORT_ERROR_JA = "私のXアカウントから連絡してください。";

const questions = [
  [
    "投資初心者でも利用できますか？",
    "Is Tech Phase suitable for beginners?",
    "もちろん利用できます。「米国株のはじめ方」も用意していますので、基礎を確認しながらご利用ください。",
    "Absolutely. Our US stock basics guide can help you get started and learn as you go."
  ],
  [
    "PRO版は月頭に契約したほうがいいですか？",
    "Should I join PRO at the start of the month?",
    "いいえ。契約日を起点とする月額制なので、月の途中からでも利用期間が短くなることはありません。",
    "No. Your monthly subscription starts on the day you join, so joining partway through a calendar month won’t shorten your access."
  ],
  [
    "PRO解約後、いつまで利用できますか？",
    "How long can I use PRO after canceling?",
    "解約後も、お支払い済みの期間が終わるまでPROを利用できます。解約すると次回の自動更新が停止します。",
    "You can keep using PRO until the end of the period you’ve paid for. Canceling stops your next automatic renewal."
  ],
  [
    "スマホとパソコンの両方で利用できますか？",
    "Can I use both my phone and computer?",
    "はい。同じアカウントでログインすれば、スマホ・パソコンの両方で利用できます。",
    "Yes. Sign in with the same account on your phone or computer."
  ],
  [
    "どの銘柄を取り扱っていますか？",
    "Which stocks do you cover?",
    "米国ハイテク株全般を取り扱っています。特に重点的に追っている銘柄は「監視22銘柄リスト」で確認できます。",
    "We cover US high-tech stocks broadly. For the companies we follow most closely, see our 22-stock watchlist."
  ],
  [
    "質問をすると必ず回答されますか？",
    "Will every question be answered?",
    "私が厳選した質問に回答します。全質問への回答はお約束できません。",
    "I choose which questions to answer. I can’t promise an answer to every question."
  ],
  [
    "送った質問は公開されますか？",
    "Will my question be visible to others?",
    "はい。投稿した質問はPRO会員全員に公開されます。個人情報の記載や、不適切な発言はお控えください。",
    "Yes. Your questions are visible to all PRO members. Please avoid personal details and inappropriate comments."
  ],
  [
    "監視する銘柄の追加や、取り上げてほしいテーマをリクエストできますか？",
    "Can I suggest stocks or topics for you to cover?",
    "はい。すべてのご要望にはお応えできませんが、同じ銘柄やテーマへのリクエストが多い場合は検討します。",
    "Yes. We can’t accommodate every request, but we’ll consider stocks and topics that many members ask for."
  ],
  [
    "掲載内容に誤りを見つけた場合、どこに連絡すればよいですか？",
    "How can I report an error?",
    "私のXアカウントから連絡してください。",
    "Please contact me on X."
  ],
  [
    "おすすめの銘柄や、買うべき銘柄を教えてもらえますか？",
    "Can you recommend a stock or tell me what to buy?",
    "投資助言に該当する恐れがあるためお答えしていません。",
    "We can't recommend specific investments or tell you what to buy."
  ],
  [
    "これは投資助言ですか？",
    "Is this investment advice?",
    "いいえ。企業調査と学習のための一般情報で、特定の銘柄の売買を勧めたり、利益を保証したりするものではありません。",
    "No. We provide general information for company research and learning, not recommendations to buy or sell specific stocks or guarantees of returns."
  ]
] as const;

export default function Faq({ phoneRequest = false }: { phoneRequest?: boolean }) {
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  // The Home Screen guide is for phones; on a computer it is left out (owner, Nov 10).
  // The server already knows from the request (page.tsx), so a phone gets the guide in the first HTML instead of having it pushed in above
  // the other answers after the page has opened (owner, Nov 18: pages that open in steps).
  const phone = useSyncExternalStore(() => () => {}, () => /iPhone|iPad|Android/.test(navigator.userAgent), () => phoneRequest);
  // Every question starts closed (owner, Dec 9). A link to #add-to-home (the account menu) opens the phone-only guide and scrolls to it once it is drawn.
  useEffect(() => {
    if (!phone || window.location.hash !== "#add-to-home") return;
    const guide = document.getElementById("add-to-home");
    if (guide instanceof HTMLDetailsElement) guide.open = true;
    guide?.scrollIntoView();
  }, [phone]);
  return <ResearchToolShell lang={lang} setLang={setLang} eyebrow="FAQ" title={ja ? "よくある質問・使い方" : "FAQ & help"} description={ja ? "利用方法、PRO会員、質問についてのご案内です。" : "Quick answers about getting started, PRO, and Ask Rizel."}>
    <nav className={styles.localNav} aria-label={ja ? "案内メニュー" : "Help menu"}><Link href="/research/learn">{ja ? "米国株のはじめ方" : "US stock basics"}</Link><span aria-current="page">{ja ? "よくある質問" : "FAQ"}</span></nav>
    <div className={styles.steps}>
      {/* First item (owner, Nov 5): how to add the app to the iPhone Home Screen. */}
      {phone && <details className={styles.card} id="add-to-home"><summary><span className={styles.number}>01</span><strong>{ja ? "ホーム画面に追加するには？" : "How do I add Tech Phase to my Home Screen?"}</strong></summary>
        <p>{ja ? <><b>iPhoneのSafari</b>で開いて、次の順に操作します。ChromeなどSafari以外で開いている場合は、アドレスをコピーして、Safariに貼り付けて開いてください。</> : <>Open the site in <b>Safari on iPhone</b> and follow these steps. If you&apos;re using Chrome or another browser, copy the address and paste it into Safari first.</>}</p>
        <ol className={styles.addSteps}>
          <li>{ja ? <>画面の下の<b>共有</b>ボタンをタップ</> : <>Tap the <b>Share</b> button at the bottom</>}</li>
          <li>{ja ? <><b>ホーム画面に追加</b>をタップ</> : <>Tap <b>Add to Home Screen</b></>}</li>
          <li>{ja ? <>右上の<b>追加</b>をタップして完了</> : <>Tap <b>Add</b> at the top right to finish</>}</li>
        </ol>
        <p>{ja ? "追加したアイコンから開いて、通知設定で通知をオンにできます。" : "Open the app from the new icon, then turn on notifications in the notification settings."}</p>
      </details>}
      {questions.map(([questionJa, questionEn, answerJa, answerEn], index) => <details className={styles.card} key={questionJa}><summary><span className={styles.number}>{String(index + (phone ? 2 : 1)).padStart(2, "0")}</span><strong>{ja ? <Phrases text={questionJa} /> : questionEn}</strong></summary><p>{index === 4 ? (ja ? <>米国ハイテク株全般を取り扱っています。特に重点的に追っている銘柄は「<Link href="/research#monitored-companies">監視22銘柄リスト</Link>」で確認できます。</> : <>We cover US high-tech stocks broadly. For the companies we follow most closely, see our <Link href="/research#monitored-companies">22-stock watch list</Link>.</>) : answerJa === REPORT_ERROR_JA ? (ja ? <>私の<a href={SNS_URLS.ja.x} target="_blank" rel="noopener noreferrer">Xアカウント</a>から連絡してください。</> : <>Please contact me on <a href={SNS_URLS.en.x} target="_blank" rel="noopener noreferrer">X</a>.</>) : ja ? answerJa : answerEn}</p></details>)}</div>
  </ResearchToolShell>;
}

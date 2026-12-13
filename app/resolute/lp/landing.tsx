import { BAR_STATE_KEY } from "@/lib/research/resolute-bar-state";
import { ownedGuardScript } from "@/lib/resolute/landing-gate";
import AlertSample from "./alert-sample";
import Book from "./book";
import OpenAtTop from "./open-at-top";
import TechPhaseBack from "./tech-phase-back";
import OwnedRedirect from "./owned-redirect";
import { Anchor, Feature, PcBar, stars } from "./parts";
import s from "./lp.module.css";
import Phrases from "../../research/phrases";
import Disclaimer from "../disclaimer";
import BuyButton from "./buy-button";
import LegalLink from "../../legal/legal-link";
import { resolutePrice, type ResolutePrice } from "@/lib/resolute/price";

// From 2027-03-01 00:00 JST the launch line and the struck-through price go and only ¥9,800 is shown (owner, Nov 2026).
function Price({ price }: { price: ResolutePrice }) {
 if (!price.launch) return <div className={s.price}>
  <p className={s.amount}><b>¥9,800</b><small>税込</small></p>
 </div>;
 return <div className={s.price}>
  <p className={s.launch}>発売記念価格 ・ 2027年2月末まで</p>
  <p className={s.amount}><del>¥9,800</del><b>¥7,980</b><small>税込</small></p>
 </div>;
}
function Buy({ price, small = false, id }: { price: ResolutePrice; small?: boolean; id?: string }) {
 return <div className={s.buy} id={id}>
  {/* The guest line belongs to the button: a purchaser sees 「購入済みです」 instead, without it (owner, Nov 30). */}
  <BuyButton language="ja" shownValue={price.value} className={small ? `${s.cta} ${s.ctaSmall}` : s.cta} note={<p className={s.guest}>ログインなしでも購入できます</p>}>RESOLUTEを手に入れる</BuyButton>
 </div>;
}
const WHAT = "RESOLUTEは相場が荒れる日でも冷静に立ち回るためのキットです。30問の診断で自分だけのルールを作り、壁紙と一冊の本にしていつも手元に置いておく。決めたラインに株価が届けばアラートが知らせてくれるので、感情で売り買いする前に立ち止まれます。";
export default function Landing({ embedded = false }: { embedded?: boolean }) {
 const price = resolutePrice("ja");
 return <div className={s.root}>
  <OpenAtTop />
  <TechPhaseBack en={false} />
  {embedded ? null : <><script dangerouslySetInnerHTML={{ __html: ownedGuardScript(BAR_STATE_KEY) }} /><OwnedRedirect /></>}
  <PcBar en={false} embedded={embedded} />
  <main className={s.lp}>
   {/* 1 ファーストビュー */}
   <section className={s.hero} id="top">
    <div className={s.mark}><Anchor className={s.anchor} /><span className={s.wordmark}>RESOLUTE</span></div>
    <p className={s.kana}>レゾリュート</p>
    <h1 className={s.catch}>暴落の夜も<br /><span className={s.catchSecond}>急騰の夜も</span><br /><em>自分のルールを守る</em></h1>
    <p className={s.lead}>相場が荒れた日に立ち戻る場所を<br />あなたのスマホに置いておくキットです。</p>
    <div className={s.phone} aria-hidden="true"><div className={s.screen}>
     <p className={s.miniBrand}>RESOLUTE</p>
     <div className={s.miniCard}><span className={s.miniHead}><span className={s.miniLab}>衝撃度チェッカー</span><span className={s.miniEn}>SHOCK GAUGE</span></span><p><Phrases text="米商務省がAI半導体の対中規制を拡大へ" /></p>{stars(4)}</div>
     <div className={s.miniCard}><span className={s.miniLab}>相場の温度計</span><div className={s.track}><i style={{ left: "66%" }} /></div></div>
     <div className={s.miniTiles}><span>迷った日の一冊</span><span>ルールのお守り</span></div>
    </div></div>
    <Price price={price} />
    <Buy price={price} id="buy" />
   </section>

   {/* 2 TWO NIGHTS */}
   <section className={`${s.sec} ${s.nights}`} id="nights">
    <p className={s.eyebrow}>TWO NIGHTS</p>
    <h2 className={s.h2}>相場には判断を誤りやすい<br />夜が2つあります。</h2>
    <article className={`${s.night} ${s.crash}`}><p className={s.tag}>CRASH</p><h3>暴落の夜</h3><p>含み損が気になって眠れない。SNSを何度も開いては不安が大きくなる。気づけば朝まで売るかどうか迷っている。</p></article>
    <article className={`${s.night} ${s.surge}`}><p className={s.tag}>SURGE</p><h3>急騰の夜</h3><p>上がり続ける株を見て、もっと入れておけばと焦る。根拠より勢いで買い増したくなる。決めていた上限をつい忘れてしまう。</p></article>
    <p className={s.closing}>どちらの夜も<br />判断を狂わせるのは<br /><em>その瞬間の感情</em>です<span className={s.hang}>。</span></p>
   </section>

   {/* 3 WHAT IS RESOLUTE */}
   <section className={`${s.sec} ${s.what}`}>
    <p className={s.eyebrow}>WHAT IS RESOLUTE</p>
    <h2 className={s.h2}>どんな相場でも<br /><span className={s.hang}>冷静に立ち回れる自分へ。</span></h2>
    <p className={`${s.body} ${s.lines}`}>{WHAT.replace("置いておく。", "置いておく。\n")}</p>
    <p className={s.pull}>暴落が来ても<br />もう慌てない。</p>
    <ol className={s.steps}>
     <li><span>01</span><b>決める</b><p>30問の診断であなたのルールができあがる</p></li>
     <li><span>02</span><b>持ち歩く</b><p>壁紙と一冊にして毎日目に入る場所へ</p></li>
     <li><span>03</span><b>知らせる</b><p>決めたラインに株価が届いた日はアラートが届く</p></li>
     <li><span>04</span><b>立ち戻る</b><p><Phrases text="暴落の夜も急騰の夜もルールへ戻る" /></p></li>
    </ol>
   </section>

   {/* 4 FEATURES */}
   <section className={s.sec} id="features">
    <p className={s.eyebrow}>FEATURES</p>
    <h2 className={s.h2}><span className={s.big}>11</span> の機能を<br />ひとつのキットに。</h2>

    <div className={s.group}>
     <p className={s.groupNo}>01 <b>決める</b></p>
     <div className={s.sample} aria-hidden="true">
      <p className={s.q}>Q 7 / 30</p>
      <p className={s.qText}>持っている株が1か月で20%下がりました。あなたはどうしますか？</p>
      <ul className={s.choices}><li>何もしない</li><li className={s.picked}>決めていた分だけ買い増す</li><li>一部を売って様子を見る</li></ul>
     </div>
     <div className={s.featureGrid}>
      <Feature title="ルール診断" text="ボタンを押すだけの30問。終わるとあなた専用の投資ルールができあがります。" />
      <Feature title="資産シミュレーション" text="下落した場合も上昇した場合も、資産がどう動くかを先に試せます。" />
      <Feature title="税金の目安" text="急騰で利益を確定する前に、手取りがいくらになるかが分かります。特定口座と一般口座の違いや損失の繰り越しまで計算します。" />
     </div>
    </div>

    <div className={s.group}>
     <p className={s.groupNo}>02 <b>持ち歩く</b></p>
     <div className={s.wallRow}>
      <div className={s.lock} aria-hidden="true"><div className={s.lockScreen}><p className={s.clock}>9:41</p><p className={s.lockBrand}>RESOLUTE</p><div className={s.lockWidget}><dl><dt>許容できる下落</dt><dd>−30%</dd><dt>1銘柄の上限</dt><dd>資産の10%</dd></dl><p className={s.lockRule}>−10%までは何もしない</p></div></div></div>
      <div className={s.wallNote}><p>ロック画面を開くたびに自分のルールが目に入ります。</p><small>タイプ4種 ・ 大きさ ・ 背景色<br />自分の写真も使えます</small></div>
     </div>
     <div className={s.featureGrid}>
      <Feature title="ルールのお守り" text="あなたのルールをロック画面の壁紙にして持ち歩けます。" />
      <div className={s.bookCard}>
       <Book />
       <p className={s.bookNote}>診断の答えから、あなただけの一冊ができます</p>
       <Feature title="迷った日の一冊" text="診断で決めたルールを一冊にまとめました。迷った日に読み返す場所です。" />
      </div>
     </div>
    </div>

    <div className={`${s.group} ${s.groupWide}`}>
     <p className={s.groupNo}>03 <b>知らせる</b></p>
     <div className={s.visualPair}>
      <AlertSample />
      <div className={s.thermo} aria-hidden="true"><p className={s.thermoWord}>やや熱い</p><p className={s.thermoIdx}>TP大型株100</p><div className={s.track}><i style={{ left: "66%" }} /></div><p className={s.thermoEnds}><span>冷えている</span><span>熱い</span></p></div>
     </div>
     <div className={s.featureGrid}>
      <Feature title="終値アラート" text="米国株を最大5銘柄まで登録できます。米国市場の終値が自分で決めたラインに届くと、選んだ朝の時間にスマホ通知でお知らせします。画面を見張る必要はありません。" />
      <Feature title="翌朝のひとこと" text="受け取りをオンにすると、アラートの翌朝に1通だけ届きます。昨日のお知らせと計画で決めたことを、ひと晩おいた頭で読み返せます。" />
      <Feature title="相場の温度計" text="いまの相場が冷えているか熱いかを5段階で表示します。急騰で浮かれそうな日にも役立ちます。" />
     </div>
    </div>

    <div className={s.group}>
     <p className={s.groupNo}>04 <b>立ち戻る</b></p>
     <div className={s.sample} aria-hidden="true">
      <div className={s.sampleHead}><span>衝撃度チェッカー</span><span className={s.miniEn}>SHOCK GAUGE</span></div>
      <ul className={s.news}>
       <li>米商務省がAI半導体の対中輸出規制を拡大する方針を発表{stars(4)}</li>
       <li>大手クラウド企業がデータセンター投資の計画を下方修正{stars(3)}</li>
      </ul>
      <div className={s.video}><span className={s.play} /><div><b>今夜のひと息</b><small>リゼルから</small></div><em>1:03</em></div>
     </div>
     <div className={s.featureGrid}>
      <Feature title="暴落の夜に開く" text="リゼルの短い動画と、あなたが決めた「やらないこと」を1画面に。今夜は決めなくていいと思い出せます。" />
      <Feature title="衝撃度チェッカー" text="その日の気になるニュースを選び、指標の実際の動きと記事の内容から★5段階の目安を出します。大きなニュースがない日は公開しません。" />
      <Feature title="リゼルの一言" text="ニュースごとに、リゼルの考え方をもとにAIが下書きした一言を添えます。公開の前にリゼルが目を通し、書き直すこともあります。" />
     </div>
    </div>
   </section>

   {/* 5 購入 */}
   <section className={`${s.sec} ${s.final}`}>
    <Anchor className={s.anchor} />
    <h2 className={s.h2}>次に相場が荒れる夜のために<br /><em>いまルールを持っておく</em></h2>
    <Price price={price} />
    <Buy price={price} />
   </section>

   {/* 6 MESSAGE */}
   <section className={`${s.sec} ${s.message}`} id="message">
    <p className={s.eyebrow}>MESSAGE</p>
    <div className={s.author}>
     {/* eslint-disable-next-line @next/next/no-img-element -- the photo is swapped for the owner's own file later */}
     <img src="/rizel-avatar.webp" alt="" width={72} height={72} />
     <div><b>リゼル</b><small>RESOLUTE 制作者</small></div>
    </div>
    <p className={s.body}>暴落相場で不安になるのも急騰相場で浮かれるのも、誰にでもあることです。そのとき慌てずにいられるかは、静かな日に自分だけのルールを決めておいたかどうかで決まります。</p>
    <p className={s.body}>RESOLUTEは、私が相場と向き合うなかで大切にしてきた考え方を誰でも使える形にしたキットです。売買のタイミングを教えるものではありません。相場が急変しても冷静に立ち回れるように、ひとつひとつ魂を込めて作りました。</p>
    <p className={s.bigGold}>もう暴落は怖くない。</p>
    <p className={s.body}>相場が荒れたら、RESOLUTEを思い出してください。</p>
    <p className={s.sign}>リゼル</p>
   </section>

   {/* 7 よくある質問 */}
   <section className={`${s.sec} ${s.faqSec}`} id="faq">
    <p className={s.eyebrow}>FAQ</p>
    <h2 className={s.h2}>よくある質問</h2>
    <div className={s.faq}>
     <details><summary>投資を始めたばかりでも使えますか？</summary><p>使えます。診断はボタンを押していくだけの30問です。難しい言葉を知らなくても、最後まで進めるように作りました。</p></details>
     <details><summary>売買タイミングや特定の銘柄は教えてくれますか？</summary><p>いいえ。RESOLUTEは売買をすすめるものではありません。あなたが自分で決めたルールを形にして、相場が動いた日にそこへ戻るための道具です。</p></details>
     <details><summary>買い切りですか？</summary><p>アラート通知・翌朝のひとこと・衝撃度チェッカー・RIZELの一言・今日やることは購入から1年間で、2年目以降は更新する形です。更新時のお支払いは5,980円、Tech Phase PRO会員は3,980円です。カードでお支払いの場合、1年後に同じカードで自動的に更新されます。PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内しますので、続けて使う方だけ更新の手続きをしてください。それ以外の機能は、一度の購入で、提供を続ける限り使えます。</p></details>
     <details><summary>2年目の更新はいくらですか？</summary><p>更新時のお支払いは5,980円です。更新の時にTech Phase PROの会員なら3,980円です。カードでお支払いの場合、1年後に同じカードで自動的に更新されます。更新日の30日前にメールでご案内します。更新日の前日まで、アカウントページから止められます。PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内しますので、更新の手続きをした時にお支払いください。</p></details>
     <details><summary>更新しないとどうなりますか？</summary><p>期限の日に通知機能が終わり、料金はかかりません。PayPal・銀行振込でお支払いの場合、手続きは不要です。カードでお支払いの場合は、更新日の前日までに自動更新を止めてください。ほかの機能はそのまま使えます。</p></details>
     <details><summary>Tech Phase PROに入っていなくても使えますか？</summary><p>使えます。FREE会員の方でも、RESOLUTEを購入すればすべての機能を使えます。</p></details>
     <details><summary>支払い方法は？</summary><p>クレジットカード、PayPal、銀行振込で支払えます。カードはVisa、Mastercard、JCB、American Express、Diners Clubが使えます。お支払いは日本円です。EUで発行されたカードは、PayPalからお支払いください。</p></details>
     <details><summary>銀行口座から払えますか？</summary><p>はい。購入画面で銀行振込を選んでください。注文から7日以内にお振り込みください。PayPalの画面で「銀行」を選んで、口座から払うこともできます。</p></details>
     <details><summary>ログインしなくても買えますか？</summary><p>買えます。購入のあとにメールで案内が届くので、そこから受け取りの手続きをしてください。</p></details>
     <details><summary>返金はできますか？</summary><p>デジタル商品のため、購入後の返金はお受けしていません。内容をご確認のうえお申し込みください。二重課金や、当方の不具合で使えない場合は返金します。</p></details>
    </div>
    <Buy price={price} small />
   </section>

   {/* 8 フッター */}
   <footer className={s.foot}>
    <nav><LegalLink doc="commerce" en={false}>特定商取引法</LegalLink><LegalLink doc="terms" en={false}>利用規約</LegalLink><LegalLink doc="privacy" en={false}>プライバシーポリシー</LegalLink></nav>
    <Disclaimer />
   </footer>
  </main>
 </div>;
}

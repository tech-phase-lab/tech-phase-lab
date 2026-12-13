import { BAR_STATE_KEY } from "@/lib/research/resolute-bar-state";
import { ownedGuardScript } from "@/lib/resolute/landing-gate";
import AlertSample from "./alert-sample";
import Book from "./book";
import OpenAtTop from "./open-at-top";
import TechPhaseBack from "./tech-phase-back";
import OwnedRedirect from "./owned-redirect";
import { Anchor, Feature, PcBar, stars } from "./parts";
import s from "./lp.module.css";
import Disclaimer from "../disclaimer";
import BuyButton from "./buy-button";
import LegalLink from "../../legal/legal-link";
import { resolutePrice, type ResolutePrice } from "@/lib/resolute/price";
import { yenNote } from "@/lib/membership/card-yen";
import PriceSwitch from "./price-switch";

// From 2027-03-01 00:00 JST the launch line and the struck-through price go and only $69 is shown (owner, Nov 2026).
function Price({ price }: { price: ResolutePrice }) {
 if (!price.launch) return <div className={s.price}>
  <p className={s.amount}><b>$69</b></p>
 </div>;
 return <div className={s.price}>
  <p className={s.launch}>Launch price · Through Feb 28, 2027</p>
  <p className={s.amount}><del>$69</del><b>$59</b></p>
 </div>;
}
// Card selected (owner, Dec 5): the card is charged in yen, so the price shows the yen amount and one line on the rate.
function YenPrice({ price }: { price: ResolutePrice }) {
 const yen = resolutePrice("ja"), usd = price.launch ? "$59" : "$69";
 return <div className={s.price} data-card-yen="">
  {yen.launch && <p className={s.launch}>Launch price · Through Feb 28, 2027</p>}
  <p className={s.amount}>{yen.launch && <del>¥9,800</del>}<b>¥{Number(yen.value).toLocaleString("en-US")}</b></p>
  <p className={s.guest}>{yenNote(usd)}</p>
 </div>;
}
function Buy({ price, small = false, id }: { price: ResolutePrice; small?: boolean; id?: string }) {
 return <div className={s.buy} id={id}>
  {/* The guest line belongs to the button: a purchaser sees "Already purchased" instead, without it (owner, Nov 30). */}
  <BuyButton language="en" shownValue={price.value} className={small ? `${s.cta} ${s.ctaSmall}` : s.cta} note={<p className={s.guest}>No account needed to buy</p>}>Get RESOLUTE</BuyButton>
 </div>;
}

export default function LandingEn({ embedded = false }: { embedded?: boolean }) {
 const price = resolutePrice("en");
 return <div className={`${s.root} ${s.en}`} lang="en">
  <OpenAtTop />
  <TechPhaseBack en={true} />
  {embedded ? null : <><script dangerouslySetInnerHTML={{ __html: ownedGuardScript(BAR_STATE_KEY) }} /><OwnedRedirect /></>}
  <PcBar en={true} embedded={embedded} />
  <main className={s.lp}>
   {/* 1 Hero */}
   <section className={s.hero} id="top">
    <div className={s.mark}><Anchor className={s.anchor} /><span className={s.wordmark}>RESOLUTE</span></div>
    <p className={s.kana}>BY RIZEL</p>
    <h1 className={s.catch}>When markets crash,{" "}<br /><span className={s.catchSecond}>when markets soar,</span><br /><em>stick to your rules.</em></h1>
    <p className={s.lead}>Keep your investing rules on your phone for days when the market gets wild.</p>
    <div className={s.phone} aria-hidden="true"><div className={s.screen}>
     <p className={s.miniBrand}>RESOLUTE</p>
     <div className={s.miniCard}><span className={s.miniHead}><span className={s.miniLab}>Shock Gauge</span><span className={s.miniAll}>All →</span></span><p>US widens curbs on AI chip exports to China</p>{stars(4)}</div>
     <div className={s.miniCard}><span className={s.miniHead}><span className={s.miniLab}>Market Gauge</span><span className={s.miniAll}>Hot</span></span><div className={s.track}><i style={{ left: "66%" }} /></div></div>
     <div className={s.miniTiles}><span>Your Rulebook</span><span>Rules Wallpaper</span></div>
    </div></div>
    <PriceSwitch usd={<Price price={price} />} yen={<YenPrice price={price} />} />
    <Buy price={price} id="buy" />
   </section>

   {/* 2 TWO NIGHTS */}
   <section className={`${s.sec} ${s.nights}`} id="nights">
    <p className={s.eyebrow}>TWO NIGHTS</p>
    <h2 className={s.h2}>Two kinds of nights{" "}<br />can cloud your judgment.</h2>
    <article className={`${s.night} ${s.crash}`}><p className={s.tag}>CRASH</p><h3>When markets crash</h3><p>Your portfolio is in the red, and you can&apos;t sleep. The more you scroll, the more worried you feel. Before you know it, it&apos;s morning and you&apos;re still deciding whether to sell.</p></article>
    <article className={`${s.night} ${s.surge}`}><p className={s.tag}>SURGE</p><h3>When markets soar</h3><p>A stock keeps climbing and you wish you&apos;d bought more. You feel like buying more just because the price keeps rising. The limit you set quietly slips your mind.</p></article>
    <p className={s.closing}>On either night,{" "}<br />what throws you off<br /><em>is how you feel in the moment.</em></p>
   </section>

   {/* 3 WHAT IS RESOLUTE */}
   <section className={`${s.sec} ${s.what}`}>
    <p className={s.eyebrow}>WHAT IS RESOLUTE</p>
    <h2 className={s.h2}>Stay level-headed{" "}<br />whatever the market does.</h2>
    <p className={s.body}>RESOLUTE is a kit for keeping your head when the market gets wild. Build your own rules with a 30-question quiz, then keep them where you&apos;ll see them every day. When a stock’s closing price reaches one of your alert levels, a phone notification prompts you to pause and revisit your rules.</p>
    <p className={s.pull}>When markets crash,<br />let your rules guide you.</p>
    <ol className={s.steps}>
     <li><span>01</span><b>Decide</b><p>Define your rules with a 30-question quiz</p></li>
     <li><span>02</span><b>Carry</b><p>Keep your rules on your lock screen and in your rulebook</p></li>
     <li><span>03</span><b>Alert</b><p>Get an alert when a stock closes at or beyond a level you set</p></li>
     <li><span>04</span><b>Return</b><p>Return to your rules through market ups and downs</p></li>
    </ol>
   </section>

   {/* 4 FEATURES */}
   <section className={s.sec} id="features">
    <p className={s.eyebrow}>FEATURES</p>
    <h2 className={s.h2}><span className={s.big}>10</span> features{" "}<br />in one kit.</h2>

    <div className={s.group}>
     <p className={s.groupNo}>01 <b>Decide</b></p>
     <div className={s.sample} aria-hidden="true">
      <p className={s.q}>Q 7 / 30</p>
      <p className={s.qText}>A stock you own is down 20% in a month. What do you do?</p>
      <ul className={s.choices}><li>Do nothing</li><li className={s.picked}>Buy more, but only if it fits my plan</li><li>Sell some and wait</li></ul>
     </div>
     <div className={s.featureGrid}>
      <Feature title="Rules Quiz" text="Tap your way through 30 questions to build a set of investing rules based on your answers." />
      <Feature title="Portfolio Simulator" text="See how your portfolio could move in a drop or a rally, before it happens." />
     </div>
    </div>

    <div className={s.group}>
     <p className={s.groupNo}>02 <b>Carry</b></p>
     <div className={s.wallRow}>
      <div className={s.lock} aria-hidden="true"><div className={s.lockScreen}><p className={s.lockDate}>Thu, Jan 15</p><p className={s.clock}>9:41</p><p className={s.lockBrand}>RESOLUTE</p><div className={s.lockWidget}><dl><dt>Decline I can tolerate</dt><dd>−30%</dd><dt>Max per stock</dt><dd>10%</dd></dl><p className={s.lockRule}>No action until −10%</p></div></div></div>
      <div className={s.wallNote}><p>Your rules, right on your lock screen.</p><small>4 styles. Customize the size and colors.<br />Use your own photo too</small></div>
     </div>
     <div className={s.featureGrid}>
      <Feature title="Rules Wallpaper" text="Turn your rules into a lock screen wallpaper and take them everywhere." />
      <div className={s.bookCard}>
       <Book locale="en" />
       <p className={s.bookNote}>Your quiz answers become a book of your own</p>
       <Feature title="Your Rulebook" text="Every rule from your quiz, gathered in one book. Open it when you’re second-guessing yourself." />
      </div>
     </div>
    </div>

    <div className={`${s.group} ${s.groupWide}`}>
     <p className={s.groupNo}>03 <b>Alert</b></p>
     <div className={s.visualPair}>
     <AlertSample locale="en" />
     <div className={s.thermo} aria-hidden="true"><p className={s.thermoLab}>Market Gauge</p><p className={s.thermoWord}>Warm</p><p className={s.thermoIdx}>TP Large Cap 100</p><div className={s.track}><i style={{ left: "66%" }} /></div><p className={s.thermoEnds}><span>Cold</span><span>Hot</span></p></div>
     </div>
     <div className={s.featureGrid}>
     <Feature title="Closing-price Alerts" text="Add up to 5 U.S. stocks. When a stock’s U.S. closing price reaches a downside or upside level you’ve set, you get a phone notification at your chosen delivery time (U.S. Eastern Time). No need to watch the market all day." />
     <Feature title="Follow-up Note" text="Turn it on and you get one short note the day after an alert, at your chosen alert time. It recaps the alert and what you planned, so you can read it with a clear head." />
     <Feature title="Market Gauge" text="Shows how cool or hot the market is on a five-point scale. Helps you put market moves in perspective." />
     </div>
    </div>

    <div className={s.group}>
     <p className={s.groupNo}>04 <b>Return</b></p>
     <div className={s.sample} aria-hidden="true">
      <div className={s.sampleHead}><span>Shock Gauge</span><span className={s.all}>See all →</span></div>
      <ul className={s.news}>
       <li>US Commerce Dept. plans wider limits on AI chip exports to China{stars(4)}</li>
       <li>A major cloud provider scales back its data center spending plan{stars(3)}</li>
      </ul>
      <div className={s.video}><span className={s.play} /><div><b>A Moment to Breathe</b><small>From RIZEL</small></div><em>1:05</em></div>
     </div>
     <div className={s.featureGrid}>
     <Feature title="When the Market Tumbles" text={'A short video from RIZEL and the "won\'t do" list you made, on one screen. A reminder that you don\'t have to decide tonight.'} />
     <Feature title="Shock Gauge" text="Picks the day’s notable news and rates it 1–5 stars based on actual index moves and the article’s content. No major news, no update." />
     <Feature title="RIZEL's Take" text="A one-line take on each story, drafted by AI from RIZEL’s way of thinking. RIZEL reads it before it goes out and sometimes rewrites it." />
     </div>
    </div>
   </section>

   {/* 5 Purchase */}
   <section className={`${s.sec} ${s.final}`}>
    <Anchor className={s.anchor} />
    <h2 className={s.h2}>Set your rules before<br /><em>the next market storm.</em></h2>
    <PriceSwitch usd={<Price price={price} />} yen={<YenPrice price={price} />} />
    <Buy price={price} />
   </section>

   {/* 6 MESSAGE */}
   <section className={`${s.sec} ${s.message}`} id="message">
    <p className={s.eyebrow}>MESSAGE</p>
    <div className={s.author}>
     {/* eslint-disable-next-line @next/next/no-img-element -- the photo is swapped for the owner's own file later */}
     <img src="/rizel-avatar.webp" alt="" width={72} height={72} />
     <div><b>RIZEL</b><small>Creator of RESOLUTE</small></div>
    </div>
    <p className={s.body}>It’s easy to feel anxious when markets crash and get carried away when prices soar. Having your own rules in place before emotions run high can help you stay grounded.</p>
    <p className={s.body}>RESOLUTE brings together what I’ve learned about staying grounded in the market in a kit anyone can use. It won’t tell you when to buy or sell. I designed every part to help you think clearly when markets move sharply.</p>
    <p className={s.bigGold}>A market crash doesn’t have to throw you off course.</p>
    <p className={s.body}>When the market gets rough, remember RESOLUTE.</p>
    <p className={s.sign}>RIZEL</p>
   </section>

   {/* 7 FAQ */}
   <section className={`${s.sec} ${s.faqSec}`} id="faq">
    <p className={s.eyebrow}>FAQ</p>
    <h2 className={s.h2}>Common questions</h2>
    <div className={s.faq}>
     <details><summary>I&apos;m new to investing. Can I use it?</summary><p>Yes. Just tap to answer 30 straightforward questions. You don’t need any investing knowledge to get started.</p></details>
     <details><summary>Will it tell me what to buy or when to sell?</summary><p>No. RESOLUTE doesn&apos;t recommend trades. It turns the rules you set into something you can hold onto, so you can come back to them when the market moves.</p></details>
     <details><summary>Is it a one-time purchase?</summary><p>Alerts, Follow-up Note, Shock Gauge, RIZEL’s Take and What to do today run for one year from purchase; from the second year they need renewal, at $39 a year or $29 for Tech Phase PRO members. If you pay by card, they renew automatically on the same card after one year. The renewal payment is 5,980 yen, or 3,980 yen for Tech Phase PRO members. If you pay with PayPal, they don’t renew automatically. We’ll email you at least 30 days before they expire, and only those who want to keep them renew. Everything else is a one-time purchase you can keep using for as long as we provide RESOLUTE.</p></details>
     <details><summary>How much does renewal cost?</summary><p>With PayPal, renewal is $39 a year, or $29 if you are a Tech Phase PRO member when you renew. You pay when you renew. With a card, it renews automatically on the same card after one year. The renewal payment is 5,980 yen, or 3,980 yen for Tech Phase PRO members. We’ll email you 30 days before the renewal date. You can stop it on your account page until the day before.</p></details>
     <details><summary>What happens if I don’t renew?</summary><p>These five features end on their expiry date and you won’t be charged. If you paid with PayPal, you don’t need to do anything. If you paid by card, stop automatic renewal by the day before the renewal date. Everything else keeps working.</p></details>
     <details><summary>Do I need Tech Phase PRO?</summary><p>No. You can purchase RESOLUTE without a Tech Phase PRO subscription. Every feature is included for the first year, with yearly renewal for the five features listed above.</p></details>
     <details><summary>How can I pay?</summary><p>You can pay by credit card or PayPal. We accept Visa, Mastercard, JCB, American Express and Diners Club. Card payments are charged in Japanese yen. If your card was issued in the EU, please pay through PayPal. With PayPal, you can also pay from a bank account.</p></details>
     <details><summary>Can I buy without an account?</summary><p>Yes. You don’t need an account to purchase. After payment, we’ll email you a link to create an account or sign in and activate your access.</p></details>
     <details><summary>Can I get a refund?</summary><p>As a digital product, RESOLUTE can&apos;t be refunded after purchase. Please review the details before you buy. We do refund double charges, or if a fault on our side stops it from working.</p></details>
    </div>
    <Buy price={price} small />
   </section>

   {/* 8 Footer */}
   <footer className={s.foot}>
    <nav className={s.footWide}><LegalLink doc="commerce" en>Legal Notice</LegalLink><LegalLink doc="terms" en>Terms of Service</LegalLink><LegalLink doc="privacy" en>Privacy Policy</LegalLink></nav>
    <Disclaimer en />
   </footer>
  </main>
 </div>;
}

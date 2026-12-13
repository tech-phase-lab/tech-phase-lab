import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const lp = ["landing-en.tsx", "alert-sample.tsx", "book.tsx"].map(file => read(`../app/resolute/lp/${file}`)).join("\n").replaceAll("&apos;", "'").replaceAll("\\'", "'");

test("the English landing copy is the approved wording (owner, Dec 5: the English review's SC-27 to SC-30 and SC-41 adopted)", () => {
  const phrases = [
    "BY RIZEL", "When markets crash,", "when markets soar,", "stick to your rules.", "Keep your investing rules on your phone for days when the market gets wild.",
    "Shock Gauge", "All →", "US widens curbs on AI chip exports to China", "Market Gauge", "Hot", "Your Rulebook", "Rules Wallpaper",
    "Launch price · Through Feb 28, 2027", "$69", "$59", "Get RESOLUTE", "No account needed to buy",
    "TWO NIGHTS", "Two kinds of nights", "can cloud your judgment.", "CRASH", "When markets crash", "SURGE", "When markets soar",
    "Your portfolio is in the red, and you can't sleep. The more you scroll, the more worried you feel. Before you know it, it's morning and you're still deciding whether to sell.",
    "A stock keeps climbing and you wish you'd bought more. You feel like buying more just because the price keeps rising. The limit you set quietly slips your mind.",
    "On either night,", "what throws you off", "is how you feel in the moment.",
    "Stay level-headed", "whatever the market does.",
    "RESOLUTE is a kit for keeping your head when the market gets wild. Build your own rules with a 30-question quiz, then keep them where you'll see them every day. When a stock’s closing price reaches one of your alert levels, a phone notification prompts you to pause and revisit your rules.",
    "let your rules guide you.", "Define your rules with a 30-question quiz", "Keep your rules on your lock screen and in your rulebook",
    "Get an alert when a stock closes at or beyond a level you set", "Return to your rules through market ups and downs",
    "10", "features", "in one kit.", "Q 7 / 30", "A stock you own is down 20% in a month. What do you do?", "Do nothing", "Buy more, but only if it fits my plan", "Sell some and wait",
    "Rules Quiz", "Tap your way through 30 questions to build a set of investing rules based on your answers.", "Portfolio Simulator", "See how your portfolio could move in a drop or a rally, before it happens.",
    "Thu, Jan 15", "9:41", "Decline I can tolerate", "Max per stock", "No action until −10%", "Your rules, right on your lock screen.", "4 styles. Customize the size and colors.", "Use your own photo too",
    "Turn your rules into a lock screen wallpaper and take them everywhere.", "Your quiz answers become a book of your own", "Every rule from your quiz, gathered in one book. Open it when you’re second-guessing yourself.",
    "5:00 PM", "Tap to open Today's alert", "Close",
    "Warm", "TP Large Cap 100", "Cold", "Closing-price Alerts",
    "Add up to 5 U.S. stocks. When a stock’s U.S. closing price reaches a downside or upside level you’ve set, you get a phone notification at your chosen delivery time (U.S. Eastern Time). No need to watch the market all day.",
    "Follow-up Note", "Turn it on and you get one short note the day after an alert, at your chosen alert time. It recaps the alert and what you planned, so you can read it with a clear head.", "Shows how cool or hot the market is on a five-point scale. Helps you put market moves in perspective.",
    "See all →", "US Commerce Dept. plans wider limits on AI chip exports to China", "A major cloud provider scales back its data center spending plan", "A Moment to Breathe", "From RIZEL", "1:05",
    "When the Market Tumbles", "A short video from RIZEL and the \"won't do\" list you made, on one screen. A reminder that you don't have to decide tonight.",
    "Shock Gauge", "Picks the day’s notable news and rates it 1–5 stars based on actual index moves and the article’s content. No major news, no update.", "RIZEL's Take", "A one-line take on each story, drafted by AI from RIZEL’s way of thinking. RIZEL reads it before it goes out and sometimes rewrites it.",
    "Set your rules before", "the next market storm.", "Creator of RESOLUTE",
    "It’s easy to feel anxious when markets crash and get carried away when prices soar. Having your own rules in place before emotions run high can help you stay grounded.",
    "RESOLUTE brings together what I’ve learned about staying grounded in the market in a kit anyone can use. It won’t tell you when to buy or sell. I designed every part to help you think clearly when markets move sharply.",
    "A market crash doesn’t have to throw you off course.", "When the market gets rough, remember RESOLUTE.",
    "Common questions", "I'm new to investing. Can I use it?", "Yes. Just tap to answer 30 straightforward questions. You don’t need any investing knowledge to get started.",
    "Will it tell me what to buy or when to sell?", "No. RESOLUTE doesn't recommend trades. It turns the rules you set into something you can hold onto, so you can come back to them when the market moves.",
    "Is it a one-time purchase?", "Alerts, Follow-up Note, Shock Gauge, RIZEL’s Take and What to do today run for one year from purchase; from the second year they need renewal, at $39 a year or $29 for Tech Phase PRO members. If you pay by card, they renew automatically on the same card after one year. The renewal payment is 5,980 yen, or 3,980 yen for Tech Phase PRO members. If you pay with PayPal, they don’t renew automatically. We’ll email you at least 30 days before they expire, and only those who want to keep them renew. Everything else is a one-time purchase you can keep using for as long as we provide RESOLUTE.",
    "How much does renewal cost?", "With PayPal, renewal is $39 a year, or $29 if you are a Tech Phase PRO member when you renew. You pay when you renew. With a card, it renews automatically on the same card after one year. The renewal payment is 5,980 yen, or 3,980 yen for Tech Phase PRO members. We’ll email you 30 days before the renewal date. You can stop it on your account page until the day before.",
    "What happens if I don’t renew?", "These five features end on their expiry date and you won’t be charged. If you paid with PayPal, you don’t need to do anything. If you paid by card, stop automatic renewal by the day before the renewal date. Everything else keeps working.", "Do I need Tech Phase PRO?",
    "No. You can purchase RESOLUTE without a Tech Phase PRO subscription. Every feature is included for the first year, with yearly renewal for the five features listed above.",
    "Can I buy without an account?", "Yes. You don’t need an account to purchase. After payment, we’ll email you a link to create an account or sign in and activate your access.",
    "Can I get a refund?", "As a digital product, RESOLUTE can't be refunded after purchase. Please review the details before you buy. We do refund double charges, or if a fault on our side stops it from working.",
    "How can I pay?", "You can pay by credit card or PayPal. We accept Visa, Mastercard, JCB, American Express and Diners Club. Card payments are charged in Japanese yen. If your card was issued in the EU, please pay through PayPal. With PayPal, you can also pay from a bank account.",
    "Legal Notice", "Terms of Service", "Privacy Policy", "<Disclaimer en />",
    "THE PERSONAL EDITION", "Rules that hold when markets shake", "Built from your answers, a book to return to", "A promise to myself", "MY RULES",
    "My investing approach", "When the news makes you want to act", "Don’t put your livelihood at the mercy of the market", "The page to open on a down day", "When in doubt, come back to this book",
    "Steady builder", "Time horizon", "10+ years", "Goal", "Steady growth", "You’re good at following a routine. Decide in advance whether to keep investing when prices fall, so you have a plan to follow.",
    "Know what makes you act", "When I buy:", "Same day each month", "Check prices:", "A few times a week", "Main holdings:", "Funds · ETFs", "Don’t let someone else’s recommendation replace your own rules.",
    "Decide what money to protect first", "Money to keep untouched", "$10,000", "Money needed within 3 years", "$0", "Available to invest", "$60,000", "Currently invested", "$20,000",
    "Never use money you need for living expenses to buy more investments.", "Use a 30% drop as the cue to review", "Loss I can tolerate", "$6,000", "3.6 months of living costs",
    "Don’t change your planned purchase amounts or limits because of one anxious day.",
  ];
  for (const phrase of phrases) assert.ok(lp.includes(phrase), `missing: ${phrase}`);
});

test("English differences: RIZEL, ten features, dollars, no tax feature, no tax or ¥ wording", () => {
  const page = read("../app/resolute/lp/landing-en.tsx");
  assert.equal((page.match(/<Feature /g) ?? []).length, 10);
  // Owner, Dec 5: the only yen on the English page is the card price (YenPrice), shown while Card is selected.
  const yenBlock = lp.slice(lp.indexOf("function YenPrice"), lp.indexOf("function Buy("));
  assert.ok(yenBlock.includes("¥") && !/Tax|税|¥|リゼル/.test(lp.replace(yenBlock, "")));
  assert.ok(!/Real-time|real-time|guarantee|never lose/i.test(lp));
});

test("the English page buys through the English checkout and stays public", () => {
  const page = read("../app/resolute/lp/landing-en.tsx");
  assert.match(page, /<BuyButton language="en"/);
  assert.ok(!/clerk/i.test(page) && !/clerk|auth\(/i.test(read("../app/resolute/lp/en/page.tsx")));
  assert.match(read("../app/resolute/page.tsx"), /params\.lang === "en"/);
});

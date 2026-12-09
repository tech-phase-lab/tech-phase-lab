// Owner, Dec 9: ハイテク速報 listed opinion takes, an "everything we know" leak round-up and a feature story as 「ニュース」. They are
// dropped (lib/research/feature-story.ts, and before translation by scripts/research/company_wire.py); real events are kept.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isNotNews, noiseSource, wireStories } from "../lib/research/wire-stories.ts";
import { FEATURE_STORY_EN } from "../lib/research/feature-story.ts";

// The owner's three rows (English original, Japanese shown) and the same kinds of pieces from the production feed of Dec 8-9.
const OWNER = [
  ["Jensen Huang's 'superpower' is also Nvidia's 'super weakness': Deepwater", "ジェンセン・フアン氏の『スーパーパワー』はエヌビディアにとって『スーパーウィークネス』でもある：ディープウォーター"],
  ["AMD Zen 6 desktop: everything we know so far about Ryzen 10000", "AMD Zen 6デスクトップ：Ryzen 10000に関するこれまでの全情報"],
  ["AI Drama — Anthropic IPO and Jensen Huang’s NVIDIA Saga", "AIドラマーアンソロピックの新規株式公開とジェンセン・フアンのエヌビディア物語"],
];
const DROPPED = [
  "CoreWeave: The Worst Of The Neoclouds (NASDAQ:CRWV)", "Elon Musk's Tesla-SpaceX mega-merger was never going to add up",
  "This tiny pink gadget from Amazon listened to my conversations for four days, and everyone else's, too", "Amazon's Robot Revolution Is Just Beginning",
  "Deepwater's Gene Munster on why Apple is behind in AI", "Opinion | Nvidia is the new Cisco", "Nvidia's moat is overstated - column",
  "AMD Ryzen 9 10950X3D benchmark leak shows big gains", "Nvidia GeForce RTX 5080 Super specs leak", "Leaked Geekbench run reveals Intel Core Ultra 400 desktop chip",
  "Ryzen 10000 rumor roundup: release date, price, specs", "The untold story of how Nvidia bet everything on CUDA", "Inside the rise of CoreWeave",
  "Jim Cramer says buy Nvidia before the Fed", "Nvidia's Achilles' heel is China", "I tried Meta's new Ray-Ban Display glasses for a week",
];
const KEPT = [
  "Micron raises fiscal Q1 guidance on HBM demand", "Goldman Sachs Slashes SanDisk Price Target to $180 From $250, Keeps Buy Rating",
  "Spotify cuts 5% of its jobs", "Nvidia’s Stumble Created an AI Leadership Void—Anthropic Just Raised $107 Billion to Fill It",
  "Anthropic restricts Claude AI models from being used to break cryptography", "AMD launches Ryzen 10000 desktop processors",
  "AMD Ryzen 10000 delayed to 2027, sources say", "Nvidia RTX 50 shortage pushes graphics card prices up", "US tightens export rules on Nvidia GeForce chips for China",
  "Photronics Reports Full Year and Fourth Quarter Fiscal 2026 Results", "Meta board ends Bosworth's officer status, retains as CTO",
  "EU court dismisses Meta challenge against EU ban on targeted advertising", "Google to install quantum computer at MIT in first on-premises deployment",
  "Supermicro Issues Statement on US Department of Justice Superseding Indictment", "Nvidia unveils Rubin Ultra at GTC conference",
  "Exclusive: Nvidia in talks to supply ‘Rubin' chips to Saudi venture", "Nscale Cans Planned Purchase of AI-Software Startup Anyscale",
  "Tesla's stock could fall another 26% now that a SpaceX merger is off the table, analyst says", "Rivian just unveiled a new robotaxi exclusively made for Uber",
  "Oracle's CEO on Its Big AI Bet: ‘The Industry's in a Bit of an Arms Race'", "Major Chip Stock Sounds Alarm on Looming U.S. Export Controls",
];

test("opinion takes, round-ups, consumer-chip leaks and feature stories are not news; events are (owner, Dec 9)", () => {
  for (const [en, ja] of OWNER) {
    assert.equal(isNotNews(en), true, en);
    assert.equal(isNotNews(ja, en), true, ja);
  }
  for (const title of DROPPED) assert.equal(isNotNews(title), true, title);
  for (const title of KEPT) assert.equal(isNotNews(title), false, title);
  // A Japanese title is judged against its English original: a feature word in the translation never drops a reported event.
  assert.equal(isNotNews("AMDが新型Ryzenを発表、これまでの全情報", "AMD launches Ryzen 10000 desktop processors"), false);
});

test("the stored rows disappear from 速報 on read, by title or by outlet", () => {
  const row = (id, titleEn, titleJa, publisher = "Reuters") => ({ id, titleEn, titleJa, publisher, origin: "third-party", source: "gnews",
    url: `https://news.google.com/rss/articles/${id}`, publishedAt: "2026-12-09T03:00:00Z" });
  const wire = { NVDA: [row("drama", ...OWNER[2], "Fair Observer"), row("deep", ...OWNER[0]), row("deal", "Nvidia agrees to buy Groq for $20 billion", "エヌビディア、グロックを200億ドルで買収で合意")],
    AMD: [row("zen", ...OWNER[1], "Notebookcheck")] };
  assert.deepEqual(wireStories(wire, "ja", new Set(["NVDA", "AMD"])).map(story => story.id), ["deal"]);
  for (const publisher of ["Fair Observer", "Notebookcheck", "Wccftech", "VideoCardz", "Deepwater Asset Management"]) {
    assert.equal(noiseSource({ publisher, source: "gnews", url: "https://news.google.com/rss/articles/x" }), true, publisher);
  }
  assert.equal(noiseSource({ publisher: "Reuters", source: "gnews", url: "https://news.google.com/rss/articles/x" }), false);
});

test("the pattern matches scripts/research/company_wire.py", () => {
  const python = readFileSync(new URL("../scripts/research/company_wire.py", import.meta.url), "utf8");
  const block = python.match(/FEATURE_STORY_EN = \(\n([\s\S]*?)\n\)/)[1];
  assert.equal([...block.matchAll(/r"([^"]*)"/g)].map(match => match[1]).join(""), FEATURE_STORY_EN.source.replaceAll("\\/", "/"));
});

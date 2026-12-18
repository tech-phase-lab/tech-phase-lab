// Owner, Dec 18 (「投資家に関係ない公式発表は外してほしい」): the 公式発表 tab listed a consumer app launch, a Google.org grant, a sustainability
// case story, an NVIDIA developer how-to and a Microsoft On the Issues threat essay. They are dropped at read time (stored rows too);
// business announcements from the same sites stay.
import test from 'node:test';
import assert from 'node:assert/strict';
import {informativeOfficial, isNotNews} from '../lib/research/news-presentation.ts';
import {listableOfficial} from '../lib/research/official-listing.ts';

const official = (title, url, publisher, translationJa) => ({
  id: url, title, url, publisher, translationJa, tickers: [publisher.startsWith('NVIDIA') ? 'NVDA' : publisher.startsWith('Microsoft') ? 'MSFT' : 'GOOGL'],
  observedAt: '2026-12-18T01:00:00Z', publishedAt: '2026-12-17T20:00:00Z',
});

const dropped = [
  official('Fine-Tune NVIDIA Nemotron 3.5 Decision with PyTorch', 'https://developer.nvidia.com/blog/fine-tune-nvidia-nemotron-3-5-decision-with-pytorch/', 'NVIDIA Developer Blog', 'PyTorchでNVIDIA Nemotron 3.5の意思決定をファインチューニングする'),
  official('Google Finance App Launches Globally on iOS with Real-Time Market Data', 'https://blog.google/products-and-platforms/products/search/google-finance-ios-app/', 'Alphabet / Google IR', 'Google FinanceアプリがiOSでグローバルに提供開始'),
  official('Google.org Launches Fund Supporting 12 Teams Validating AI-Driven Science', 'https://blog.google/company-news/outreach-and-initiatives/google-org/research-activation-fund/', 'Alphabet / Google IR', 'Google.orgが12の研究チームにAI支援の科学検証資金提供開始'),
  official('How Google Helps Cities Time Traffic Lights to Cut Emissions', 'https://blog.google/innovation-and-ai/models-and-research/google-research/green-light-ask-a-scientist-video/', 'Alphabet / Google IR', '都市の交通信号を調整し排出削減に貢献'),
  official('Microsoft Reports New AI Use in Political Propaganda and Expanding Influence', 'https://blogs.microsoft.com/on-the-issues/2026/12/17/when-propaganda-becomes-entertainment-how-ai-is-changing-foreign-influence-operations/', 'Microsoft IR', 'AI活用の政治宣伝、新たな手法と影響拡大をマイクロソフトが報告'),
  // Same kinds, other wording: a Google.org post with an investment-like headline has no override (philanthropy section).
  official('Google.org invests $30 million in AI training for nonprofits', 'https://blog.google/company-news/outreach-and-initiatives/google-org/ai-training-fund/', 'Alphabet / Google IR', 'Google.org、非営利団体のAI研修に3000万ドル'),
  official('Build a RAG agent step by step with NVIDIA NIM', 'https://developer.nvidia.com/blog/build-a-rag-agent-with-nim/', 'NVIDIA Developer Blog', 'NVIDIA NIMでRAGエージェントを構築する方法'),
];

const kept = [
  official('NVIDIA Launches Rubin CPX GPU for Massive-Context Inference', 'https://developer.nvidia.com/blog/nvidia-rubin-cpx-gpu/', 'NVIDIA Developer Blog', 'NVIDIA、大規模文脈推論向けGPU「Rubin CPX」を発表'),
  official('Google to invest $40 billion in Texas data centers', 'https://blog.google/company-news/inside-google/company-announcements/texas-investment/', 'Alphabet / Google IR', 'グーグル、テキサス州のデータセンターに400億ドル投資'),
  official('Google signs multi-year agreement with Anthropic for up to one million TPUs', 'https://blog.google/products-and-platforms/products/google-cloud/anthropic-tpu/', 'Alphabet / Google IR', 'グーグル、アンソロピックとTPU最大100万基の複数年契約'),
  official('Google files its remedies proposal in the DOJ search case', 'https://blog.google/company-news/outreach-and-initiatives/public-policy/google-remedies-proposal-dec-2024/', 'Alphabet / Google IR', 'グーグル、司法省の検索訴訟で是正案を提出'),
  official('Microsoft responds to the European Commission antitrust ruling on Teams', 'https://blogs.microsoft.com/on-the-issues/2026/12/10/european-commission-teams-ruling/', 'Microsoft IR', 'マイクロソフト、Teamsを巡る欧州委員会の独禁法判断に対応'),
  official('Microsoft announces $80 billion investment in AI data centers', 'https://blogs.microsoft.com/on-the-issues/2026/01/03/ai-infrastructure-investment/', 'Microsoft IR', 'マイクロソフト、AIデータセンターに800億ドル投資'),
  official('Microsoft and OpenAI sign a new definitive agreement', 'https://blogs.microsoft.com/blog/2026/10/28/microsoft-openai-agreement/', 'Microsoft IR', 'マイクロソフトとOpenAI、新たな最終契約を締結'),
];

test('the investor-irrelevant official posts of Dec 18 are dropped', () => {
  for (const item of dropped) {
    assert.equal(isNotNews(item), true, item.title);
    assert.equal(informativeOfficial(item), false, item.title);
    for (const lang of ['ja', 'en']) assert.equal(listableOfficial(item, lang), false, `${lang} ${item.title}`);
  }
});

test('business announcements from the same sites stay', () => {
  for (const item of kept) {
    assert.equal(isNotNews(item), false, item.title);
    assert.equal(informativeOfficial(item), true, item.title);
  }
});

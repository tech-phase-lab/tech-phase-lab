"""Dec 19 (owner: 「アンソロピックとかOpenAIとかも拾ってほしい」): Anthropic's and OpenAI's own news pages are Research Note sources.

- ANT (Anthropic, PBC; listed on Nasdaq Nov 19, 2026): www.anthropic.com/news, the HTML list of its newest posts (verified Dec 19: 200,
  about 22 posts; each post page states its date as article:published_time / JSON-LD datePublished), and its SEC 8-K filings.
- OPENAI (OpenAI, not listed): openai.com/news/rss.xml (verified Dec 19: 200, newest first, about 1,500 items since 2015). Only its
  newest 40 are read (feedItemLimit), and only its own posts (/index/...), not customer stories.
Both have scope "notes": collected for the Research Note only (no news feed, roster, push or comparison), judged by the same rules
and relevance check, and written under the same article checks as every other company.
"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import monitor  # noqa: E402


def rss(count):
    items = ''.join(f'<item><title>Post {i}</title><link>https://openai.com/index/post-{i}</link>'
                    f'<pubDate>Fri, 18 Dec 2026 10:00:00 GMT</pubDate></item>' for i in range(count))
    items += ('<item><title>Qodo reviews code faster</title><link>https://openai.com/business/customer-stories/qodo</link>'
              '<pubDate>Fri, 18 Dec 2026 10:00:00 GMT</pubDate></item>')
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>OpenAI News</title>{items}</channel></rss>'.encode()


class AiSourcesTests(unittest.TestCase):
    def test_both_are_research_note_only_companies(self):
        for ticker, index in (('ANT', 'https://www.anthropic.com/news'), ('OPENAI', 'https://openai.com/news/rss.xml')):
            with self.subTest(ticker):
                provider = monitor.PROVIDERS[ticker]
                self.assertEqual(provider['scope'], 'notes')
                self.assertEqual(provider['indexUrl'], index)
                self.assertIn(index.split('/')[2], provider['allowedHosts'])
        # Anthropic's 8-K filings (CIK 0002130357, Anthropic, PBC) beside its news page; OpenAI files nothing with the SEC.
        self.assertEqual(monitor.PROVIDERS['ANT']['supplementalSources'][0]['cik'], '0002130357')
        self.assertEqual(monitor.PROVIDERS['OPENAI']['allowedHosts'], ['openai.com'])

    def test_anthropic_posts_count_and_its_topic_pages_do_not(self):
        for path in ('/news/anthropic-prices-initial-public-offering', '/news/expanding-partnership-gsa', '/news/model-hardware-standard-arm'):
            self.assertEqual(monitor.article_url('https://www.anthropic.com' + path, 'ANT'), 'https://www.anthropic.com' + path)
        for path in ('/news', '/news/', '/news/product', '/news/announcements', '/news/policy', '/research/some-paper'):
            self.assertIsNone(monitor.article_url('https://www.anthropic.com' + path, 'ANT'))
        self.assertIsNone(monitor.article_url('https://claude.com/news/anything', 'ANT'))

    def test_the_anthropic_list_page_gives_its_posts(self):
        page = ('<html><body><a href="/news/product">Product</a><a href="/news/anthropic-prices-initial-public-offering">Anthropic prices '
                'initial public offering</a><a href="/news/ipo-close">IPO closes</a><a href="https://claude.ai/">Try Claude</a></body></html>')
        links = monitor.discover_links(page.encode(), 'text/html', 'ANT', {'url': 'https://www.anthropic.com/news', 'format': 'html'})
        self.assertEqual(sorted(links), ['https://www.anthropic.com/news/anthropic-prices-initial-public-offering',
                                         'https://www.anthropic.com/news/ipo-close'])

    def test_openai_reads_its_newest_forty_own_posts_only(self):
        links = monitor.feed_links(rss(45), 'OPENAI', 'application/rss+xml', 'https://openai.com/news/rss.xml')
        self.assertEqual(sorted(links), sorted(f'https://openai.com/index/post-{i}' for i in range(40)))
        self.assertEqual(links['https://openai.com/index/post-0']['publishedOn'], '2026-12-18')
        self.assertIsNone(monitor.article_url('https://openai.com/business/customer-stories/qodo', 'OPENAI'))

    def test_other_feeds_are_not_cut(self):
        self.assertNotIn('feedItemLimit', monitor.PROVIDERS['AAPL'])
        body = rss(45).replace(b'https://openai.com/index/', b'https://www.apple.com/newsroom/2026/12/')
        self.assertEqual(len(monitor.feed_links(body, 'AAPL', 'application/rss+xml', 'https://www.apple.com/newsroom/rss-feed.rss')), 45)

    def test_the_research_note_collects_their_releases(self):
        tickers = [t for t, provider in monitor.PROVIDERS.items() if provider.get('scope') in ('earnings', 'notes')]
        self.assertIn('ANT', tickers)
        self.assertIn('OPENAI', tickers)


if __name__ == '__main__':
    unittest.main()

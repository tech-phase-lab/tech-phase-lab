"""PRO audit on production, Nov 29 2026: ハイテク速報 headline text and shopping deals."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import news_policy  # noqa: E402

# Seen on production (X · Nebius official), as the X API sends it.
NEBIUS_LONG = ("Preparing for the most agent-heavy Black Friday yet. Shopify’s Andrew McNamara and Nebius’s Andrew Eliseev "
               "discuss AI shopping traffic, compute capacity, and getting retailers ready for the rush.")
NEBIUS_AMP = ("From seed to growth: why partnerships matter. Jen Hoskins, Startups Global Head of Partnerships &amp; Cloud at @NVIDIAAI, "
              "on helping founders access compute")


class DisplayHeadlineTests(unittest.TestCase):
    def test_html_entities_are_decoded(self):
        self.assertIn('Partnerships & Cloud', news_policy.headline(NEBIUS_AMP))
        self.assertNotIn('&amp;', news_policy.display_headline(NEBIUS_AMP))
        self.assertEqual(news_policy.headline('AT&amp;T &lt;b&gt; &quot;5G&quot;'), 'AT&T <b> "5G"')

    def test_a_long_headline_ends_at_a_whole_word_with_an_ellipsis(self):
        self.assertGreater(len(news_policy.headline(NEBIUS_LONG)), 180)
        shown = news_policy.display_headline(NEBIUS_LONG)
        self.assertLessEqual(len(shown), 180)
        self.assertTrue(shown.endswith('…'))
        # Before: "...and getting retailers read" (the word "ready" cut).
        self.assertTrue(shown.endswith('getting retailers…'), shown)
        self.assertTrue(news_policy.headline(NEBIUS_LONG).startswith(shown[:-1]))

    def test_short_and_spaceless_headlines(self):
        self.assertEqual(news_policy.display_headline('Nvidia reports record revenue'), 'Nvidia reports record revenue')
        exact = 'a' * 180
        self.assertEqual(news_policy.display_headline(exact), exact)
        japanese = 'エヌビディア' * 40
        shown = news_policy.display_headline(japanese)
        self.assertEqual(len(shown), 180)
        self.assertTrue(shown.endswith('…'))

    def test_the_collector_and_the_release_bridge_use_the_same_display_headline(self):
        root = Path(__file__).resolve().parents[1] / 'scripts' / 'research'
        self.assertIn("display_title = news_policy.display_headline(row['title'])", (root / 'signals.py').read_text())
        self.assertIn("news_policy.display_headline(row['title']) == item['title']", (root / 'official_release_bridge.py').read_text())


class RetailDealTests(unittest.TestCase):
    def test_shopping_deals_are_dropped_before_translation(self):
        for title in (
            'Black Friday Nintendo deals are still live: We found Switch 2 consoles, games, and accessories on sale',
            'SanDisk Extreme PRO CFexpress Type B Memory Card Drops by $111 for Cyber Monday',
            'Forget Sky-High Storage Prices, SanDisk 1TB Extreme Portable SSD Is Now at an All-Time Low on Amazon',
            'Microsoft Surface Laptop 8 with 2.3K 120 Hz touchscreen, Snapdragon X2 Elite drops to lowest price yet on Amazon',
        ):
            self.assertTrue(company_wire.hidden_title(title), title)

    def test_business_deals_are_kept(self):
        for title in (
            'Palantir signs $300 million deal with Poland to bring AI to military operations',
            'Black Friday Online Spending Hits $13.1 Billion: How ChatGPT, Google Gemini Are Changing the Way Americans Shop',
            "Bloom Energy's $367 Million Quanta Deal Puts a Number on the Hype",
        ):
            self.assertFalse(company_wire.hidden_title(title), title)


if __name__ == '__main__':
    unittest.main()

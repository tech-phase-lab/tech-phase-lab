"""Dec 18 (owner approved docs/research-note-provider-candidates-2026-12-18.json): 11 new companies and the newsrooms of INTC, KLAC and
SNOW are Research Note sources. Each reads its own official newsroom (a Q4 press-release list with full bodies, or a press-release RSS)
beside its SEC 8-K filings."""
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import japanese_names  # noqa: E402
import monitor  # noqa: E402

CANDIDATES = json.loads((ROOT / 'docs/research-note-provider-candidates-2026-12-18.json').read_text())['candidates']
# A page of each company's own list, as the verified fetch on Dec 18 returned it.
SAMPLES = {
    'SMCI': '/news/news-details/2026/Supermicro-Pioneers-Ultra-Capacity-20PB-Petascale-All-Flash-Storage-Server/default.aspx',
    'CSCO': '/news/news-details/2026/Cisco-Launches-Security-Operations-Solution-with-AWS/default.aspx',
    'CIEN': '/news/news-details/2026/Ciena-Reports-Fiscal-Fourth-Quarter-2026-and-Year-End-Financial-Results/default.aspx',
    'SNPS': '/news/news-details/2026/Synopsys-to-Showcase-AI-Powered-Engineering-Advancements-at-CES-2027/default.aspx',
    'CDNS': '/news/news-details/2026/Cadence-to-Participate-in-Upcoming-Investor-Conferences/default.aspx',
    'ENTG': '/news/news-details/2026/Entegris-Announces-Major-Expansion-of-CMP-Pad-Manufacturing-Capacity/default.aspx',
    'RMBS': '/press-releases/press-release-details/2026/Rambus-Reports-Third-Quarter-2026-Financial-Results/default.aspx',
    'GLW': '/news-and-events/news/news-details/2026/Corning-Appoints-Daniel-Eggers-to-Its-Board-of-Directors/default.aspx',
    'P': '/news-and-events/press-releases/press-release-details/2026/Everpure-Announces-Third-Quarter-Fiscal-2027-Financial-Results/default.aspx',
    'NTAP': '/news/news-details/2026/NetApp-Reports-Second-Quarter-of-Fiscal-Year-2027-Results/default.aspx',
    'SNOW': '/news/news-details/2026/Snowflake-Expands-Microsoft-Collaboration/default.aspx',
    'EQIX': '/news-events/press-releases/detail/1133/u-p-d-a-t-e---equinix-inc',
    'INTC': '/news-events/press-releases/detail/1788/intel-corporation-to-participate-in-upcoming-investor',
    'KLAC': '/news-events/press-releases/detail/525/kla-announces-upcoming-investor-webcasts',
}


class NewSourcesTests(unittest.TestCase):
    def test_every_approved_company_reads_its_verified_newsroom_beside_sec(self):
        self.assertEqual(sorted(SAMPLES), sorted(c['ticker'] for c in CANDIDATES))
        for ticker, path in SAMPLES.items():
            with self.subTest(ticker):
                provider = monitor.PROVIDERS[ticker]
                # Its releases reach the Research Note (collected_releases); the 11 new ones are on no other list (scope "notes").
                self.assertEqual(provider['scope'], 'earnings' if ticker in ('INTC', 'KLAC', 'SNOW') else 'notes')
                [newsroom] = provider['parallelSources']
                self.assertEqual(newsroom['minPollSeconds'], 600)
                host = newsroom['url'].split('/')[2]
                self.assertIn(host, provider['allowedHosts'])
                self.assertEqual(monitor.article_url(f'https://{host}{path}', ticker), f'https://{host}{path}')
                self.assertIsNone(monitor.article_url(f'https://{host}/', ticker))
                # SEC 8-K filings stay collected.
                self.assertTrue(any(s['format'] == 'sec-json' for s in provider['supplementalSources']))
                self.assertTrue(any(r['host'] == 'www.sec.gov' for r in provider['articleRules']))
                if newsroom['format'] == 'news-json':
                    self.assertEqual((newsroom['bodyKey'], newsroom['dateKey']), ('Body', 'PressReleaseDate'))

    def test_a_q4_list_gives_dated_releases_with_their_text(self):
        source = monitor.PROVIDERS['SMCI']['parallelSources'][0]
        body = json.dumps({'GetPressReleaseListResult': [{
            'Headline': 'Supermicro Pioneers Ultra Capacity Storage', 'PressReleaseDate': '12/17/2026 09:00:00', 'LinkToDetailPage': SAMPLES['SMCI'],
            'Body': '<p>' + 'Super Micro Computer, Inc. today announced a new storage server for AI workloads. ' * 6 + '</p>'}]}).encode()
        [(url, detail)] = monitor.news_json_links(body, 'SMCI', source).items()
        self.assertEqual(url, 'https://ir.supermicro.com' + SAMPLES['SMCI'])
        self.assertEqual(detail['publishedOn'], '2026-12-17')
        self.assertIn('storage server', detail['inlineText'])

    def test_each_company_has_one_japanese_spelling(self):
        for ticker in SAMPLES:
            with self.subTest(ticker):
                self.assertIn(monitor.PROVIDERS[ticker]['name'], japanese_names.NAMES)


if __name__ == '__main__':
    unittest.main()

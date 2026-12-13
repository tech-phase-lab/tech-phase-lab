"""Owner, Dec 13: weekly round-ups and previews, a minor robotaxi service-area change and a third party's apology for hosting the company
are dropped before translation (WEEKLY_ROUNDUP_EN, ROUNDUP_LIST_EN, ROBOTAXI_AREA_EN and THIRD_PARTY_REACTION_EN in
scripts/research/company_wire.py, the same patterns as lib/research/side-stories.ts); real news is kept."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402

OWNER = (
    'US Stocks This Week: Broadcom, Chewy, AVAV Rally',
    'Tech News to Watch This Week: Nvidia, Broadcom, Adobe in Focus',
    'Waymo expands Tampa service area',
    "Brooklyn's Pioneer Works says it's ‘deeply sorry' for hosting Palantir party",
)
DROPPED = (
    'Fed Interest Rates, Home Sales, Broadcom, Costco, Toll Brothers, Lululemon, and More to Watch This Week',
    'Jensen Huang Faces Congress, Elon Musk Mocks SPCX-TSLA Merger Collapse, Sundar Pichai Bets On Quantum: Mag 7 Voices This Week',
    'Key Technology News This Week: Spotlight on Micron, Nvidia, and Accenture',
    "Tampa Waymo expansion grows city's driverless ride coverage to 90+ square miles",
    'Tesla expands Austin robotaxi service area again',
    'Artists boycott Pioneer Works after it hosted Palantir holiday party',
)
KEPT = (
    'Broadcom forecasts first-quarter revenue above estimates on AI chip demand',
    'Chip stocks: Nvidia, AMD and Intel fall on new export curbs',
    'Nvidia shares fell 5% this week amid China worries',
    'Waymo launches fully driverless rides in Miami',
    'Waymo expands to Dallas, Houston and San Antonio',
    'Microsoft apologizes for Azure outage',
    'Palantir wins $1 billion Army contract',
    'Palantir CEO Karp defends ICE work after protests',
    'Tampa Bay Federal Credit Union Selects Alkami to Transform Its Digital Banking Experience',
    'Elon Musk: Tesla, SpaceX and xAI will not merge this year',
)


class SideStoryTests(unittest.TestCase):
    def test_the_owner_rows_and_the_same_kinds_are_hidden(self):
        for title in OWNER + DROPPED:
            self.assertTrue(company_wire.hidden_title(title), title)

    def test_real_news_is_kept(self):
        for title in KEPT:
            self.assertFalse(company_wire.hidden_title(title), title)

    def test_hidden_rows_are_never_sent_to_the_model(self):
        for ticker, title in zip(('AVGO', 'AVGO', 'GOOGL', 'PLTR'), OWNER):
            row = {'ticker': ticker, 'title': title, 'source': 'stocknews', 'publisher': 'TechCrunch'}
            self.assertTrue(company_wire.locally_rejected(row, ticker), title)


if __name__ == '__main__':
    unittest.main()

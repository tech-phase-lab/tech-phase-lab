"""Dec 19 (#1597 live, 06:04-06:20 UTC: ~25 Research Note drafts, none accepted; note-body-lane chose one MACRO-FED page every 30-60 s).

- unnamed-ticker: the macro prompt asks for FRB, and 「連邦準備制度理事会（FRB）」 was refused because the Fed's text never writes "FRB".
  An abbreviation of words the text writes in a row, or the publisher's own (FRB, FOMC), is not a ticker; an invented ticker still is.
- note-body-lane: one source's many short pages filled the 40-row list (OpenAI never chosen); each source is now read on its own.
"""
from datetime import datetime, timezone
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import monitor  # noqa: E402
import research_note_article as r  # noqa: E402
import service  # noqa: E402

BODY = ('The Federal Open Market Committee approved the following statement for release by a 12-0 vote:\n'
        'The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent, '
        "in support of the Federal Reserve's dual mandate. The Committee is continuing its policy of maintaining ample reserves in the "
        'banking system. Economic activity is expanding at a strong pace. While uncertainty remains elevated, domestic spending has been '
        'resilient. Job gains have kept pace with the workforce, and the unemployment rate has changed little. Productivity growth is strong, and capital investment is robust. '
        "Inflation remains elevated. Today's policy action will help support a timely return of inflation to the Committee's 2 percent "
        'goal. The Committee will deliver price stability. Lenders said large language models were discussed.')


def draft(extra=''):
    return {'publish': True,
            'headline': {'ja': 'FRB、政策金利を0.25%ポイント引き上げ4〜4.25%に', 'en': 'Fed raises the target range by 1/4 point'},
            'announced': {'ja': ('米連邦準備制度理事会（FRB）の連邦公開市場委員会（FOMC）は政策金利の誘導目標レンジを0.25%ポイント引き上げ、4〜4.25%とした。'
                                 '声明は12対0の全会一致で承認された。声明は経済活動が力強いペースで拡大し、生産性の伸びが強く設備投資も堅調だとしている。'
                                 'インフレは依然として高い水準にあり、今回の措置は2%目標へのインフレの適時の回帰を支えると説明した。'
                                 '委員会は銀行システムで十分な準備預金を維持する方針を続け、物価の安定を実現するとしている。'
                                 '不確実性は高いままだが、国内の支出は底堅く推移しているとも述べた。'),
                          'en': ('The Committee raised the target range by 1/4 percentage point to 4 to 4-1/4 percent by a 12-0 vote. '
                                 'It says economic activity is expanding at a strong pace and inflation remains elevated.'),
                          'quotes': ['The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point']},
            'numbers': [{'label': {'ja': '誘導目標レンジ', 'en': 'Target range'}, 'value': {'ja': '4〜4-1/4%', 'en': '4 to 4-1/4 percent'},
                         'quote': 'by 1/4 percentage point to 4 to 4-1/4 percent'}],
            'points': [{'ja': '今回の変更点は金利の引き上げで、声明は今回の措置がインフレの2%目標への回帰を支えると明記した。生産性と設備投資についての評価も示し、経済活動が力強いペースで拡大しているとの認識をあわせて述べた。' + (extra or '大規模言語モデル（LLM）にも触れた。'),
                        'en': 'The change is the increase, which the statement says supports a return of inflation to 2 percent.',
                        'quotes': ["Today's policy action will help support a timely return of inflation to the Committee's 2 percent goal"]},
                       {'ja': '株式投資家にとっては、政策金利の引き上げが借り入れコストと債券利回りを通じて資金調達環境に関わる点が要点となる。声明は準備預金を十分に保つ方針を続けるとし、資金供給の枠組みは変えていないことも読み取れる。',
                        'en': 'For investors, a higher policy rate bears on financing conditions through borrowing costs and bond yields.',
                        'quotes': ['The Committee is continuing its policy of maintaining ample reserves in the banking system']},
                       {'ja': '雇用面について声明は、雇用の増加が労働力の伸びに見合うペースで続き、失業率はほとんど変化していないと記している。次の会合の声明で、この雇用と失業率についての見方が書き換えられるかどうかを確かめることが次の確認点になる。',
                        'en': 'On jobs, the statement says job gains have kept pace with the workforce and the unemployment rate has changed little.',
                        'quotes': ['Job gains have kept pace with the workforce, and the unemployment rate has changed little']}],
            'related': []}


class AbbreviationTests(unittest.TestCase):
    def test_frb_and_initials_of_the_texts_words_are_not_tickers(self):
        article = r.validate(draft(), BODY, 'MACRO-FED', 'Federal Reserve issues FOMC statement', needs_headline=True)
        self.assertIn('（FRB）', article['announced']['ja'])

    def test_an_invented_ticker_is_still_refused(self):
        with self.assertRaises(r.Rejected) as caught:
            r.validate(draft('関連銘柄にエヌビディア（NVDA）がある。'), BODY, 'MACRO-FED', 'Federal Reserve issues FOMC statement',
                       needs_headline=True)
        self.assertEqual(str(caught.exception), 'unnamed-ticker')
        self.assertEqual(caught.exception.tickers, ('NVDA',))

    def test_initials_take_capitalized_runs_and_short_lower_case_runs_only(self):
        found = r.text_initials('the Federal Open Market Committee met; large language models now very difficult anyway')
        self.assertIn('FOMC', found)
        self.assertIn('LLM', found)
        self.assertNotIn('NVDA', found)


class NoteBodyLaneTests(unittest.TestCase):
    def test_many_short_pages_of_one_source_do_not_starve_another(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'db.sqlite'
            with monitor.connect(path) as db:
                oai = 'https://openai.com/index/introducing-gpt-live-1-2'
                monitor.add_source(db, 'OPENAI', oai, published_on='2026-12-18', title='Introducing GPT-Live-1.2')
                db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (oai, 'OPENAI', '2026-12-18T00:00:00+00:00'))
                for i in range(45):
                    url = f'https://www.federalreserve.gov/newsevents/pressreleases/monetary202612{i:02d}a.htm'
                    monitor.add_source(db, 'MACRO-FED', url, published_on='2026-12-19', title=f'Notice {i}')
                    db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)',
                               (url, 'MACRO-FED', f'2026-12-19T04:{i:02d}:00+00:00'))
                db.execute('UPDATE sources SET next_fetch_at=NULL')
                db.commit()
            owner = mock.MagicMock()
            owner.db_path = path
            owner.read_only_connection = lambda: service.AutomaticMonitor.read_only_connection(owner)
            now = datetime(2026, 12, 19, 5, 0, tzinfo=timezone.utc)
            rows = service.AutomaticMonitor.note_body_rows(owner, now=now)
            self.assertEqual([row['ticker'] for row in rows], ['MACRO-FED', 'OPENAI'])
            # a page the lane already chose (NOTE_BODY_RETRY) is passed as excluded, and the lane moves on to the next one
            first = rows[0]['url']
            again = service.AutomaticMonitor.note_body_rows(owner, excluded_urls={first}, now=now)
            self.assertNotEqual(again[0]['url'], first)
            self.assertEqual(again[0]['ticker'], 'MACRO-FED')


if __name__ == '__main__':
    unittest.main()

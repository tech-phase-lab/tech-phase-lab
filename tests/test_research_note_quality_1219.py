"""Dec 19 (after #1599 went live at 07:05 UTC; the lane had used its 200 daily calls with no article accepted).

- OpenAI: a post whose h1 carries inline annotation text ("How we builtbuiltverb → interface Intelligent UI in ChatGPT") failed
  article-response-title-mismatch, so its body was never stored. openai.com pages are identified by their canonical address and an
  og:title equal to the listed title; a page without them, or with another og:title, is still refused.
- length: a release with too few of its own sentences (an FRB minutes notice that only links to the minutes) is recorded thin without
  a model call.
- repeated / empty-phrase: the prompts ask for changes only when comparing with an earlier statement, for points that never restate
  announced, and for a "next check" that ends on the item itself. The checks are unchanged.
- Drafts written to those rules for the Dec 9 FOMC statement (with the Oct 28 statement for comparison), an OpenAI post and a Meta
  release pass the unchanged checks (quality-1219-drafts.json; real page texts, hand-written drafts, not the model's output).
"""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import monitor  # noqa: E402
import research_note_article as r  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / 'fixtures/research-note-article'
DRAFTS = json.loads((FIXTURES / 'quality-1219-drafts.json').read_text())
OAI = 'https://openai.com/index/how-we-built-intelligent-ui'
OAI_TITLE = 'How we built Intelligent UI in ChatGPT'
PARAGRAPH = 'Intelligent UI lets ChatGPT render interactive interfaces inside a conversation when a task needs them. ' * 20


def openai_page(og_title=OAI_TITLE, canonical=OAI + '/'):
    link = f'<link rel="canonical" href="{canonical}"><meta property="og:url" content="{canonical}">' if canonical else ''
    return (f'<!doctype html><html><head><title>{OAI_TITLE} | OpenAI</title>{link}'
            f'<meta property="og:title" content="{og_title}"><meta property="og:site_name" content="OpenAI"></head><body>'
            '<h1>How we <span>built<em>built</em><small>verb → interface</small></span> Intelligent UI in ChatGPT</h1>'
            f'<article><p>{PARAGRAPH}</p></article></body></html>').encode()


def row(url=OAI, title=OAI_TITLE, ticker='OPENAI'):
    return {'url': url, 'ticker': ticker, 'title': title, 'content_type': None, 'sha256': None, 'extracted_text': None,
            'extracted_chars': None, 'response_etag': None, 'response_last_modified': None, 'extractor_version': None}


class OpenAIIdentityTests(unittest.TestCase):
    def collect(self, page, source=None):
        return monitor.collect_source(source or row(), transport=lambda url, ticker, *a, **k: (page, 'text/html'))

    def test_a_decorated_heading_is_accepted_by_canonical_address_and_og_title(self):
        result = self.collect(openai_page())
        self.assertIn('render interactive interfaces', result['extractedText'])

    def test_another_og_title_or_a_missing_canonical_is_still_refused(self):
        with self.assertRaisesRegex(ValueError, 'article-response-title-mismatch'):
            self.collect(openai_page(og_title='A different OpenAI post'))
        with self.assertRaisesRegex(ValueError, 'article-response-identity-mismatch'):
            self.collect(openai_page(canonical=None))
        with self.assertRaisesRegex(ValueError, 'article-response-identity-mismatch'):
            self.collect(openai_page(canonical='https://openai.com/index/another-post/'))

    def test_other_hosts_keep_the_strict_heading_check(self):
        page = openai_page().replace(b'openai.com/index/how-we-built-intelligent-ui', b'blogs.microsoft.com/blog/2026/12/18/ui')
        source = row(url='https://blogs.microsoft.com/blog/2026/12/18/ui', ticker='MSFT')
        with self.assertRaisesRegex(ValueError, 'article-response-title-mismatch'):
            self.collect(page, source)


MINUTES_NOTICE = '''Federal Reserve Board - Minutes of the Federal Open Market Committee, October 27-28, 2026
Skip to main content
An official website of the United States Government
A .gov website belongs to an official government organization in the United States.
A lock () or https:// means you've safely connected to the .gov website. Share sensitive information only on official, secure websites.
Press Release
November 18, 2026
Minutes of the Federal Open Market Committee, October 27-28, 2026
For release at 2:00 p.m. EST
The Federal Reserve on Wednesday released the minutes of the Federal Open Market Committee meeting that was held on October 27–28, 2026.
The minutes for each regularly scheduled meeting of the Committee are generally published three weeks after the day of the policy decision. The descriptions of economic and financial conditions contained in these minutes are based solely on the information that was available to the Committee at the time of the meeting.
The minutes can be viewed on the Board's website.
For media inquiries, e-mail [email protected] or call 202-452-2955.
Minutes of Federal Open Market Committee
October 27–28, 2026: HTML | PDF
Last Update:
November 18, 2026
'''


class ThinSourceTests(unittest.TestCase):
    def test_a_notice_that_only_links_to_the_minutes_is_thin_and_real_texts_are_not(self):
        self.assertLess(r.source_fact_chars(MINUTES_NOTICE), r.MIN_SOURCE_FACT_CHARS)
        self.assertTrue(r.thin_source(MINUTES_NOTICE))
        for name in DRAFTS:
            self.assertFalse(r.thin_source(DRAFTS[name]['body']), name)
        # the GOOGL post an article was written from (Dec 3) stays above the line
        self.assertFalse(r.thin_source((FIXTURES / 'googl-pqc-body.txt').read_text()))

    def test_a_single_long_line_with_a_link_is_not_dropped_whole(self):
        text = ' '.join(f'The company said system number {i} ships to customers in the first quarter with twice the memory.'
                        for i in range(12))
        self.assertGreaterEqual(r.source_fact_chars(text + ' See https://example.com for details.'), r.MIN_SOURCE_FACT_CHARS)

    def test_a_thin_source_is_recorded_without_a_call(self):
        source = {'id': 'ir-release-1', 'ticker': 'MACRO-FED', 'url': 'https://www.federalreserve.gov/newsevents/pressreleases/'
                  'monetary20261118a.htm', 'title': 'Minutes of the Federal Open Market Committee, October 27-28, 2026',
                  'body': MINUTES_NOTICE, 'meta': {'ticker': 'MACRO-FED', 'title': None}}
        calls = []
        env = {'RESEARCH_NOTE_ARTICLES_ENABLED': 'true'}
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(r, 'configuration', return_value=('key', 'model', 600)), \
                mock.patch.object(r, 'backfill_note_events', return_value={}), \
                mock.patch.object(r, 'note_sources', return_value=[source]), \
                mock.patch('sys.stdout'):
            path = str(Path(tmp) / 'research.sqlite3')
            state = r.run_once(path, lambda payload, key: calls.append(payload), env=env)
            import official_research
            with official_research.connect(path) as db:
                saved = db.execute('SELECT state, reason FROM research_note_articles').fetchall()
        self.assertEqual(state, 'thin')
        self.assertEqual(calls, [])
        self.assertEqual([tuple(x) for x in saved], [('thin', 'thin-source')])


class PromptTests(unittest.TestCase):
    def test_the_macro_prompt_asks_for_changes_only_and_points_that_add_facts(self):
        self.assertIn('Compare by changes only', r.MACRO_POLICY)
        self.assertIn('never restate a sentence or a fact of the earlier release', r.MACRO_POLICY)
        self.assertIn('never restate the decision, a figure or a sentence of announced', r.MACRO_POLICY)
        for policy in (r.POLICY, r.MACRO_POLICY):
            self.assertIn('次の確認点は', policy)
            self.assertIn('never as 〜が注目される', policy)
        self.assertIn('wording that changed', r.FEEDBACK['repeated'])


class DraftTests(unittest.TestCase):
    def test_drafts_written_to_the_new_rules_pass_the_unchanged_checks(self):
        for name, case in DRAFTS.items():
            article = r.validate(case['draft'], case['body'], case['ticker'], case['title'], needs_headline=True)
            self.assertTrue(r.MIN_JA_CHARS <= r.article_length(article) <= r.MAX_JA_CHARS, name)

    def test_restating_the_previous_statement_is_still_refused(self):
        case = json.loads(json.dumps(DRAFTS['fomc-2026-12-09']))
        case['draft']['points'][0]['ja'] += '前回声明では、経済活動は力強いペースで拡大し、生産性の伸びが強く設備投資も堅調で、国内支出は底堅いとしていた。'
        with self.assertRaises(r.Rejected) as caught:
            r.validate(case['draft'], case['body'], case['ticker'], case['title'], needs_headline=True)
        self.assertEqual(str(caught.exception), 'repeated')


if __name__ == '__main__':
    unittest.main()

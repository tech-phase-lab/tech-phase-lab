"""Translation failure rate per lane and the operator alert (owner, Dec 1: 「翻訳に関しても一体何回失敗するわけ？」)."""
from datetime import datetime, timezone
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import headline_translation
import incident_delivery
import monitor
import translation_health

NOW = 1_800_000_000.0


class TranslationHealthTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'db.sqlite'
        monitor.connect(self.path).close()
        with headline_translation.connect(self.path) as db:
            headline_translation.schema(db)

    def calls(self, source, done, failed, at=NOW - 600):
        with headline_translation.connect(self.path) as db, db:
            for index, state in enumerate(['done'] * done + ['failed'] * failed):
                db.execute('INSERT INTO signal_headline_translation_calls(at,source_id,sha,model,state,lease) VALUES(?,?,?,?,?,?)',
                           (at, source, 'sha%d' % index, 'm', state, '%s-%d' % (source, index)))

    def sync(self, now):
        with monitor.connect(self.path) as db:
            return translation_health.sync_incident(db, now), monitor.operational_incident_summary(db)['recent']

    def test_rates_by_lane_with_the_shared_ledger_prefixes(self):
        self.calls('primary-ir-NVDA', 23, 1)
        self.calls('research:6104', 34, 12)
        self.calls('pulse:official:1', 30, 46)
        self.calls('x-wallstengine', 3, 1)
        with headline_translation.connect(self.path) as db:
            rates = translation_health.status(db, NOW)['lanes']
        self.assertEqual(rates['headline'], {'calls': 24, 'failed': 1, 'rate': 0.0417})
        self.assertEqual(rates['research']['rate'], 0.2609)
        self.assertEqual(rates['pulse']['failed'], 46)
        self.assertEqual(rates['x']['calls'], 4)

    def test_dec_14_note_article_drafts_are_not_counted_as_headline_translations(self):
        """Dec 14: 60 Research Note article calls (nearly all rejected by the article checks) and the relevance judgements share the
        ledger; counted as 'headline' they made it read 75-79% failed and pushed 「速報の翻訳の過半が失敗」 while every headline was
        translated. They are lanes of their own, never judged here."""
        self.calls('primary-ir-NVDA', 13, 1)
        self.calls('note-article:ir-result-5477', 6, 54)
        self.calls('relevance:primary-ir-nvidia', 5, 3)
        with headline_translation.connect(self.path) as db:
            rates = translation_health.status(db, NOW)['lanes']
        self.assertEqual(rates['headline'], {'calls': 14, 'failed': 1, 'rate': 0.0714})
        self.assertEqual(rates['note-article'], {'calls': 60, 'failed': 54, 'rate': 0.9})
        self.assertEqual(rates['relevance']['calls'], 8)
        self.assertEqual(self.sync(NOW), (None, []))
        self.assertEqual(self.sync(NOW + 3600), (None, []), 'the article lane alone never opens the translation alert')
        self.calls('primary-ir-AMD', 2, 20)  # real headline failures still alert: 21 of 36
        self.sync(NOW + 3600)
        issue, [incident] = self.sync(NOW + 7200)
        self.assertEqual((issue, incident['errorCode']), ('translation-failure-rate', 'translation-failure-rate:headline:58'))

    def test_a_lane_over_20_percent_for_an_hour_alerts_once_and_names_it(self):
        self.calls('research:1', 34, 12)
        self.calls('x-wallstengine', 3, 1)  # 25%, but four calls are not judged
        issue, recent = self.sync(NOW)
        self.assertIsNone(issue, 'over the limit, but not for an hour yet')
        self.assertEqual(recent, [])
        issue, recent = self.sync(NOW + 3600)
        self.assertEqual(issue, 'translation-failure-rate')
        [incident] = recent
        self.assertEqual((incident['key'], incident['severity'], incident['errorCode']),
                         ('translation:failure-rate', 'critical', 'translation-failure-rate:research:26'))
        message = incident_delivery.push_message({'key': incident['key'], 'transition': 'opened', 'category': 'translation',
                                                  'subject': 'research', 'errorCode': incident['errorCode']})
        self.assertEqual(message['title'], '【異常】公式発表の日本語解説が26%失敗しています')
        self.assertIn('20%を超えた状態が1時間続いています', message['body'])
        self.assertIn('解説が出ず', message['body'])
        resolved = incident_delivery.push_message({'key': incident['key'], 'transition': 'resolved', 'category': 'translation',
                                                   'subject': 'research', 'errorCode': None, 'lastErrorCode': incident['errorCode']})
        self.assertEqual(resolved['title'], '【復旧】公式発表の日本語解説は正常に戻りました')

    def test_it_resolves_when_the_lane_is_back_under_the_limit(self):
        self.calls('research:1', 34, 12)
        self.sync(NOW)
        self.sync(NOW + 3600)
        # A day later the failed calls have left the 24-hour window.
        issue, recent = self.sync(NOW + 86400)
        self.assertIsNone(issue)
        self.assertEqual(recent[0]['status'], 'resolved')

    def test_a_dip_under_the_limit_restarts_the_hour(self):
        self.calls('research:1', 34, 12)
        self.sync(NOW)
        self.calls('research:2', 400, 0, at=NOW + 1800)  # now 12 of 446: under 20%
        self.sync(NOW + 1800)
        self.calls('research:3', 0, 200, at=NOW + 2400)  # over again from here
        self.assertIsNone(self.sync(NOW + 2400)[0])
        self.assertIsNone(self.sync(NOW + 3700)[0], 'an hour from the first over, not from the first ever')
        self.assertEqual(self.sync(NOW + 2400 + 3600)[0], 'translation-failure-rate')


if __name__ == '__main__':
    unittest.main()


class OwnerDec2Tests(TranslationHealthTests):
    def test_lanes_members_never_see_are_never_judged(self):
        """Dec 2: 「ホームの帯の短い見出しが6…%失敗」 at 23:09 JST; that lane is shown nowhere. Only headline, X and commentary are judged."""
        self.calls('pulse:official:1', 30, 46)
        self.calls('preview:1', 0, 30)
        self.calls('primary-ir-NVDA', 90, 10)  # 10%: retried and published; not an alert
        self.sync(NOW)
        issue, recent = self.sync(NOW + 7200)
        self.assertIsNone(issue)
        self.assertEqual(recent, [])
        self.assertEqual(translation_health.RATE_LIMIT, 0.20)
        self.assertEqual(translation_health.ALERT_LANES, {'headline', 'x', 'research'})

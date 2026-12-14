import json
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import editorial_posts
import questions
import question_translation

ENV = {'NOTE_TRANSLATION_ENABLED':'true','OPENAI_API_KEY':'synthetic-test-key-only-1234','NOTE_TRANSLATION_MODEL':'gpt-4.1-mini','NOTE_TRANSLATION_DAILY_LIMIT':'5'}

def reply(field, text):
    return {'status':'completed','output':[{'type':'message','content':[{'type':'output_text','text':json.dumps({field:text})}]}]}

class QuestionTranslationTests(unittest.TestCase):
    def test_translation_backfills_board_only_and_keeps_identity_private(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'q.db')
            with questions.connect(path) as db:
                questions.submit(db, {'ownerKey':'a'*64,'body':'PRO版に投稿しました。','audience':'pro-board'})
                questions.submit(db, {'ownerKey':'b'*64,'body':'これは非公開の質問です。','audience':'private'})
            env = {'NOTE_TRANSLATION_ENABLED':'true','OPENAI_API_KEY':'synthetic-test-key-only-1234','NOTE_TRANSLATION_MODEL':'gpt-4.1-mini','NOTE_TRANSLATION_DAILY_LIMIT':'1'}
            calls=[]
            def transport(payload,key):
                calls.append(payload)
                return {'status':'completed','output':[{'type':'message','content':[{'type':'output_text','text':json.dumps({'bodyEn':'I posted in PRO.'})}]}]}
            self.assertEqual(question_translation.run_once(path,transport,env,1000),'done')
            self.assertNotIn('ownerKey', json.dumps(calls))
            with questions.connect(path) as db:
                board=questions.board_queue(db,'a'*64)
                self.assertEqual(board['items'][0]['bodyEn'],'I posted in PRO.')
                private=questions.member_queue(db,'b'*64)
                self.assertEqual(private['items'][0]['bodyEn'],'')
            self.assertEqual(question_translation.run_once(path,transport,env,1001),'idle')
            self.assertEqual(len(calls),1)

    def test_disabled_without_configuration(self):
        self.assertEqual(question_translation.run_once('unused',env={}), 'disabled')

    # Owner, Dec 14: a question written in English (or any other language) is shown in Japanese on the Japanese site.
    def test_english_question_gets_japanese_copy_and_original_is_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'q.db')
            with questions.connect(path) as db:
                questions.submit(db, {'ownerKey':'a'*64,'body':'What does NVDA guidance imply for next quarter?','audience':'pro-board'})
            calls=[]
            def transport(payload,key):
                calls.append(payload)
                return reply('bodyJa','NVDAのガイダンスは来四半期について何を示していますか？')
            self.assertEqual(question_translation.run_once(path,transport,ENV,1000,target='ja'),'done')
            self.assertEqual(len(calls),1)
            self.assertIn('natural Japanese',calls[0]['instructions'])
            self.assertEqual(calls[0]['text']['format']['schema']['required'],['bodyJa'])
            with questions.connect(path) as db:
                item=questions.board_queue(db,'a'*64)['items'][0]
                self.assertEqual(item['bodyJa'],'NVDAのガイダンスは来四半期について何を示していますか？')
                self.assertEqual(item['body'],'What does NVDA guidance imply for next quarter?')
            self.assertEqual(question_translation.run_once(path,transport,ENV,1001,target='ja'),'idle')
            self.assertEqual(len(calls),1)

    def test_japanese_question_needs_no_call_and_keeps_its_text(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'q.db')
            with questions.connect(path) as db:
                questions.submit(db, {'ownerKey':'a'*64,'body':'決算で最初に見る数字は何ですか？','audience':'pro-board'})
            def transport(payload,key):
                raise AssertionError('no call for a Japanese question')
            self.assertEqual(question_translation.run_once(path,transport,ENV,1000,target='ja'),'idle')
            self.assertEqual(question_translation.run_once(path,transport,ENV,1001,target='ja'),'idle')
            with questions.connect(path) as db:
                item=questions.board_queue(db,'a'*64)['items'][0]
                self.assertEqual(item['bodyJa'],'')
                self.assertEqual(item['body'],'決算で最初に見る数字は何ですか？')
                self.assertEqual(db.execute('SELECT count(*) FROM question_translation_calls').fetchone()[0],0)

    def test_invalid_japanese_translation_retries_and_stores_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'q.db')
            with questions.connect(path) as db:
                questions.submit(db, {'ownerKey':'a'*64,'body':'Is AMD cheaper than NVDA right now?','audience':'pro-board'})
            self.assertEqual(question_translation.run_once(path,lambda p,k:reply('bodyEn','x'),ENV,1000,target='ja'),'retry')
            with questions.connect(path) as db:
                self.assertEqual(questions.board_queue(db,'a'*64)['items'][0]['bodyJa'],'')

    def test_both_directions_share_the_daily_limit(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'q.db')
            with questions.connect(path) as db:
                questions.submit(db, {'ownerKey':'a'*64,'body':'Is AMD cheaper than NVDA right now?','audience':'pro-board'})
            env = {**ENV,'NOTE_TRANSLATION_DAILY_LIMIT':'1'}
            self.assertEqual(question_translation.run_once(path,lambda p,k:reply('bodyEn','Is AMD cheaper than NVDA right now?'),env,1000),'done')
            self.assertEqual(question_translation.run_once(path,lambda p,k:reply('bodyJa','AMDは今NVDAより割安ですか？'),env,1001,target='ja'),'idle')

    def test_qa_title_uses_japanese_copy_when_present(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'q.db')
            with editorial_posts.connect(path): pass
            original = 'Why did TSMC fall after earnings? ' * 10
            with questions.connect(path) as db:
                english=questions.submit(db, {'ownerKey':'a'*64,'body':original,'audience':'pro-board'})['item']
                japanese=questions.submit(db, {'ownerKey':'b'*64,'body':'決算で最初に見る数字は何ですか？','audience':'pro-board'})['item']
            ja_copy = 'TSMCは決算後になぜ下がったのですか？' * 12
            self.assertEqual(question_translation.run_once(path,lambda p,k:reply('bodyJa',ja_copy),ENV,1000,target='ja'),'done')
            with questions.connect(path) as db:
                questions.answer(db,{'id':english['id'],'body':'需要の見通しが弱かったためです。'})
                questions.answer(db,{'id':japanese['id'],'body':'売上の伸びです。'})
                titles={row['id']:json.loads(row['content'])['titleJa'] for row in db.execute("SELECT id,content FROM editorial_posts WHERE kind='qa'")}
            self.assertEqual(titles['qa-'+english['id'][2:]], ja_copy[:180])
            self.assertEqual(titles['qa-'+japanese['id'][2:]], '決算で最初に見る数字は何ですか？')

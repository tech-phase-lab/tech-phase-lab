"""Owner, Dec 7: the research monitor's /health, /readyz and /health/news are no longer public.

They answer only with the site's server token (RESEARCH_API_TOKEN) or the daily cron's report token (RESEARCH_CRON_REPORT_TOKEN). An unset
token never opens them, the RESOLUTE news-reader token is refused, and /livez (Railway's healthcheck) stays open with no detail.
RESEARCH_HEALTH_ALLOW_ANONYMOUS=true keeps anonymous reads working during a deploy transition, and every anonymous read is logged."""
import io
import json
import os
import sys
import threading
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/research"))

import service  # noqa: E402

API = "a" * 40
CRON = "c" * 40
NEWS_READER = "n" * 40
PATHS = ("/health", "/readyz", "/health/news")


class StubApp:
    db_path = "/nonexistent/monitor.sqlite"

    def health_state(self, news=None):
        state = {"ready": True, "health": {"status": "ready", "issues": []}}
        if news is not None:
            state["newsPipeline"] = news()
        return state


class MonitorHealthAuthTests(unittest.TestCase):
    def setUp(self):
        server = service.ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
        server.app = StubApp()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_port}"
        patcher = patch.object(service.Handler, "news_pipeline_state", lambda self, feed=False: {"ok": True})
        patcher.start()
        self.addCleanup(patcher.stop)

    def status(self, path, token=None):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        log = io.StringIO()
        with redirect_stdout(log):
            try:
                with urlopen(Request(self.base + path, headers=headers), timeout=5) as response:
                    response.read()
                    return response.status, log.getvalue()
            except HTTPError as error:
                body = json.loads(error.read() or b"{}")
                return error.code, log.getvalue() + json.dumps(body)

    @patch.dict(os.environ, {"RESEARCH_API_TOKEN": API, "RESEARCH_CRON_REPORT_TOKEN": CRON, "RESOLUTE_NEWS_READ_TOKEN": NEWS_READER})
    def test_anonymous_and_wrong_tokens_are_refused(self):
        for path in PATHS:
            for token in (None, "wrong", NEWS_READER):
                status, text = self.status(path, token)
                self.assertEqual(status, 401, (path, token))
                self.assertNotIn("issues", text)
            status, log = self.status(path)
            self.assertIn(f"health-anonymous path={path} served=no", log)

    @patch.dict(os.environ, {"RESEARCH_API_TOKEN": API, "RESEARCH_CRON_REPORT_TOKEN": CRON})
    def test_server_and_cron_tokens_are_served(self):
        for path in PATHS:
            for token in (API, CRON):
                status, log = self.status(path, token)
                self.assertEqual(status, 200, (path, token))
                self.assertNotIn("health-anonymous", log)

    @patch.dict(os.environ, {"RESEARCH_API_TOKEN": "", "RESEARCH_CRON_REPORT_TOKEN": "", "RESEARCH_HEALTH_ALLOW_ANONYMOUS": ""})
    def test_unset_tokens_fail_closed(self):
        for path in PATHS:
            self.assertEqual(self.status(path)[0], 401)
            self.assertEqual(self.status(path, "Bearer")[0], 401)

    @patch.dict(os.environ, {"RESEARCH_API_TOKEN": API, "RESEARCH_CRON_REPORT_TOKEN": "short"})
    def test_a_short_cron_token_is_not_accepted(self):
        self.assertEqual(self.status("/health", "short")[0], 401)

    @patch.dict(os.environ, {"RESEARCH_API_TOKEN": API, "RESEARCH_HEALTH_ALLOW_ANONYMOUS": "true"})
    def test_transition_switch_serves_anonymous_reads_and_logs_them(self):
        status, log = self.status("/health")
        self.assertEqual(status, 200)
        self.assertIn("health-anonymous path=/health served=yes", log)

    @patch.dict(os.environ, {"RESEARCH_API_TOKEN": API})
    def test_livez_stays_open_with_no_detail(self):
        with urlopen(self.base + "/livez", timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read()), {"ok": True, "status": "alive"})


if __name__ == "__main__":
    unittest.main()

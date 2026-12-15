"""Dec 15: the calendar's history bars come from FRED through the monitor (scripts/research/fred_history.py), because FRED did not
answer the site's Vercel functions in time."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))

import fred_history as fh  # noqa: E402

PAGE = """<table id="data-table-observations"><tbody>
<tr>\n<th scope="row" class="pe-5">2026-09-01</th>\n<td class="pe-5"> 334.131</td>\n</tr>
<tr>\n<th scope="row" class="pe-5">2026-10-01</th>\n<td class="pe-5"> .</td>\n</tr>
</tbody></table><div id="extra-rows">\n#2026-11-01| 336.298\n#2026-12-01| 337.476\n</div>
<script>$("#x").append('<tr><th scope="row" class="pe-5">'+ parts[0] +'</th>')</script>"""


class FredHistoryTests(unittest.TestCase):
    def test_table_page_and_extra_rows(self):
        self.assertEqual(fh.read_table(PAGE), [("2026-09-01", 334.131), ("2026-11-01", 336.298), ("2026-12-01", 337.476)])
        self.assertEqual(fh.read_table("<html>Access denied</html>"), [])
        self.assertEqual(fh.read_csv("observation_date,CPIAUCSL\n2026-09-01,334.131\n2026-10-01,.\n2026-11-01,336.298"),
                         [("2026-09-01", 334.131), ("2026-11-01", 336.298)])

    def test_csv_only_when_the_page_fails(self):
        asked = []

        def get(url, timeout):
            asked.append(url)
            if "/data/" in url:
                return "<html>challenge</html>"
            return "observation_date,X\n2026-11-01,1.5"
        self.assertEqual(fh.fetch_series("X", get), [["2026-11-01", 1.5]])
        self.assertEqual(len(asked), 2)

    def test_kept_six_hours_and_last_good_copy_on_failure(self):
        now = [1000.0]
        calls = []
        fail = [False]

        def get(url, timeout):
            calls.append(url)
            if fail[0]:
                raise OSError("down")
            return PAGE
        history = fh.History(get=get, clock=lambda: now[0])
        first = history.answer()["observations"]
        self.assertEqual(sorted(first), sorted(fh.SERIES))
        self.assertEqual(first["CPIAUCSL"][-1], ["2026-12-01", 337.476])
        count = len(calls)
        now[0] += 3600
        history.answer()
        self.assertEqual(len(calls), count, "read at most every six hours")
        now[0] += 6 * 3600
        fail[0] = True
        self.assertEqual(history.answer()["observations"], first, "a failed read keeps the last good copy")
        count = len(calls)
        now[0] += 60
        history.answer()
        self.assertEqual(len(calls), count, "after a failure, no new read for five minutes")


if __name__ == "__main__":
    unittest.main()

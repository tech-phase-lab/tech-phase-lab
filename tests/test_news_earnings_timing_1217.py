"""Owner, Dec 17: "ahead of Micron earnings" must not become 「マイクロン決算を受け」 (rejected, and a stored one is translated again)."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import company_wire

EN = "Dow Jones Futures Rise Ahead Of Micron Earnings, Lutnick Testimony; 7 New Buys"


class EarningsTimingTests(unittest.TestCase):
    def test_wrong_timing_is_rejected_and_requeued(self):
        wrong = "マイクロン決算を受けダウ平均先物上昇、ルトニック氏証言控え、新規買い7件"
        self.assertTrue(company_wire.earnings_timing_changed(wrong, EN))
        self.assertTrue(company_wire.stale_translation(wrong, EN))

    def test_right_timing_is_kept(self):
        self.assertFalse(company_wire.earnings_timing_changed("マイクロン決算を控えダウ平均先物上昇、ルトニック氏証言も控える", EN))
        self.assertFalse(company_wire.earnings_timing_changed("マイクロン決算を受け株価が急伸", "Micron soars after earnings beat"))


if __name__ == "__main__":
    unittest.main()

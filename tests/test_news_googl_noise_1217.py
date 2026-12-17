"""Owner, Dec 17: wealth-bet stories and a which-projects-live-or-die profile are dropped before translation; real GOOGL news is kept."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import company_wire


class GooglNoiseTests(unittest.TestCase):
    def test_dropped(self):
        for title in ("The $250,000 Family Habit: Jeff Bezos' Parents Bet On Amazon In 1995, He Bet On Google In 1998 — That Stake Alone"
                      " Makes Him Richer Than Melinda French Gates",
                      "Sergey Brin Is Deciding Which AI Projects Live or Die at Google: FT"):
            self.assertTrue(company_wire.hidden_title(title), title)

    def test_kept(self):
        for title in ("Alphabet unveils Gemini 3", "Google to invest $40 billion in AI data centers",
                      "DOJ seeks breakup of Google ad tech business", "Waymo raises $16 billion in funding round led by Alphabet",
                      "Google to shut down Fitbit unit", "Sergey Brin to lead new AI team at Google"):
            self.assertFalse(company_wire.hidden_title(title), title)


if __name__ == "__main__":
    unittest.main()

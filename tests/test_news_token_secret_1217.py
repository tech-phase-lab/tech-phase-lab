"""Owner, Dec 17: token pages of crypto data sites and "secret weapon" teasers are dropped before translation."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import company_wire


class TokenAndSecretWeaponTests(unittest.TestCase):
    def test_dropped(self):
        for title in ("Wrapped Broadcom Tokenized Stock (xStock): Funding, Investors, Team and Key Events",
                      "Nvidia's Secret Weapon ASML Suddenly Faces Trouble"):
            self.assertTrue(company_wire.hidden_title(title), title)

    def test_kept(self):
        for title in ("Broadridge and Superstate Agree to Collaborate on Tokenized Securities",
                      "Alphabet President Porat gifts 600,000 shares", "ASML raises its 2026 sales outlook"):
            self.assertFalse(company_wire.hidden_title(title), title)


if __name__ == "__main__":
    unittest.main()

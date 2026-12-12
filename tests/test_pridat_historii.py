import unittest
from datetime import date

from pridat_historii import archivuj_jidla


class ArchivujJidlaTest(unittest.TestCase):
    def test_archives_only_served_meals_and_sorts_newest_first(self):
        prirazeni = [
            {"datum": "10.12.2026", "variant": "O1", "nazev": "Opakované jídlo", "meal_id": 1},
            {"datum": "11.12.2026", "variant": "O1", "nazev": "Opakované jídlo", "meal_id": 1},
            {"datum": "12.12.2026", "variant": "O2", "nazev": "Dnes", "meal_id": 2},
            {"datum": "12.12.2026", "variant": "O1", "nazev": "Dnes první varianta", "meal_id": 3},
            {"datum": "13.12.2026", "variant": "O1", "nazev": "Budoucí", "meal_id": 3},
        ]

        historie = archivuj_jidla(prirazeni, [], date(2026, 12, 12))

        self.assertEqual(
            [(polozka["datum"], polozka["variant"]) for polozka in historie],
            [
                ("12.12.2026", "O1"),
                ("12.12.2026", "O2"),
                ("11.12.2026", "O1"),
                ("10.12.2026", "O1"),
            ],
        )

    def test_deduplicates_by_date_and_variant_and_is_idempotent(self):
        prirazeni = [
            {"datum": "10.12.2026", "variant": "O1", "nazev": "Nový název", "meal_id": 2},
            {"datum": "10.12.2026", "variant": "O1", "nazev": "Duplicitní", "meal_id": 3},
        ]
        historie = [
            {"datum": "10.12.2026", "variant": "O1", "nazev": "Původní", "meal_id": 1},
        ]

        prvni = archivuj_jidla(prirazeni, historie, date(2026, 12, 12))
        druhe = archivuj_jidla(prirazeni, prvni, date(2026, 12, 12))

        self.assertEqual(len(druhe), 1)
        self.assertEqual(druhe[0]["nazev"], "Původní")

    def test_rejects_invalid_dates(self):
        with self.assertRaises(ValueError):
            archivuj_jidla(
                [{"datum": "31.02.2026", "variant": "O1", "nazev": "Neplatné", "meal_id": None}],
                [],
                date(2026, 12, 12),
            )


if __name__ == "__main__":
    unittest.main()

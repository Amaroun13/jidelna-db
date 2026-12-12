import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from stahni_jidelnicek import aktualizuj_jidelnicek, uloz_atomic


class StahniJidelnicekTest(unittest.TestCase):
    def test_replaces_menu_after_successful_valid_response(self):
        class ValidResponse:
            content = b'{"meals": {"table0": [{"nazev": "Test"}]}}'

            def raise_for_status(self):
                pass

            def json(self):
                return {"meals": {"table0": [{"nazev": "Test"}]}}

        class Session:
            def post(self, *args, **kwargs):
                return ValidResponse()

        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "jidelnicek.json"
            target.write_bytes(b"old")

            aktualizuj_jidelnicek(Session(), target)

            self.assertEqual(target.read_bytes(), ValidResponse.content)

    def test_rejects_invalid_json_without_touching_existing_file(self):
        class InvalidResponse:
            content = b"not-json"

            def raise_for_status(self):
                pass

            def json(self):
                raise ValueError("invalid JSON")

        class Session:
            def post(self, *args, **kwargs):
                return InvalidResponse()

        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "jidelnicek.json"
            target.write_bytes(b'{"meals": {"table0": []}}')

            with self.assertRaisesRegex(ValueError, "není platný JSON"):
                aktualizuj_jidelnicek(Session(), target)

            self.assertEqual(target.read_bytes(), b'{"meals": {"table0": []}}')

    def test_atomic_replace_keeps_previous_file_if_replace_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "jidelnicek.json"
            target.write_bytes(b"old")

            with patch("stahni_jidelnicek.os.replace", side_effect=OSError("disk error")):
                with self.assertRaisesRegex(OSError, "disk error"):
                    uloz_atomic(target, b"new")

            self.assertEqual(target.read_bytes(), b"old")
            self.assertEqual(list(Path(directory).glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()

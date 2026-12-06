import json
import tempfile
import unittest
from pathlib import Path
from urllib.error import URLError

from scripts.watch import normalize_html_to_lines, run_watch


class WatchScriptTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.lock_path = self.root / "sources.lock.json"
        self.watch_dir = self.root / "watch"
        self.fixtures_dir = self.root / "fixtures"
        self.fixtures_dir.mkdir(parents=True, exist_ok=True)

        self.gb_url = "https://www.legislation.gov.uk/uksi/2003/2426/regulation/6"
        self.de_url = "https://www.gesetze-im-internet.de/ddg/__5.html"
        self.lock_path.write_text(
            json.dumps(
                {
                    "checked_on": "2026-12-05",
                    "sources": [
                        {
                            "rule_id": "GB-PECR-6-COOKIE-CONSENT",
                            "country": "gb",
                            "title": "PECR Regulation 6",
                            "source_url": self.gb_url,
                            "checked_on": "2026-12-05",
                        },
                        {
                            "rule_id": "DE-DDG-5-IMPRESSUM",
                            "country": "de",
                            "title": "DDG Section 5",
                            "source_url": self.de_url,
                            "checked_on": "2026-12-05",
                        },
                    ],
                },
                indent=2,
            ),
            encoding="utf-8",
        )

        (self.fixtures_dir / "gb.html").write_text(
            "<html><head><style>body{color:red}</style></head>"
            "<body><h1>PECR Reg 6</h1><p>User consent required for cookies.</p>"
            "<script>console.log('ignored')</script></body></html>",
            encoding="utf-8",
        )
        (self.fixtures_dir / "de.html").write_text(
            "<html><body><h1>DDG 5</h1><p>Impressum Pflichtangaben.</p></body></html>",
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _fixture_fetcher(self, url: str) -> str:
        if url == self.gb_url:
            return (self.fixtures_dir / "gb.html").read_text(encoding="utf-8")
        if url == self.de_url:
            return (self.fixtures_dir / "de.html").read_text(encoding="utf-8")
        raise URLError(f"Unknown fixture URL: {url}")

    def test_strips_scripts_and_normalizes_html_lines(self) -> None:
        html = "<html><style>.x{}</style><body><p>Line   One</p><script>bad()</script><p>Line Two</p></body></html>"
        self.assertEqual(normalize_html_to_lines(html), ["Line One", "Line Two"])

    def test_first_run_baselines_without_false_change_and_unchanged_second_run_writes_nothing(self) -> None:
        summary1 = run_watch(
            lock_path=self.lock_path,
            watch_dir=self.watch_dir,
            fetcher=self._fixture_fetcher,
            today_str="2026-12-06",
        )
        self.assertEqual(summary1["checked"], 2)
        self.assertEqual(summary1["changed"], 0)
        self.assertEqual(summary1["errors"], 0)
        self.assertTrue((self.watch_dir / "latest.json").exists())
        self.assertFalse((self.watch_dir / "gb" / "2026-12-06.json").exists())

        summary2 = run_watch(
            lock_path=self.lock_path,
            watch_dir=self.watch_dir,
            fetcher=self._fixture_fetcher,
            today_str="2026-12-07",
        )
        self.assertEqual(summary2["changed"], 0)
        self.assertEqual(list(self.watch_dir.glob("*/*.json")), [])

    def test_single_line_fixture_edit_writes_one_dated_change_file(self) -> None:
        run_watch(
            lock_path=self.lock_path,
            watch_dir=self.watch_dir,
            fetcher=self._fixture_fetcher,
            today_str="2026-12-06",
        )

        # Edit exactly one line in the UK fixture HTML.
        (self.fixtures_dir / "gb.html").write_text(
            "<html><head><style>body{color:red}</style></head>"
            "<body><h1>PECR Reg 6</h1><p>Explicit prior user consent required for cookies.</p>"
            "<script>console.log('ignored')</script></body></html>",
            encoding="utf-8",
        )

        summary = run_watch(
            lock_path=self.lock_path,
            watch_dir=self.watch_dir,
            fetcher=self._fixture_fetcher,
            today_str="2026-12-07",
        )
        self.assertEqual(summary["changed"], 1)
        self.assertEqual(summary["errors"], 0)

        dated_files = list(self.watch_dir.glob("*/*.json"))
        self.assertEqual(len(dated_files), 1)
        expected_file = self.watch_dir / "gb" / "2026-12-07.json"
        self.assertEqual(dated_files[0], expected_file)

        payload = json.loads(expected_file.read_text(encoding="utf-8"))
        self.assertEqual(len(payload["changes"]), 1)
        change = payload["changes"][0]
        self.assertEqual(change["source_url"], self.gb_url)
        self.assertIn("GB-PECR-6-COOKIE-CONSENT", change["rule_ids"])
        self.assertNotEqual(change["old_hash"], change["new_hash"])
        self.assertTrue(any("Explicit prior user consent required for cookies." in line for line in change["changed_lines"]))

    def test_network_error_does_not_abort_and_preserves_prior_hash(self) -> None:
        run_watch(
            lock_path=self.lock_path,
            watch_dir=self.watch_dir,
            fetcher=self._fixture_fetcher,
            today_str="2026-12-06",
        )
        before = json.loads((self.watch_dir / "latest.json").read_text(encoding="utf-8"))
        prior_gb_hash = before["sources"][self.gb_url]["content_sha256"]

        def flaky_fetcher(url: str) -> str:
            if url == self.gb_url:
                raise TimeoutError("simulated timeout")
            return self._fixture_fetcher(url)

        summary = run_watch(
            lock_path=self.lock_path,
            watch_dir=self.watch_dir,
            fetcher=flaky_fetcher,
            today_str="2026-12-07",
        )
        self.assertEqual(summary["checked"], 2)
        self.assertEqual(summary["errors"], 1)
        self.assertEqual(summary["changed"], 0)

        after = json.loads((self.watch_dir / "latest.json").read_text(encoding="utf-8"))
        self.assertEqual(after["sources"][self.gb_url]["status"], "error")
        self.assertEqual(after["sources"][self.gb_url]["content_sha256"], prior_gb_hash)


if __name__ == "__main__":
    unittest.main()

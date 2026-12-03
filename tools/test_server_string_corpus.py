"""Audit the B5 string-corpus scaffold against its fixture source and consumers."""
from __future__ import annotations

import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE = ROOT / "plugin" / "tools" / "rig" / "e2e" / "server-string-corpus.js"
GENERATOR = ROOT / "tools" / "rig" / "make_library.py"
WEB = ROOT / "plugin" / "src" / "Jellyfin.Plugin.Velvetfin" / "Web" / "src"


def load_registry() -> dict:
    script = "const c=require(process.argv[1]); process.stdout.write(JSON.stringify({HTML_SENTINEL:c.HTML_SENTINEL,values:c.values,registry:c.registry}));"
    output = subprocess.check_output(["node", "-e", script, str(MODULE)], cwd=ROOT, text=True, encoding="utf-8")
    return json.loads(output)


class ServerStringCorpusTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.corpus = load_registry()
        cls.generator = GENERATOR.read_text(encoding="utf-8")

    def test_registry_covers_nine_fields_and_thirteen_values_each(self) -> None:
        registry = self.corpus["registry"]
        self.assertEqual(set(registry), {
            "names", "overviews", "genres", "studios", "tags", "collection names",
            "library names", "usernames", "person names",
        })
        for name, field in registry.items():
            with self.subTest(field=name):
                self.assertEqual(field["values"], self.corpus["values"])
                self.assertEqual(len(field["values"]), 13)
                self.assertTrue(field["targets"])

    def test_html_sentinel_matches_existing_library_fixture(self) -> None:
        self.assertIn(f"HTML_SENTINEL = '{self.corpus['HTML_SENTINEL']}'", self.generator)
        self.assertIn("window.__velvetfinXss=true", self.corpus["HTML_SENTINEL"])
        self.assertIn("data:image/gif;base64,", self.corpus["HTML_SENTINEL"])
        self.assertNotIn("https://", self.corpus["HTML_SENTINEL"])

    def test_registry_reports_real_production_binding_gaps(self) -> None:
        fields = self.corpus["registry"]
        library_views = (WEB / "visibility/library-views.ts").read_text(encoding="utf-8")
        self.assertRegex(library_views, r"deps\.getJSON\(['\"]UserViews['\"],\s*\{\s*userId:\s*uid\s*\}")
        item_fields = (WEB / "data/item-fields.ts").read_text(encoding="utf-8")
        browse = re.search(r"\bconst FIELDS\s*=\s*['\"]([^'\"]+)['\"]", item_fields)
        self.assertIsNotNone(browse)
        browse_fields = set(browse[1].split(","))
        self.assertLessEqual({"Overview", "Genres"}, browse_fields)
        self.assertTrue({"People", "Tags"}.isdisjoint(browse_fields))
        catalog = (WEB / "data/services-catalog.ts").read_text(encoding="utf-8")
        services = re.search(r"\bFields:\s*['\"]([^'\"]+)['\"]", catalog)
        self.assertIsNotNone(services)
        self.assertLessEqual({"Studios", "Tags", "DateCreated"}, set(services[1].split(",")))
        statuses = {
            target["status"]
            for field in fields.values()
            for target in field["targets"]
        }
        self.assertIn("bound", statuses)
        self.assertEqual(fields["usernames"]["targets"][0]["status"], "native-identity-observed-required")
        self.assertEqual(fields["person names"]["targets"][0]["status"], "native-details-observed-required")
        self.assertEqual(fields["tags"]["targets"][0]["status"], "query-only")


if __name__ == "__main__":
    unittest.main()

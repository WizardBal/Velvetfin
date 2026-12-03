import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("mutation_runner", Path(__file__).with_name("run_mutation.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class ReviewScopeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.review_dir = self.root / "tools/mutation"
        self.review_dir.mkdir(parents=True)
        self.patcher = patch.object(runner, "ROOT", self.root)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def review(self, filename, source, source_hash="stale"):
        path = self.review_dir / filename
        path.write_text(json.dumps({"schema_version": 1, "source": source, "sourceSha256": source_hash,
                                    "reviewed_by": "reviewer", "equivalents": []}), encoding="utf-8")
        return path

    def test_stale_reviews_block_only_their_source_language(self):
        js = self.review("js-equivalents.json", "plugin/boot.js")
        cs = self.review("cs-equivalents.json", "plugin/Theme.cs")
        dotnet_errors = runner.equivalent_records("dotnet")[1]
        js_errors = runner.equivalent_records("js")[1]
        self.assertEqual(1, len(dotnet_errors)); self.assertIn(cs.name, dotnet_errors[0])
        self.assertEqual(1, len(js_errors)); self.assertIn(js.name, js_errors[0])
        self.assertEqual([cs], runner.applicable_review_files(["dotnet"]))
        self.assertEqual([js], runner.applicable_review_files(["js"]))
        self.assertEqual({js, cs}, set(runner.applicable_review_files(["js", "dotnet"])))

    def test_malformed_and_unknown_sources_stay_in_scope_and_block(self):
        malformed = self.review_dir / "bad-equivalents.json"
        malformed.write_text("{", encoding="utf-8")
        unknown = self.review("unknown-equivalents.json", "plugin/theme.css")
        missing = self.review_dir / "missing-equivalents.json"
        missing.write_text('{}', encoding="utf-8")
        for language in ("dotnet", "js"):
            self.assertEqual({malformed, unknown, missing}, set(runner.applicable_review_files([language])))
            errors = runner.equivalent_records(language)[1]
            for path in (malformed, unknown, missing):
                self.assertTrue(any(path.name in error for error in errors), errors)

    def test_html_review_is_javascript_scope(self):
        html = self.review("html-equivalents.json", "plugin/configPage.html")
        self.assertEqual([], runner.applicable_review_files(["dotnet"]))
        self.assertEqual([html], runner.applicable_review_files(["js"]))
        self.assertEqual(1, len(runner.equivalent_records("js")[1]))


if __name__ == "__main__":
    unittest.main()

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("mutation_path_runner", Path(__file__).with_name("run_mutation.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class MutationSourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.patcher = patch.object(runner, "ROOT", self.root)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.relative = Path("plugin/src/Jellyfin.Plugin.Velvetfin/Web/Theme.cs")
        self.source = self.root / self.relative
        self.source.parent.mkdir(parents=True)
        self.source.write_text("canonical source", encoding="utf-8")
        self.frozen = self.root / ".test-results/mutation/launch-inputs-123" / self.relative
        self.frozen.parent.mkdir(parents=True)
        self.frozen.write_text("canonical source", encoding="utf-8")
        self.reviews = self.root / "tools/mutation"
        self.reviews.mkdir(parents=True)
        self.location = {"start": {"line": 1, "column": 1}, "end": {"line": 1, "column": 2}}
        review = {"schema_version": 1, "source": self.relative.as_posix(), "sourceSha256": runner.sha256(self.source),
                  "reviewed_by": "reviewer", "equivalents": [{"reviewedReportId": "old-id", "mutatorName": "mutation",
                  "location": self.location, "replacement": "new", "reason": "Identical behavior."}]}
        (self.reviews / "theme-equivalents.json").write_text(json.dumps(review), encoding="utf-8")
        self.report = self.root / "report.json"

    def score(self, text):
        mutant = {"id": "different-id", "status": "Survived", "mutatorName": "mutation", "location": self.location, "replacement": "new"}
        self.report.write_text(json.dumps({"files": {str(self.frozen): {"source": text, "mutants": [mutant]}}}), encoding="utf-8")
        return runner.score_report(self.report, "dotnet")

    def test_frozen_path_resolves_to_canonical_and_review_matches_independent_of_id(self):
        self.assertEqual(self.source, runner.production_path(str(self.frozen)))
        result, gaps = self.score("canonical source")
        self.assertEqual(1, result["equivalent_exclusions"])
        self.assertFalse(any("source differs" in gap for gap in gaps))

    def test_stale_report_source_is_rejected(self):
        self.frozen.write_text("stale source", encoding="utf-8")
        result, gaps = self.score("stale source")
        self.assertEqual(0, result["equivalent_exclusions"])
        self.assertTrue(any("source differs" in gap for gap in gaps))

    def test_unrelated_and_ambiguous_paths_are_rejected(self):
        self.assertIsNone(runner.production_path(str(self.root / "unrelated/Theme.cs")))
        self.assertIsNone(runner.production_path("outside/plugin/src/Jellyfin.Plugin.Velvetfin/Web/Theme.cs"))
        self.assertIsNone(runner.production_path(self.relative.as_posix() + "/" + self.relative.as_posix()))
        self.assertIsNone(runner.production_path("plugin/src/Jellyfin.Plugin.Velvetfin/Web/../Web/Theme.cs"))


if __name__ == "__main__":
    unittest.main()

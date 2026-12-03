import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("collector_runner", Path(__file__).with_name("run_mutation.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
evidence = __import__("release_evidence")


class CollectorFreshnessTests(unittest.TestCase):
    def test_collector_edit_invalidates_receipt_without_relabeling_frozen_runner(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            frozen = root / ".test-results/mutation/launch-inputs-1/tools/mutation/run_mutation.py"
            collector = root / "tools/mutation/run_mutation.py"
            for path, content in ((frozen, "original runner"), (collector, "new collector")):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
            frozen_key = frozen.relative_to(root).as_posix()
            collector_key = collector.relative_to(root).as_posix()
            consumed = {frozen_key: evidence.sha256(frozen)}
            collector_inputs = {collector_key: evidence.sha256(collector)}
            self.assertEqual([], runner.bind_collector_inputs(consumed, collector_inputs))
            self.assertEqual({frozen_key, collector_key}, set(consumed))
            self.assertNotEqual(consumed[frozen_key], consumed[collector_key])
            identity = {"version": "1", "sourceSha256": "source", "testsSha256": "tests", "dllSha256": "dll"}
            receipt = root / "receipt.json"
            with patch.object(evidence, "identity", return_value=identity.copy()):
                evidence.write_receipt(receipt, {"consumed_inputs": consumed, "collector_inputs": collector_inputs}, root=root)
                data = json.loads(receipt.read_text(encoding="utf-8"))
                self.assertEqual([], evidence.freshness(data, root))
                collector.write_text("changed collector", encoding="utf-8")
                errors = evidence.freshness(data, root)
            self.assertTrue(any("stale input " + collector_key in error for error in errors), errors)
            self.assertEqual(evidence.sha256(frozen), data["consumed_inputs"][frozen_key])
            self.assertEqual(collector_inputs, data["collector_inputs"])

    def test_conflicting_hash_is_rejected_without_overwrite(self):
        consumed = {"tools/mutation/run_mutation.py": "original"}
        errors = runner.bind_collector_inputs(consumed, {"tools/mutation/run_mutation.py": "different"})
        self.assertEqual(1, len(errors))
        self.assertEqual("original", consumed["tools/mutation/run_mutation.py"])

    def test_freeze_preserves_empty_git_configuration_values(self):
        with tempfile.TemporaryDirectory(dir=runner.ROOT / '.test-results') as tmp:
            root = Path(tmp).resolve()
            source = root / 'tracked.js'
            source.write_bytes(b'tracked source')
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True, env=os.environ.copy())
            subprocess.run(['git', 'add', '--', source.name], cwd=root, check=True, env=os.environ.copy())
            with patch.dict(os.environ, {'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'user.email',
                                         'GIT_CONFIG_VALUE_0': ''}):
                stage = root / 'frozen'
                runner.freeze_js_source(root, stage)
            self.assertEqual(b'tracked source', (stage / source.name).read_bytes())

    def test_js_launch_uses_only_tracked_inputs_and_external_outputs(self):
        staging = runner.ROOT / ".test-results"
        staging.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=staging) as tmp:
            root = Path(tmp).resolve()
            output = root / ".test-results/mutation"
            launch = output / "launch-inputs-fixture"
            launch.mkdir(parents=True)
            config_path = Path("tools/mutation/stryker.config.json")
            tracked_script = Path("plugin/retained test asset.js")
            tracked = {
                Path(".gitignore"): b".local-worktrees/\n.test-results/\n",
                tracked_script: b"tracked version",
                config_path: (runner.ROOT / config_path).read_bytes(),
            }
            for relative, contents in tracked.items():
                file = root / relative
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(contents)
            git_env = os.environ.copy()
            subprocess.run(["git", "init", "-q"], cwd=root, check=True, env=git_env)
            subprocess.run(["git", "-c", "core.autocrlf=false", "add", "--", *(str(path) for path in tracked)],
                           cwd=root, check=True, env=git_env)
            (root / tracked_script).write_bytes(b"current tracked working-tree bytes")

            private_file = Path(".local-worktrees/previous/tools/test-deps/private.txt")
            untracked_suite = Path("tools/check_untracked.cjs")
            for relative in (private_file, untracked_suite):
                file = root / relative
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b"local file outside the project input set")
            fixture = launch / ".test-results/pinned-runtime.js"
            fixture.parent.mkdir()
            fixture.write_bytes(b"frozen native fixture")

            project, config = runner.prepare_js_campaign(root, launch, output)

            self.assertFalse((project / private_file).exists(), "The old crawler staged a private worktree file")
            self.assertFalse((project / untracked_suite).exists())
            self.assertEqual(launch / "js-source", project)
            self.assertEqual(set(tracked), {item.relative_to(project) for item in project.rglob("*") if item.is_file()})
            self.assertEqual(b"current tracked working-tree bytes", (project / tracked_script).read_bytes())
            self.assertEqual(b"frozen native fixture", fixture.read_bytes())
            self.assertEqual(launch / config_path, config)
            options = json.loads(config.read_text(encoding="utf-8"))
            expected = json.loads(tracked[config_path])
            expected["tempDirName"] = str(output / "sandboxes")
            expected["jsonReporter"]["fileName"] = str(output / "js-mutation.json")
            expected["htmlReporter"]["fileName"] = str(output / "js-mutation.html")
            self.assertFalse((output / "sandboxes").is_relative_to(launch))
            self.assertEqual(expected, options)

            report = output / "js-mutation.json"
            project_gap = "js: mutation report project root differs from the frozen source"
            with patch.object(runner, "ROOT", root):
                report.write_text(json.dumps({"projectRoot": str(root)}), encoding="utf-8")
                self.assertIn(project_gap, runner.score_report(report, "js", project)[1])
                report.write_text(json.dumps({"projectRoot": str(project)}), encoding="utf-8")
                self.assertNotIn(project_gap, runner.score_report(report, "js", project)[1])

    def test_js_launch_rejects_redirected_tracked_inputs(self):
        staging = runner.ROOT / ".test-results"
        staging.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=staging) as tmp:
            root = Path(tmp).resolve()
            original = root / "retained.js"
            original.write_bytes(b"tracked file")
            git_env = os.environ.copy()
            subprocess.run(["git", "init", "-q"], cwd=root, check=True, env=git_env)
            subprocess.run(["git", "add", "--", original.name], cwd=root, check=True, env=git_env)
            redirected = root / "local-target"
            redirected.mkdir()
            (redirected / "untouched").write_bytes(b"local content")
            destination = root / "owned-stage"
            if os.name == "nt":
                # Managed Windows shells cannot create junctions. Exercise the
                # actual reparse flag guard using a regular file's stat mode.
                lstat = Path.lstat

                def stat_with_reparse_flag(path):
                    result = lstat(path)
                    if path == original:
                        return SimpleNamespace(st_mode=result.st_mode, st_file_attributes=result.st_file_attributes | 0x400)
                    return result

                with patch.object(Path, "lstat", stat_with_reparse_flag):
                    with self.assertRaisesRegex(ValueError, "mutation input is redirected"):
                        runner.freeze_js_source(root, destination)
            else:
                original.unlink()
                original.symlink_to(redirected, target_is_directory=True)
                try:
                    with self.assertRaisesRegex(ValueError, "mutation input is redirected"):
                        runner.freeze_js_source(root, destination)
                finally:
                    original.unlink()
            self.assertFalse((destination / original.name).exists())
            self.assertEqual(b"local content", (redirected / "untouched").read_bytes())

    def test_js_sandbox_is_bound_to_the_full_frozen_web_selection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            output = root / ".test-results/mutation"
            launch = output / "frozen"
            sandbox = output / "sandboxes/sandbox-fixture"
            registry = launch / "tools/rig/runtime-registry.json"
            registry.parent.mkdir(parents=True)
            shutil.copyfile(runner.ROOT / registry.relative_to(launch), registry)
            web_roots = runner.unit_web_roots(launch)
            selected = {
                web_roots[2] / "main.js": b"native script",
                web_roots[3] / "search.retained.css": b"native search styles",
                web_roots[4] / "ar-json.retained.js": b"native locale",
            }
            frozen = {registry.relative_to(root).as_posix(): evidence.sha256(registry)}
            consumed = {}
            for relative, contents in selected.items():
                for base, hashes in ((launch, frozen), (sandbox, consumed)):
                    file = base / relative
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_bytes(contents)
                    hashes[file.relative_to(root).as_posix()] = evidence.sha256(file)
            server_index = launch / web_roots[2] / "index.html"
            server_index.write_bytes(b"only the .NET fixtures provisioned this index")
            server_index_key = server_index.relative_to(root).as_posix()
            frozen[server_index_key] = evidence.sha256(server_index)
            js_inputs = runner.js_campaign_inputs(root, launch, web_roots, frozen, [launch / path for path in selected])
            self.assertEqual(frozen.keys() - {server_index_key}, js_inputs.keys())
            self.assertIn(server_index_key, frozen)
            start = {"runtime_web_roots": [path.as_posix() for path in web_roots], "consumed_inputs": js_inputs}
            engine = sandbox / ".test-results/playwright-browsers/chromium_headless_shell-1234/chrome-headless-shell-win64"
            engine.mkdir(parents=True)
            browser = engine / "chrome-headless-shell.exe"
            browser.write_bytes(b"browser")
            consumed[browser.relative_to(root).as_posix()] = evidence.sha256(browser)
            (engine / "debug.log").write_bytes(b"mutable Chromium log")
            bundle = {"root": str(sandbox), "runtime_inputs": list(consumed), "consumed_inputs": consumed}
            runner.validate_js_sandbox_runtime(root, output, launch, start, bundle)

            search = sandbox / (web_roots[3] / "search.retained.css")
            search_key = search.relative_to(root).as_posix()
            bundle["runtime_inputs"].remove(search_key)
            original_hash = consumed.pop(search_key)
            search.unlink()
            with self.assertRaisesRegex(ValueError, "fixture inventory differs from campaign start"):
                runner.validate_js_sandbox_runtime(root, output, launch, start, bundle)

            search.write_bytes(b"different search styles")
            consumed[search_key] = evidence.sha256(search)
            bundle["runtime_inputs"].append(search_key)
            with self.assertRaisesRegex(ValueError, "fixture bytes differ from campaign start"):
                runner.validate_js_sandbox_runtime(root, output, launch, start, bundle)

            search.write_bytes(selected[search.relative_to(sandbox)])
            consumed[search_key] = original_hash
            (engine / "other.log").write_bytes(b"unregistered runtime file")
            with self.assertRaisesRegex(ValueError, "runtime inventory changed"):
                runner.validate_js_sandbox_runtime(root, output, launch, start, bundle)

    def test_new_xunit_source_is_frozen_and_compiled_by_the_mutation_host(self):
        staging = runner.ROOT / ".test-results"
        staging.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=staging) as tmp:
            root = Path(tmp)
            source = root / "tests/server/NewServerTests.cs"
            source.parent.mkdir(parents=True)
            contents = b"public sealed class NewServerTests {}\n"
            source.write_bytes(contents)
            (source.parent / "obj").mkdir()
            (source.parent / "obj/Generated.cs").write_bytes(b"generated")
            bundle = root / "frozen"
            project_path = Path("tools/mutation/dotnet/MutationHarness.csproj")
            project = bundle / project_path
            project.parent.mkdir(parents=True)
            shutil.copy2(runner.ROOT / project_path, project)

            runner.freeze_xunit_sources(root, bundle)
            source.unlink()
            frozen = bundle / source.relative_to(root)
            self.assertTrue(frozen.is_file(), f"Missing frozen test source {frozen.name}")
            self.assertEqual(contents, frozen.read_bytes())
            self.assertFalse((frozen.parent / "obj/Generated.cs").exists())
            result = subprocess.run(
                ["dotnet", "msbuild", project, "-nologo", "-getItem:Compile"],
                check=True, capture_output=True, text=True, encoding="utf-8",
            )
            sources = [Path(item["FullPath"]).resolve() for item in json.loads(result.stdout)["Items"]["Compile"]]
            self.assertEqual([frozen.resolve()], sources)
            with self.assertRaisesRegex(FileNotFoundError, "No C# test sources"):
                runner.freeze_xunit_sources(root, root / "empty")


if __name__ == "__main__":
    unittest.main()

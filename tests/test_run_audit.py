import io
import subprocess
import sys
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from scripts import run_audit


class AuditCliTests(unittest.TestCase):
    def test_cli_defaults_are_relative_to_the_active_checkout(self):
        args = run_audit.parse_args([])
        self.assertEqual(args.targets, run_audit.ROOT / "data" / "targets.json")
        self.assertEqual(args.out_dir, run_audit.ROOT / "site" / "data")

    def test_cli_accepts_custom_paths(self):
        args = run_audit.parse_args(["--targets", "test.json", "--out-dir", "out"])
        self.assertEqual(args.targets, Path("test.json"))
        self.assertEqual(args.out_dir, Path("out"))

    @patch.dict("os.environ", {"SEO_TOOL_PATH": "/projects/custom-seo-tool"})
    @patch.object(run_audit.subprocess, "run")
    def test_environment_override_takes_priority(self, run):
        self.assertEqual(
            run_audit.resolve_tool_path(Path("/projects/scorecard")),
            Path("/projects/custom-seo-tool"),
        )
        run.assert_not_called()

    @patch.dict("os.environ", {}, clear=True)
    @patch.object(run_audit.subprocess, "run")
    def test_linked_worktree_uses_primary_checkout_sibling(self, run):
        run.return_value.stdout = "/projects/scorecard/.git\n"
        checkout = Path("/projects/scorecard/.worktrees/feature")
        self.assertEqual(run_audit.resolve_tool_path(checkout), Path("/projects/seo-evaluation-tool"))
        self.assertEqual(run.call_args.kwargs["cwd"], checkout)

    @patch.dict("os.environ", {}, clear=True)
    @patch.object(run_audit.subprocess, "run", side_effect=subprocess.CalledProcessError(128, ["git"]))
    def test_archive_uses_checkout_sibling(self, _run):
        self.assertEqual(
            run_audit.resolve_tool_path(Path("/projects/scorecard")),
            Path("/projects/seo-evaluation-tool"),
        )

    @patch.object(run_audit, "resolve_tool_path", return_value=Path("/missing"))
    @patch.object(Path, "is_file", return_value=False)
    def test_missing_engine_reports_override(self, _is_file, _resolve):
        with redirect_stderr(io.StringIO()) as error:
            self.assertEqual(run_audit.main([]), 1)
        self.assertIn("Set SEO_TOOL_PATH", error.getvalue())

    @patch.object(run_audit.os, "replace")
    @patch.object(run_audit, "TemporaryDirectory")
    @patch.object(run_audit, "resolve_tool_path", return_value=Path("/engine"))
    @patch.object(Path, "mkdir")
    @patch.object(Path, "is_file", return_value=True)
    def test_runs_engine_and_replaces_snapshot(self, _is_file, _mkdir, _resolve, directory, replace):
        batch = types.ModuleType("inventory.batch")
        package = types.ModuleType("inventory")
        directory.return_value.__enter__.return_value = "/output/.staging"
        snapshot = {"summary": {"reachable": 1}, "entities": [{"id": "example"}]}
        with (
            patch.dict(sys.modules, {"inventory": package, "inventory.batch": batch}),
            patch.object(batch, "load_targets", create=True, return_value=[{"id": "example"}]) as load,
            patch.object(batch, "run_batch", create=True, return_value=snapshot) as run,
            patch.object(batch, "write_scorecard", create=True, return_value="/output/.staging/scorecard.json") as write,
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(run_audit.main(["--targets", "example.json", "--out-dir", "/output"]), 0)
        load.assert_called_once_with(Path("example.json"))
        run.assert_called_once_with([{"id": "example"}])
        write.assert_called_once_with(snapshot, "/output/.staging")
        replace.assert_called_once_with("/output/.staging/scorecard.json", Path("/output/scorecard.json"))

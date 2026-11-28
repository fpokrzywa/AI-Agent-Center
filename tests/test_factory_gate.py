import contextlib
import io
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]


def git(worktree, *args):
    subprocess.run(["git", "-C", str(worktree), *args], check=True, capture_output=True, text=True)


class FactoryGateTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.worktree = root / "checkout"
        self.worktree.mkdir()
        git(self.worktree, "init", "-q", "-b", "main")
        git(self.worktree, "config", "user.name", "Factory gate test")
        git(self.worktree, "config", "user.email", "factory-test@example.invalid")
        (self.worktree / "readme.md").write_text("Base branch\n")
        git(self.worktree, "add", ".")
        git(self.worktree, "commit", "-qm", "Base")
        git(self.worktree, "update-ref", "refs/remotes/origin/main", "HEAD")
        git(self.worktree, "switch", "-qc", "test-job")

        self.checks = root / "checks.sh"
        self.checks.write_text("echo 'fixture checks ran'\nexit 0\n")
        self.artifacts = root / "jobs" / "001-test" / "round-1"
        self.artifacts.mkdir(parents=True)
        (self.artifacts.parent / "job.json").write_text(json.dumps({
            "worktree": str(self.worktree), "round": 1
        }))
        self.gate = runpy.run_path(str(ROOT / "factory/bin/gate"))["gate"]
        fixture = patch.dict(self.gate.__globals__, {"FACTORY": root, "CHECKS": self.checks})
        fixture.start()
        self.addCleanup(fixture.stop)

    def run_gate(self, expected_code):
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as result:
            self.gate("001-test", False)
        self.assertEqual(result.exception.code, expected_code)
        return (self.artifacts / "checks.md").read_text()

    def test_passing_and_failing_checks_are_recorded(self):
        self.assertTrue(self.run_gate(0).startswith("GATE: PASS"))
        self.checks.write_text("echo 'test assertion failed' >&2\nexit 23\n")
        report = self.run_gate(1)
        self.assertTrue(report.startswith("GATE: FAIL"))
        self.assertIn("failed with exit 23", report)
        self.assertIn("test assertion failed", report)

    def test_new_workflow_fails_before_checks_run(self):
        workflow = self.worktree / ".github/workflows/new.yml"
        workflow.parent.mkdir(parents=True)
        workflow.write_text("name: Test workflow\n")
        git(self.worktree, "add", ".")
        git(self.worktree, "commit", "-qm", "Add protected workflow")
        check_runner = Mock(side_effect=AssertionError("checks ran for a protected change"))
        with patch.dict(self.gate.__globals__, {"run_checks": check_runner}):
            report = self.run_gate(1)
        self.assertIn(".github/workflows/new.yml", report)
        self.assertIn("checks.sh skipped", report)
        check_runner.assert_not_called()


class OwnerMergeTest(unittest.TestCase):
    def test_automatic_merge_is_refused_before_sync(self):
        commands = runpy.run_path(str(ROOT / "factory/bin/job"))
        merge = commands["cmd_merge"]
        sync = Mock()
        with patch.dict(merge.__globals__, {"sync": sync}):
            with self.assertRaisesRegex(commands["Refused"], "Automatic merge is disabled"):
                merge({"stage": "approve"})
        sync.assert_not_called()

    def test_approved_job_can_wait_for_owner(self):
        commands = runpy.run_path(str(ROOT / "factory/bin/job"))
        advance = commands["advance"]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "001-test"
            path.mkdir()
            (path / "decision.md").write_text("APPROVE\n\nFactory checks passed.\n")
            with patch.dict(advance.__globals__, {
                "JOBS": Path(tmp),
                "gh_json": Mock(return_value={"isDraft": False}),
                "comment": Mock(),
                "label": Mock(),
            }):
                job = advance({"id": "001-test", "stage": "approve", "issue": 1, "pr": 2}, "needs-human")
        self.assertEqual(job["stage"], "needs-human")

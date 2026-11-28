import contextlib
import io
import os
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "factory/bin/github-app"
REPO = "fpokrzywa/AI-Agent-Center"


class GitCredentialTest(unittest.TestCase):
    def credentials(self, operation, host, path, protocol="https"):
        helper = runpy.run_path(str(SCRIPT))["git_credential"]
        input_text = f"protocol={protocol}\nhost={host}\npath={path}\n\n"
        output = io.StringIO()
        with patch("sys.stdin", io.StringIO(input_text)), contextlib.redirect_stdout(output):
            with patch.dict(os.environ, {"GH_TOKEN": "test-token"}):
                helper(operation, REPO)
        return output.getvalue()

    def test_only_the_selected_https_repository_gets_credentials(self):
        self.assertEqual(
            self.credentials("get", "github.com", REPO + ".git"),
            "username=x-access-token\npassword=test-token\n",
        )
        self.assertEqual(self.credentials("get", "github.com", "fpokrzywa/AnotherRepo.git"), "")
        self.assertEqual(self.credentials("get", "example.org", REPO), "")
        self.assertEqual(self.credentials("get", "github.com", REPO, protocol="http"), "")
        self.assertEqual(self.credentials("store", "github.com", REPO), "")

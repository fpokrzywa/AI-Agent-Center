import copy
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock
from http.server import ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

from factory.control_center_server import ControlCenterHandler, ReviewError, Reviews


class TestOwnerApproval(unittest.TestCase):
    job = "001-review-check"
    commit = "a" * 40
    repo = "owner/center"
    target = {"job": job, "commit": commit, "number": 5}
    review_path = f"/repos/{repo}/pulls/5/reviews"
    second_job = "002-review-check"
    second_commit = "b" * 40

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        (root / "config.json").write_text('{"base_branch":"main"}')
        self.gate = self.add_job(root, self.job, self.commit, 5)
        self.add_job(root, self.second_job, self.second_commit, 6)
        repo = {"full_name": self.repo, "owner": {"id": 9}}
        self.pr = {
            "state": "open", "draft": True,
            "base": {"repo": repo, "ref": "main"},
            "head": {"repo": repo, "ref": f"factory/{self.job}", "sha": self.commit},
        }
        self.second_pr = copy.deepcopy(self.pr)
        self.second_pr["head"].update(ref=f"factory/{self.second_job}", sha=self.second_commit)
        self.user = {"id": 9, "login": "Owner", "type": "User"}
        self.api = Mock(side_effect=self.github)
        self.reviews = Reviews(root, self.repo, "public_client_id", self.api)

    def add_job(self, root, job, commit, pr):
        job_dir = root / "jobs" / job
        (job_dir / "round-1").mkdir(parents=True)
        (job_dir / "job.json").write_text(json.dumps({
            "id": job, "pr": pr, "round": 1, "stage": "review", "gate": "PASS",
            "branch": f"factory/{job}", "pr_url": f"https://github.com/{self.repo}/pull/{pr}",
        }))
        gate = job_dir / "round-1" / "checks.md"
        gate.write_text(f"GATE: PASS\nCOMMIT: {commit}\n")
        return gate

    def github(self, host, path, **kwargs):
        if path == "/login/oauth/access_token":
            refresh = kwargs["form"].get("grant_type") == "refresh_token"
            return {"access_token": "ghu_new" if refresh else "ghu_test", "expires_in": 3600,
                    "refresh_token": "ghr_new" if refresh else "ghr_test", "refresh_token_expires_in": 7200}
        responses = {
            "/login/device/code": {"device_code": "private-device", "user_code": "PUBLIC-CODE", "interval": 5, "expires_in": 900},
            "/user": self.user,
            f"/repos/{self.repo}/pulls/5": self.pr,
            f"/repos/{self.repo}/pulls/6": self.second_pr,
        }
        if path.endswith("/reviews"):
            return {"state": "APPROVED", "user": self.user, "commit_id": kwargs["payload"]["commit_id"]}
        return copy.deepcopy(responses[path])

    def start(self):
        key, response = self.reviews.action("start", self.target, "")
        self.assertEqual(response, {"state": "pending", "code": "PUBLIC-CODE", "interval": 5})
        return key

    def sign_in(self, key):
        self.reviews.pending[key].next_poll = 0
        return self.reviews.action("poll", self.target, key)

    def review_calls(self):
        return [call for call in self.api.call_args_list if call.args[1].endswith("/reviews")]

    def test_approves_only_checked_commit_under_owner_identity(self):
        pending = self.start()
        key, details = self.sign_in(pending)
        self.assertNotEqual(pending, key)
        self.assertEqual((details["state"], details["owner"]), ("ready", "owner"))
        approved = {**self.target, "confirmation": details["confirmation"]}
        self.assertFalse(self.review_calls())
        self.assertEqual(self.reviews.action("approve", approved, key), (None, {"state": "approved", "owner": "owner"}))
        self.api.assert_called_with("api.github.com", self.review_path, token="ghu_test", payload={
            "event": "APPROVE", "commit_id": self.commit,
        })
        with self.assertRaisesRegex(ReviewError, "stale"):
            self.reviews.action("approve", approved, key)
        self.assertEqual(len(self.review_calls()), 1)

    def test_wrong_identity_cannot_approve(self):
        key = self.start()
        self.user["login"] = "another-person"
        with self.assertRaisesRegex(ReviewError, "Only @owner"):
            self.sign_in(key)
        with self.assertRaisesRegex(ReviewError, "Sign in"):
            self.reviews.action("approve", self.target, key)
        self.assertFalse(self.review_calls())

    def test_head_change_cannot_approve(self):
        key, details = self.sign_in(self.start())
        self.pr["head"]["sha"] = "b" * 40
        with self.assertRaisesRegex(ReviewError, "no longer matches"):
            self.reviews.action("approve", {**self.target, "confirmation": details["confirmation"]}, key)
        self.assertFalse(self.review_calls())

    def test_gate_change_cannot_approve(self):
        key, details = self.sign_in(self.start())
        self.gate.write_text(f"GATE: FAIL\nCOMMIT: {self.commit}\n")
        with self.assertRaisesRegex(ReviewError, "passing factory gate"):
            self.reviews.action("approve", {**self.target, "confirmation": details["confirmation"]}, key)
        self.assertFalse(self.review_calls())

    def test_second_pr_reuses_session_and_requires_its_own_confirmation(self):
        key, signed_in = self.sign_in(self.start())
        self.reviews.action("approve", {**self.target, "confirmation": signed_in["confirmation"]}, key)
        second = {"job": self.second_job, "commit": self.second_commit, "number": 6}
        self.reviews.action("cancel", self.target, key)
        _, details = self.reviews.action("target", second, key)
        self.assertEqual((details["state"], details["number"]), ("ready", 6))
        with self.assertRaisesRegex(ReviewError, "stale"):
            self.reviews.action("approve", {**second, "confirmation": signed_in["confirmation"]}, key)
        self.assertEqual(len(self.review_calls()), 1)
        self.reviews.action("approve", {**second, "confirmation": details["confirmation"]}, key)
        self.assertEqual(len(self.review_calls()), 2)
        device_requests = [call for call in self.api.call_args_list if call.args[1] == "/login/device/code"]
        self.assertEqual(len(device_requests), 1)

    def test_refresh_reuses_browser_session_and_sign_out_invalidates_it(self):
        key, details = self.sign_in(self.start())
        self.reviews.sessions[key].token_expires = 0
        targets = {**self.target, "confirmation": details["confirmation"]}
        self.reviews.action("approve", targets, key)
        self.assertEqual(self.review_calls()[0].kwargs["token"], "ghu_new")
        self.assertEqual(self.reviews.sessions[key].refresh_token, "ghr_new")
        self.assertEqual(self.reviews.action("sign-out", {}, key), ("", {"state": "signed-out"}))
        self.assertEqual(self.reviews.action("target", self.target, key)[1]["state"], "signed-out")
        with self.assertRaisesRegex(ReviewError, "Sign in"):
            self.reviews.action("approve", targets, key)

    def http_connection(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), ControlCenterHandler)
        server.reviews = self.reviews
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        self.addCleanup(connection.close)
        return connection

    def test_browser_oauth_requires_the_matching_cookie_and_state(self):
        connection = self.http_connection()
        origin = f"http://127.0.0.1:{connection.port}"
        secret = self.reviews.jobs_dir.parent / "oauth-secret"
        secret.write_text("test-client-secret")
        secret.chmod(0o600)
        self.reviews.browser_origin = origin
        self.reviews.oauth_secret_file = secret

        connection.request("POST", "/api/approvals/start", json.dumps(self.target), {
            "Content-Type": "application/json", "Origin": origin,
        })
        response = connection.getresponse()
        self.assertEqual(response.status, 200)
        cookie = response.getheader("Set-Cookie").split(";", 1)[0]
        self.assertIn("SameSite=Lax", response.getheader("Set-Cookie"))
        link = json.loads(response.read())["url"]
        auth = urlsplit(link)
        self.assertEqual((auth.netloc, auth.path), ("github.com", "/login/oauth/authorize"))
        params = parse_qs(auth.query)
        self.assertEqual(params["redirect_uri"], [origin + "/api/approvals/callback"])
        self.assertEqual(params["code_challenge_method"], ["S256"])

        callback = "/api/approvals/callback?" + urlencode({"state": params["state"][0], "code": "test-auth-code"})
        for cookie_header, path in [("", callback), (cookie, callback.replace(params["state"][0], "a" * 43))]:
            connection.request("GET", path, headers={"Cookie": cookie_header})
            response = connection.getresponse()
            self.assertEqual(response.status, 403)
            response.read()
        self.api.assert_not_called()

        connection.request("GET", callback, headers={"Cookie": cookie})
        response = connection.getresponse()
        self.assertEqual(response.status, 303)
        self.assertEqual(response.getheader("Location"), f"/control-center.html?review_job={self.job}#register")
        session_cookie = next(value.split(";", 1)[0] for name, value in response.getheaders()
                              if name == "Set-Cookie" and value.startswith("factory_review="))
        response.read()
        form = self.api.call_args_list[0].kwargs["form"]
        self.assertEqual(form["client_secret"], "test-client-secret")
        self.assertNotEqual(form["code_verifier"], params["code_challenge"][0])

        connection.request("POST", "/api/approvals/target", json.dumps(self.target), {
            "Content-Type": "application/json", "Origin": origin, "Cookie": session_cookie,
        })
        response = connection.getresponse()
        self.assertEqual(json.loads(response.read())["owner"], "owner")
        self.assertFalse(self.review_calls())

    def test_private_https_origin_uses_its_exact_host_and_secure_cookies(self):
        connection = self.http_connection()
        origin, host = "https://cora.tailnet.ts.net:10008", "cora.tailnet.ts.net:10008"
        secret = self.reviews.jobs_dir.parent / "oauth-secret"
        secret.write_text("test-client-secret")
        secret.chmod(0o600)
        self.reviews.browser_origin = origin
        self.reviews.oauth_secret_file = secret

        connection.request("GET", "/control-center.html", headers={"Host": host})
        response = connection.getresponse()
        self.assertEqual(response.status, 200)
        response.read()
        for headers in ({"Host": "other.tailnet.ts.net:10008"}, {"Host": host, "Origin": "http://" + host}):
            connection.request("POST", "/api/approvals/start", json.dumps(self.target),
                               {"Content-Type": "application/json", **headers})
            response = connection.getresponse()
            self.assertEqual(response.status, 403)
            response.read()

        connection.request("POST", "/api/approvals/start", json.dumps(self.target), {
            "Content-Type": "application/json", "Host": host, "Origin": origin,
        })
        response = connection.getresponse()
        self.assertEqual(response.status, 200)
        self.assertIn("; Secure;", response.getheader("Set-Cookie"))
        cookie = response.getheader("Set-Cookie").split(";", 1)[0]
        params = parse_qs(urlsplit(json.loads(response.read())["url"]).query)
        self.assertEqual(params["redirect_uri"], [origin + "/api/approvals/callback"])

        callback = "/api/approvals/callback?" + urlencode({"state": params["state"][0], "code": "test-auth-code"})
        connection.request("GET", callback, headers={"Host": host, "Cookie": cookie})
        response = connection.getresponse()
        self.assertEqual(response.status, 303)
        self.assertTrue(all("; Secure;" in value for name, value in response.getheaders() if name == "Set-Cookie"))
        response.read()

    def test_foreign_origin_cannot_start_or_complete_approval(self):
        connection = self.http_connection()
        for action in ("start", "approve"):
            connection.request("POST", f"/api/approvals/{action}", json.dumps(self.target), {
                "Content-Type": "application/json", "Origin": "https://example.com",
            })
            response = connection.getresponse()
            self.assertEqual(response.status, 403)
            response.read()
        self.api.assert_not_called()


if __name__ == "__main__":
    unittest.main()

"""Serve Control Center on loopback with optional owner-authenticated PR reviews."""

import argparse
import base64
from dataclasses import dataclass, field
import hashlib
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
from threading import Lock
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


ROOT = Path(__file__).resolve().parent
API = "/api/approvals"
COOKIE = "factory_review"
BROWSER_COOKIE = "factory_browser_sign_in"
CALLBACK = API + "/callback"
REVIEW_STAGES = {"review", "approve", "needs-human"}


class ReviewError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def github(host, path, *, form=None, token=None, payload=None):
    headers = {"Accept": "application/json", "User-Agent": "AI-Agent-Center"}
    data = None
    if token:
        headers.update({"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    if form is not None:
        data = urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    try:
        request = Request(f"https://{host}{path}", data, headers)
        with build_opener(NoRedirect).open(request, timeout=10) as response:
            return json.load(response)
    except HTTPError as error:
        if error.code == 401:
            raise ReviewError(401, "Your GitHub sign-in has expired. Sign in again to continue.") from error
        raise ReviewError(502, f"GitHub returned HTTP {error.code}. Check the pull request on GitHub.") from error
    except (OSError, URLError, ValueError) as error:
        raise ReviewError(502, "Could not confirm the GitHub response. Check the pull request before retrying.") from error


@dataclass(frozen=True)
class Target:
    job: str
    number: int
    branch: str
    commit: str


@dataclass
class PendingSignIn:
    target: Target
    device_code: str
    expires: float
    interval: int
    next_poll: float


@dataclass(frozen=True)
class BrowserSignIn:
    target: Target
    state: str
    verifier: str
    expires: float


@dataclass
class OwnerSession:
    owner_id: int
    token: str
    token_expires: float
    refresh_token: str
    refresh_expires: float
    browser: bool = False
    confirmations: dict = field(default_factory=dict)

    @property
    def expires(self):
        return max(self.token_expires, self.refresh_expires)


class Reviews:
    def __init__(self, root, repository, client_id, request=github, jobs_dir=None,
                 browser_origin=None, oauth_secret_file=None):
        self.jobs_dir = (jobs_dir or root / "jobs").resolve()
        self.repository = repository.casefold()
        self.owner = self.repository.split("/", 1)[0]
        self.base = json.loads((root / "config.json").read_text(encoding="utf-8"))["base_branch"]
        self.client_id = client_id
        self.request = request
        self.browser_origin = browser_origin
        self.oauth_secret_file = oauth_secret_file
        self.browser_pending = {}
        self.pending = {}
        self.sessions = {}
        self.lock = Lock()

    def target(self, job):
        if not isinstance(job, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-]{0,79}", job):
            raise ReviewError(400, "Invalid job ID.")
        folder = self.jobs_dir / job
        try:
            if folder.resolve() != folder:
                raise ValueError("Job directory is a link")
            record = json.loads((folder / "job.json").read_text(encoding="utf-8"))
            number, round_number = record["pr"], record["round"]
            if (record["id"] != job or record["stage"] not in REVIEW_STAGES or record["gate"] != "PASS"
                    or type(number) is not int or number < 1 or type(round_number) is not int or round_number < 1
                    or record["branch"] != f"factory/{job}"
                    or record["pr_url"].casefold() != f"https://github.com/{self.repository}/pull/{number}"):
                raise ValueError("Job is not ready for approval")
            lines = (folder / f"round-{round_number}" / "checks.md").read_text(encoding="utf-8").splitlines()
            match = re.fullmatch(r"COMMIT: ([a-f0-9]{40})", lines[1])
            if lines[0] != "GATE: PASS" or not match:
                raise ValueError("No passing gate commit")
        except (OSError, ValueError, IndexError, KeyError, TypeError, AttributeError) as error:
            raise ReviewError(409, "Approval requires a live pull request with a passing factory gate.") from error
        return Target(job, number, record["branch"], match[1])

    def oauth_secret(self):
        if not self.browser_origin:
            return None
        path = self.oauth_secret_file
        try:
            info = path.stat()
            if not path.is_file() or path.is_symlink() or (os.name == "posix" and (info.st_uid != os.getuid() or info.st_mode & 0o077)):
                raise ReviewError(503, "The GitHub client secret file must be readable only by the server owner.")
            return path.read_text(encoding="utf-8").strip() or None
        except FileNotFoundError:
            return None
        except OSError as error:
            raise ReviewError(503, "The server cannot read the GitHub client secret file.") from error

    def start_browser(self, target):
        key = secrets.token_urlsafe(32)
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        self.browser_pending[key] = BrowserSignIn(target, state, verifier, time.monotonic() + 600)
        params = {
            "client_id": self.client_id, "redirect_uri": self.browser_origin + CALLBACK,
            "state": state, "code_challenge": challenge, "code_challenge_method": "S256", "scope": "offline_access",
        }
        return key, {"state": "browser", "url": "https://github.com/login/oauth/authorize?" + urlencode(params)}

    def complete_browser(self, key, state, code):
        with self.lock:
            pending = self.browser_pending.get(key)
            if not pending or pending.expires <= time.monotonic() or not secrets.compare_digest(pending.state, state):
                raise ReviewError(403, "This GitHub sign-in is invalid or expired. Start again in Control Center.")
            self.browser_pending.pop(key)
            secret = self.oauth_secret()
            if not code or not secret:
                raise ReviewError(403, "GitHub sign-in was cancelled or is unavailable. Start again in Control Center.")
            grant = self.request("github.com", "/login/oauth/access_token", form={
                "client_id": self.client_id, "client_secret": secret, "code": code,
                "redirect_uri": self.browser_origin + CALLBACK, "code_verifier": pending.verifier,
            })
            session = self.owner_session(grant)
            session.browser = True
            signed_in = secrets.token_urlsafe(32)
            self.sessions[signed_in] = session
            return signed_in, pending.target.job

    def start(self, target):
        grant = self.request("github.com", "/login/device/code", form={
            "client_id": self.client_id, "scope": "offline_access",
        })
        if not grant.get("device_code"):
            raise ReviewError(502, "GitHub sign-in is unavailable. Enable Device Flow in the GitHub App settings.")
        now = time.monotonic()
        interval = max(5, int(grant["interval"]))
        key = secrets.token_urlsafe(32)
        self.pending[key] = PendingSignIn(target, grant["device_code"], now + int(grant["expires_in"]), interval, now + interval)
        return key, {"state": "pending", "code": grant["user_code"], "interval": interval}

    def poll(self, pending, key):
        now = time.monotonic()
        if now < pending.next_poll:
            return None, {"state": "pending", "interval": pending.interval}
        grant = self.request("github.com", "/login/oauth/access_token", form={
            "client_id": self.client_id, "device_code": pending.device_code,
            "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
        })
        if grant.get("error") in {"authorization_pending", "slow_down"}:
            if grant["error"] == "slow_down":
                pending.interval += 5
            pending.next_poll = now + pending.interval
            return None, {"state": "pending", "interval": pending.interval}
        self.pending.pop(key)
        session = self.owner_session(grant)
        if self.target(pending.target.job) != pending.target:
            raise ReviewError(409, "The job changed during sign-in. Reopen it and review the current commit.")
        signed_in = secrets.token_urlsafe(32)
        self.sessions[signed_in] = session
        return signed_in, self.prepare(session, pending.target)

    def owner_session(self, grant):
        session = OwnerSession(0, "", 0, "", 0)
        self.set_tokens(session, grant)
        owner = self.request("api.github.com", "/user", token=session.token)
        if owner.get("type") != "User" or owner.get("login", "").casefold() != self.owner or not owner.get("id"):
            raise ReviewError(403, f"Only @{self.owner} can approve from Control Center.")
        session.owner_id = owner["id"]
        return session

    def set_tokens(self, session, grant):
        token = grant.get("access_token", "")
        lifetime = int(grant.get("expires_in", 0))
        if not token.startswith("ghu_") or lifetime < 1:
            raise ReviewError(401, "GitHub sign-in did not complete or has expired. Sign in again to continue.")
        now = time.monotonic()
        session.token = token
        session.token_expires = now + lifetime
        session.refresh_token = grant.get("refresh_token", "")
        session.refresh_expires = now + int(grant.get("refresh_token_expires_in", 0)) if session.refresh_token else 0

    def access_token(self, session):
        now = time.monotonic()
        if session.refresh_token and session.refresh_expires > now and session.token_expires <= now + 30:
            form = {
                "client_id": self.client_id, "grant_type": "refresh_token", "refresh_token": session.refresh_token,
            }
            if session.browser:
                secret = self.oauth_secret()
                if not secret:
                    raise ReviewError(401, "GitHub browser sign-in is unavailable. Sign in again to continue.")
                form["client_secret"] = secret
            grant = self.request("github.com", "/login/oauth/access_token", form=form)
            self.set_tokens(session, grant)
        if session.token_expires <= now:
            raise ReviewError(401, "Your GitHub sign-in has expired. Sign in again to continue.")
        return session.token

    def prepare(self, session, target):
        confirmation = secrets.token_urlsafe(24)
        session.confirmations[target.job] = (target, confirmation)
        return {"state": "ready", "owner": self.owner, "confirmation": confirmation}

    def approve(self, session, target):
        token = self.access_token(session)
        path = f"/repos/{self.repository}/pulls/{target.number}"
        pr = self.request("api.github.com", path, token=token)
        if (pr["state"] != "open" or pr["base"]["repo"]["full_name"].casefold() != self.repository
                or pr["base"]["repo"]["owner"]["id"] != session.owner_id or pr["base"]["ref"] != self.base
                or (pr["head"].get("repo") or {}).get("full_name", "").casefold() != self.repository
                or pr["head"]["ref"] != target.branch or pr["head"]["sha"] != target.commit):
            raise ReviewError(409, "GitHub no longer matches this job's checked commit. Review the current pull request.")
        review = self.request("api.github.com", path + "/reviews", token=token, payload={
            "event": "APPROVE", "commit_id": target.commit,
        })
        if (review.get("state") != "APPROVED" or review.get("commit_id") != target.commit
                or (review.get("user") or {}).get("id") != session.owner_id):
            raise ReviewError(502, "GitHub did not confirm the owner approval. Check the pull request before retrying.")
        return {"state": "approved", "owner": self.owner}

    def action(self, action, data, key, *, origin=None, browser_key=""):
        with self.lock:
            now = time.monotonic()
            for pool in (self.pending, self.browser_pending, self.sessions):
                for expired in [item for item, session in pool.items() if session.expires <= now]:
                    pool.pop(expired)
            session = self.sessions.get(key)
            pending = self.pending.get(key)
            job, commit = data.get("job"), data.get("commit")
            if action == "target":
                target = self.target(job)
                details = self.prepare(session, target) if session else {"state": "signed-out"}
                if origin == self.browser_origin and self.oauth_secret():
                    details["sign_in"] = "browser"
                return None, {"number": target.number, "commit": target.commit, **details}
            if action == "start":
                target = self.target(job)
                if commit != target.commit or data.get("number") != target.number:
                    raise ReviewError(409, "The checked pull request or commit changed. Reopen the job to review it.")
                if session:
                    return None, self.prepare(session, target)
                if origin == self.browser_origin and self.oauth_secret():
                    self.browser_pending.pop(browser_key, None)
                    if len(self.browser_pending) >= 8:
                        raise ReviewError(429, "Too many pending sign-ins. Wait for one to expire.")
                    return self.start_browser(target)
                self.pending.pop(key, None)
                if len(self.pending) >= 8:
                    raise ReviewError(429, "Too many pending sign-ins. Wait for one to expire.")
                return self.start(target)
            if action == "cancel":
                if pending and (job, commit) == (pending.target.job, pending.target.commit):
                    self.pending.pop(key)
                return None, {"state": "cancelled"}
            if action == "sign-out":
                self.sessions.pop(key, None)
                self.pending.pop(key, None)
                self.browser_pending.pop(browser_key, None)
                return "", {"state": "signed-out"}
            if action == "poll":
                if not pending or (job, commit) != (pending.target.job, pending.target.commit):
                    raise ReviewError(401, "This sign-in expired. Sign in again to continue.")
                return self.poll(pending, key)
            if action == "approve":
                if not session:
                    raise ReviewError(401, "Sign in as the repository owner before approving.")
                target = self.target(job)
                prepared = session.confirmations.get(target.job)
                if (commit != target.commit or data.get("number") != target.number
                        or prepared != (target, data.get("confirmation"))):
                    raise ReviewError(409, "This approval confirmation is stale. Reopen the job and review the current commit.")
                # Consume only this confirmation before writing to GitHub.
                session.confirmations.pop(target.job)
                try:
                    return None, self.approve(session, target)
                except ReviewError as error:
                    if error.status == 401:
                        self.sessions.pop(key, None)
                    raise
            raise ReviewError(404, "Unknown approval action.")


class ControlCenterHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def loopback_host(self):
        return re.fullmatch(r"(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?", self.headers.get("Host", ""))

    def public_host(self):
        origin = self.server.reviews.browser_origin or ""
        return origin.startswith("https://") and self.headers.get("Host", "") == urlsplit(origin).netloc

    def allowed_host(self):
        return self.loopback_host() or self.public_host()

    def request_origin(self):
        return ("https://" if self.public_host() else "http://") + self.headers.get("Host", "")

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        if self.path.partition("?")[0] == CALLBACK:
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def guess_type(self, path):
        if path.endswith(".md"):
            return "text/plain; charset=utf-8"
        return super().guess_type(path)

    def translate_path(self, path):
        original = Path(super().translate_path(path))
        relative = original.relative_to(ROOT)
        if relative.parts and relative.parts[0] == "jobs":
            return str(self.server.reviews.jobs_dir.joinpath(*relative.parts[1:]))
        return str(original)

    def static(self, method):
        if not self.allowed_host():
            self.send_error(403)
            return
        try:
            path = Path(super().translate_path(self.path)).relative_to(ROOT)
            allowed_root = self.server.reviews.jobs_dir if path.parts and path.parts[0] == "jobs" else ROOT
            Path(self.translate_path(self.path)).resolve().relative_to(allowed_root)
        except ValueError:
            self.send_error(404)
            return
        if (path.as_posix() not in {"control-center.html", "dashboard.html"}
                and (not path.parts or path.parts[0] not in {"control-center", "jobs"}
                     or any(part.startswith(".") for part in path.parts)
                     or path.parts[0] == "jobs" and path.suffix and path.suffix not in {".json", ".md"})):
            self.send_error(404)
            return
        method()

    def do_GET(self):
        if urlsplit(self.path).path == CALLBACK:
            self.browser_callback()
        else:
            self.static(super().do_GET)

    def do_HEAD(self):
        self.static(super().do_HEAD)

    def log_request(self, code="-", size="-"):
        if self.path.partition("?")[0] == CALLBACK:
            self.log_message('"%s %s %s" %s %s', self.command, CALLBACK, self.request_version, code, size)
        else:
            super().log_request(code, size)

    def cookie(self, name):
        cookie = SimpleCookie(self.headers.get("Cookie", "")).get(name)
        return cookie.value if cookie else ""

    def set_session_cookie(self, name, key):
        same_site = "Lax" if name == BROWSER_COOKIE else "Strict"
        age = "" if key else "; Max-Age=0"
        secure = "; Secure" if self.public_host() else ""
        self.send_header("Set-Cookie", f"{name}={key}; Path={API}; HttpOnly{secure}; SameSite={same_site}{age}")

    def browser_callback(self):
        try:
            if not self.allowed_host() or self.server.reviews.browser_origin != self.request_origin():
                raise ReviewError(403, "Open the configured local Control Center to sign in.")
            args = parse_qs(urlsplit(self.path).query, max_num_fields=10)
            state = args.get("state", [""])[0]
            if not re.fullmatch(r"[A-Za-z0-9_-]{43}", state):
                raise ReviewError(403, "This GitHub sign-in is invalid. Start again in Control Center.")
            key, job = self.server.reviews.complete_browser(self.cookie(BROWSER_COOKIE), state, args.get("code", [""])[0])
        except ReviewError as error:
            self.send_error(error.status, str(error))
            return
        except (ValueError, TypeError, KeyError, AttributeError):
            self.send_error(400, "Invalid GitHub sign-in response. Start again in Control Center.")
            return
        self.send_response(303)
        self.send_header("Location", "/control-center.html?" + urlencode({"review_job": job}) + "#register")
        self.set_session_cookie(BROWSER_COOKIE, "")
        self.set_session_cookie(COOKIE, key)
        self.end_headers()

    def do_POST(self):
        try:
            if not self.allowed_host() or self.headers.get("Origin") != self.request_origin():
                raise ReviewError(403, "Open the local Control Center to submit a review.")
            path = urlsplit(self.path).path
            if not path.startswith(API + "/"):
                raise ReviewError(404, "Unknown approval action.")
            if self.headers.get_content_type() != "application/json":
                raise ReviewError(415, "Approval requests must use JSON.")
            length = int(self.headers.get("Content-Length", 0))
            if not 1 <= length <= 2048:
                raise ReviewError(400, "Invalid approval request length.")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ReviewError(400, "Invalid approval request.")
            key, response = self.server.reviews.action(
                path.removeprefix(API + "/"), data, self.cookie(COOKIE),
                origin=self.headers.get("Origin"), browser_key=self.cookie(BROWSER_COOKIE),
            )
            status = 200
        except ReviewError as error:
            status, key, response = error.status, None, {"error": str(error)}
        except (ValueError, KeyError, TypeError, AttributeError):
            status, key, response = 400, None, {"error": "Invalid approval request or GitHub response."}
        body = json.dumps(response).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if key is not None:
            self.set_session_cookie(BROWSER_COOKIE if response.get("state") == "browser" else COOKIE, key)
        self.end_headers()
        self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--repository", required=True, help="Personal GitHub repository in OWNER/REPO form")
    parser.add_argument("--client-id", required=True, help="Public client ID of the repository-scoped GitHub App")
    parser.add_argument("--jobs-dir", type=Path, help="Read live job records from this directory instead of factory/jobs")
    parser.add_argument("--browser-origin", help="Browser URL before the page path, for example http://127.0.0.1:8000 "
                        "or a private HTTPS origin such as https://host.tailnet.ts.net:10008")
    parser.add_argument("--oauth-secret-file", type=Path, default=Path.home() / ".config/ai-agent-center/github-oauth-secret",
                        help="Owner-only file containing the GitHub App client secret")
    options = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]+", options.repository):
        parser.error("Use a GitHub repository in OWNER/REPO form")
    if not re.fullmatch(r"[A-Za-z0-9_]{10,100}", options.client_id):
        parser.error("Use the GitHub App's client ID, not its numeric app ID")
    if options.browser_origin and not re.fullmatch(
            r"http://127\.0\.0\.1:[0-9]{1,5}|https://[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[0-9]{1,5})?", options.browser_origin):
        parser.error("Browser sign-in requires an HTTP 127.0.0.1 origin or an exact HTTPS origin, each without a path")
    with ThreadingHTTPServer(("127.0.0.1", options.port), ControlCenterHandler) as server:
        server.reviews = Reviews(ROOT, options.repository, options.client_id, jobs_dir=options.jobs_dir,
                                 browser_origin=options.browser_origin, oauth_secret_file=options.oauth_secret_file)
        print(f"Control Center: http://127.0.0.1:{server.server_port}/control-center.html", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()

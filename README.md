# AI Agent Center

AI Agent Center combines a GitHub issue-driven software factory with Control Center, a dashboard for watching jobs move through intake, planning, build, review, and approval.

## Open Control Center

From the repository root, run:

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory factory
```

On systems that provide Python as `python3`, use `python3` in the command. Open [Control Center](http://127.0.0.1:8000/control-center.html). Choose a theme, select a room to inspect its activity, or open the [production roadmap](http://127.0.0.1:8000/control-center.html#roadmap).

The bundled example run works immediately. Live jobs appear when the factory writes records under `factory/jobs/`. The local server also serves the [classic board](http://127.0.0.1:8000/dashboard.html).

## Factory and release status

This repository contains the current Control Center and the reference Claude Code runner. The runner requires a compatible POSIX environment, authenticated GitHub CLI, and checks configured for the repository it processes. See the [upstream installation notes](INSTALL.md) and [factory design](DESIGN.md).

The production roadmap tracks CI, runner deployment, access and approval controls, and live release verification.

AI-Agent-Center is the first factory target. One job runs at a time. Passing jobs wait for the repository owner to merge on GitHub after the required PR checks pass.

### Prepare the Linux factory host

From the repository root with Git, Bash, Python 3, and Node.js 24 installed:

```sh
npm ci --ignore-scripts
npm exec -- playwright install --with-deps --only-shell chromium
bash factory/checks.sh
```

The factory gate runs the same source checks and Chromium tests in each job's worktree. Install Chromium and its Linux dependencies under the runner account before starting jobs. The first command in the gate checks source syntax before installing worktree dependencies or starting a browser.

### Connect GitHub as the factory app

Install the private GitHub App on the selected repository with read and write access to Contents, Issues, and Pull requests. Keep the private key and settings outside the checkout in `~/.config/ai-agent-center/`, with owner-only access. Use `github-app.pem` for the key and `github-app.json` for the settings:

```json
{"app_id": 12345, "repository": "fpokrzywa/AI-Agent-Center", "operator": "fpokrzywa"}
```

The Linux runner uses OpenSSL to open a short-lived session for that repository. Check access, then open Claude Code under the app identity:

```sh
factory/bin/github-app check
factory/bin/github-app run -- claude
```

App sessions expire after one hour. Start a fresh session to resume a job after expiration. Merge approved PRs from the repository owner's GitHub account.

### Approve a pull request from Control Center

Enable **Device Flow** under the installed GitHub App's settings and copy its **Client ID**. Start the approval-enabled server from the runner's main checkout:

```sh
python3 factory/control_center_server.py --port 8000 \
  --repository fpokrzywa/AI-Agent-Center --client-id YOUR_GITHUB_APP_CLIENT_ID
```

Open the loopback URL printed by the server. If Cora runs the server, use a local SSH port forward to Cora's loopback port. The server reads live jobs on Cora.

In **Live jobs**, open a job with a passing factory gate and choose **Review approval**. Review the linked changed files and the checked commit. Sign in on GitHub as the repository owner once per browser session, then choose **Submit approval** for each pull request. GitHub records each review against the checked commit under your account. If the pull request head changes, review and check the new commit before submitting an approval. Merge remains a separate action on GitHub.

This server supports personally owned repositories. Use **Sign out of Control Center** in the approval panel to end the session. Sign in again after a server restart or if GitHub revokes the session. Control Center keeps your GitHub credentials in server memory and renews access as needed during the session. The factory runner uses its own GitHub App installation credentials.

#### Reuse your GitHub browser login

For browser sign-in, add the exact Control Center origin plus `/api/approvals/callback` to the GitHub App's **Callback URL** list. Generate a GitHub App client secret and store it in `~/.config/ai-agent-center/github-oauth-secret` on the approval server, readable only by that server account. Start the server with `--browser-origin` set to the URL's origin. For example, when the browser opens the app from `http://127.0.0.1:49596`, use `--browser-origin http://127.0.0.1:49596` and register `http://127.0.0.1:49596/api/approvals/callback`. Use the browser-facing port of the SSH tunnel if it differs from the server's port.

To open Control Center without an SSH tunnel, keep the server on loopback and publish it inside your tailnet with Tailscale Serve, for example `tailscale serve --bg --https=10008 http://127.0.0.1:8090`. Start the server with `--browser-origin https://HOST.TAILNET.ts.net:10008` and register `https://HOST.TAILNET.ts.net:10008/api/approvals/callback`. The server then accepts that exact host and origin, and marks its approval cookies `Secure`.

To store the secret from an interactive Bash session on Cora, use this prompt and paste the secret when it asks. The input stays hidden and out of your shell history.

```bash
(
  umask 077
  read -rsp 'GitHub App client secret: ' control_center_secret
  printf '\n'
  if [ -n "$control_center_secret" ]; then
    secret_file=$(mktemp "$HOME/.config/ai-agent-center/.github-oauth-secret.XXXXXX") || exit
    printf '%s\n' "$control_center_secret" > "$secret_file" &&
      mv "$secret_file" "$HOME/.config/ai-agent-center/github-oauth-secret"
  fi
)
```

Choose **Continue with GitHub** in the review panel. GitHub can use your existing login and return to the same PR. GitHub may ask for consent when connecting the app and may require sign-in if your GitHub session expired. Without an installed client secret, the approval server uses Device Flow.

## Pull request checks

Pull requests to `main` run syntax checks for the JavaScript, Python, and shell sources, validate the factory JSON, and test Control Center in headless Chromium. The browser test opens Review Lab and its recorded code review, then checks the Roadmap filters.

To run the browser checks locally with Node.js and Python installed:

```sh
npm ci --ignore-scripts
npm exec -- playwright install --only-shell chromium
npm run check:js
npm run test:browser
```

Set `CONTROL_CENTER_TEST_PORT` to a different port if 4173 is in use.

## Attribution and license

Based on [Software Factory for Claude Code (v2)](https://github.com/zazencodes/zazencodes-season-3/tree/main/src/software-factory-claude-code-v2) by Alex at ZazenCodes. This version adds Control Center and extends the factory with role-level cost reporting. The example jobs come from the upstream reference. The project carries the upstream [GNU General Public License v3](LICENSE).

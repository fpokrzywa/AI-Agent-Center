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

## Pull request checks

Pull requests to `main` run syntax checks for the JavaScript, Python, and shell sources, validate the factory JSON, and test Control Center in headless Chromium. The browser test opens Review Lab and its recorded code review, checks the Roadmap filters, and checks the Job register round labels.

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

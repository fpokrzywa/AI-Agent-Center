#!/usr/bin/env bash
# The gate runs this script with the job's worktree as its working directory.
set -euo pipefail

bash scripts/check-source.sh
npm ci --ignore-scripts --no-audit --no-fund
CI=1 npm run test:browser

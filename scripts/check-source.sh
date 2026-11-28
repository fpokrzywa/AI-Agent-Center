#!/usr/bin/env bash
set -euo pipefail

node scripts/check-javascript.mjs
python3 -m py_compile factory/bin/job factory/bin/gate factory/bin/route factory/bin/github-app
bash -n factory/checks.sh
for file in factory/config.json examples/jobs/*/job.json; do
  printf 'Checking %s\n' "$file"
  python3 -m json.tool "$file" > /dev/null
done
python3 -m unittest discover -s tests -p 'test_*.py'

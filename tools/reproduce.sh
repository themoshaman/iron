#!/bin/sh
# Full local developer checks. See README for optional libraries.
set -eu
cd "$(dirname "$0")/.."
node tools/build.js
node --test
node tools/fuzz.js
node tools/lsp-bench.js
node tools/bench.js
python3 -B verification/ownership.py
python3 -B verification/bindings.py
node -e "console.log(require('./src/backend').opencl(require('./src/iron').compile(require('fs').readFileSync('examples/device.iron','utf8')).functions.get('score')))" | python3 -B verification/device_contract.py
node tools/backends.js
node tools/integration.js
node iron.js demo

node tools/acceptance.js

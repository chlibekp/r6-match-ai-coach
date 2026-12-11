#!/usr/bin/env bash
# Downloads sample Siege replays from the r6-dissect test suite (MIT) into ./samples
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p samples
base="https://raw.githubusercontent.com/redraskal/r6-dissect/main/dissect/test/data/replays/valid"
for f in Y9S1/custom_1 Y8S1/ranked_1 Y8S2/spectator_recorder_site_test_1; do
  name="$(echo "$f" | tr / _)"
  [ "$f" = "Y9S1/custom_1" ] && name="custom_1"
  echo "→ $name.rec"
  curl -fsSL "$base/$f.rec" -o "samples/$name.rec"
  curl -fsSL "$base/$f.rec.json" -o "samples/$name.rec.json"
done
echo "done"

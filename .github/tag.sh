#!/bin/bash
# Tags the current commit as the next version and pushes the tag. See "Versions" in README.md.
set -euo pipefail

features() { git show "$1:frontend/public/system/roadmap.yaml" | grep -c -- '- feature:' || true; }

[[ -z $(git tag --list 'v*' --contains HEAD) ]] || { echo 'Already part of a version'; exit 0; }
last=$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)
IFS=. read -r major minor patch <<< "${last#v}"
if [[ -z $last ]]; then next=v1.0.0
elif [[ ${MAJOR:-} == true ]]; then next=v$((major + 1)).0.0
elif (( $(features HEAD) > $(features "$last") )); then next=v$major.$((minor + 1)).0
else next=v$major.$minor.$((patch + 1))
fi
git tag "$next"
git push origin "$next"

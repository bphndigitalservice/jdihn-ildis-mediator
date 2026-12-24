#!/usr/bin/env bash
set -euo pipefail

VERSION=""

usage() {
  echo "Usage: $0 [--version X.Y.Z]" >&2
  echo "Print the next semantic version for this repository." >&2
}

while [[ $# -gt 0 ]]; do
  case $1 in
    --version)
      VERSION="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

if [[ -n "$VERSION" ]]; then
  if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Error: --version must be a semantic version like 1.0.0" >&2
    exit 1
  fi
  echo "$VERSION"
  exit 0
fi

if git describe --exact-match --tags HEAD >/dev/null 2>&1; then
  echo "HEAD is already released as $(git describe --exact-match --tags HEAD)" >&2
  exit 2
fi

LATEST="$(git tag -l 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname | head -n 1)"
if [[ -z "$LATEST" ]]; then
  echo "1.0.0"
  exit 0
fi

CURRENT="${LATEST#v}"
MAJOR="${CURRENT%%.*}"
REST="${CURRENT#*.}"
MINOR="${REST%%.*}"
PATCH="${REST#*.}"

RANGE="${LATEST}..HEAD"
SUBJECTS="$(git log --format=%s "$RANGE")"
BODIES="$(git log --format=%B "$RANGE")"

if [[ -z "$SUBJECTS" ]]; then
  echo "No commits after ${LATEST}" >&2
  exit 2
fi

if grep -Eq '^[a-z]+(\([^)]+\))?!:' <<<"$SUBJECTS" || grep -q 'BREAKING CHANGE' <<<"$BODIES"; then
  echo "$((MAJOR + 1)).0.0"
  exit 0
fi

if grep -Eq '^feat(\([^)]+\))?:' <<<"$SUBJECTS"; then
  echo "${MAJOR}.$((MINOR + 1)).0"
  exit 0
fi

if grep -Eq '^(fix|perf)(\([^)]+\))?:' <<<"$SUBJECTS"; then
  echo "${MAJOR}.${MINOR}.$((PATCH + 1))"
  exit 0
fi

echo "No releasable commits after ${LATEST}" >&2
exit 2

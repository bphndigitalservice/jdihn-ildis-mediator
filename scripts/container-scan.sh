#!/usr/bin/env bash
set -euo pipefail

IMAGE="${1:-}"
if [[ -z "$IMAGE" ]]; then
  echo "Usage: $0 <image:tag>" >&2
  echo "Scan a local mediator image for HIGH and CRITICAL vulnerabilities." >&2
  exit 1
fi

if command -v trivy >/dev/null 2>&1; then
  exec trivy image --severity HIGH,CRITICAL --exit-code 1 "$IMAGE"
fi

if command -v grype >/dev/null 2>&1; then
  exec grype "$IMAGE" --fail-on high
fi

echo "Error: install trivy or grype to scan ${IMAGE}" >&2
exit 1

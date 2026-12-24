#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "deploy/install.sh must run as root" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BINARY="${PROJECT_ROOT}/dist/jim"

if [[ ! -x "$BINARY" ]]; then
  echo "missing compiled binary: ${BINARY}" >&2
  echo "run bun run compile on the same OS and CPU architecture as this host" >&2
  exit 1
fi

systemd-sysusers "${SCRIPT_DIR}/jim.sysusers"
systemd-tmpfiles --create "${SCRIPT_DIR}/jim.tmpfiles"

install -d -o jim -g jim -m 0755 /opt/jim
install -o jim -g jim -m 0755 "$BINARY" /opt/jim/jim

if [[ ! -f /opt/jim/mapper.json ]]; then
  install -o jim -g jim -m 0644 "${PROJECT_ROOT}/mapper.json" /opt/jim/mapper.json
fi

if [[ ! -f /opt/jim/.env ]]; then
  install -o jim -g jim -m 0600 "${PROJECT_ROOT}/.env.example" /opt/jim/.env
  echo "wrote /opt/jim/.env from .env.example; edit it before relying on ingest"
fi

if [[ -f "${PROJECT_ROOT}/README.md" ]]; then
  install -o jim -g jim -m 0644 "${PROJECT_ROOT}/README.md" /opt/jim/README.md
fi

install -m 0644 "${SCRIPT_DIR}/jim.service" /etc/systemd/system/jim.service
systemctl daemon-reload
systemctl enable --now jim.service

echo "jim.service is enabled. Check with: systemctl status jim.service"
echo "If ILDIS_DOKUMEN_DIR is not /mnt/data/ildis/common/dokumen, add that path to ReadWritePaths in /etc/systemd/system/jim.service"

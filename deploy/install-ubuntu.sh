#!/usr/bin/env bash
set -euo pipefail

REPO="${JIM_REPO:-bphndigitalservice/jdihn-ildis-mediator}"
RELEASE_VERSION="${JIM_VERSION:-}"

usage() {
  cat <<'EOF'
Usage: install-ubuntu.sh [--version X.Y.Z]

Install jim on Ubuntu x86_64 from a GitHub Release. The host does not need a
clone of this repository.

  curl -fsSL https://raw.githubusercontent.com/bphndigitalservice/jdihn-ildis-mediator/main/deploy/install-ubuntu.sh | sudo bash

The installer downloads jim-linux-x64, mapper.json, and the systemd files, then
writes /opt/jim and enables jim.service.

Environment:
  JIM_VERSION   Release version without the leading v. Default: latest release.
  JIM_REPO      GitHub owner/repo. Default: bphndigitalservice/jdihn-ildis-mediator
EOF
}

while [[ $# -gt 0 ]]; do
  case $1 in
    --version)
      RELEASE_VERSION="$2"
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

if [[ "${EUID}" -ne 0 ]]; then
  echo "install-ubuntu.sh must run as root" >&2
  exit 1
fi

if [[ ! -f /etc/os-release ]]; then
  echo "install-ubuntu.sh supports Ubuntu only" >&2
  exit 1
fi

OS_ID="$(
  # shellcheck disable=SC1091
  . /etc/os-release
  printf '%s' "${ID:-}"
)"
if [[ "${OS_ID}" != "ubuntu" ]]; then
  echo "install-ubuntu.sh supports Ubuntu only" >&2
  exit 1
fi

ARCH="$(uname -m)"
if [[ "$ARCH" != "x86_64" ]]; then
  echo "install-ubuntu.sh supports x86_64 only; this host is ${ARCH}" >&2
  exit 1
fi

if ! command -v curl >/dev/null 2>&1 || ! command -v install >/dev/null 2>&1; then
  apt-get update
  apt-get install -y --no-install-recommends curl ca-certificates coreutils
fi

if [[ -n "$RELEASE_VERSION" ]]; then
  TAG="v${RELEASE_VERSION#v}"
else
  LATEST_URL="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")"
  TAG="${LATEST_URL##*/}"
fi

if [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "could not resolve a semantic release tag: ${TAG}" >&2
  exit 1
fi

TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

download() {
  local url="$1"
  local dest="$2"
  echo "downloading ${url}"
  curl -fsSL "$url" -o "$dest"
}

download "https://github.com/${REPO}/releases/download/${TAG}/jim-linux-x64" "${TMPDIR}/jim-linux-x64"
download "https://raw.githubusercontent.com/${REPO}/${TAG}/mapper.json" "${TMPDIR}/mapper.json"
download "https://raw.githubusercontent.com/${REPO}/${TAG}/deploy/jim.service" "${TMPDIR}/jim.service"
download "https://raw.githubusercontent.com/${REPO}/${TAG}/deploy/jim.sysusers" "${TMPDIR}/jim.sysusers"
download "https://raw.githubusercontent.com/${REPO}/${TAG}/deploy/jim.tmpfiles" "${TMPDIR}/jim.tmpfiles"

if ! grep -aq $'\x7fELF' "${TMPDIR}/jim-linux-x64"; then
  echo "downloaded jim-linux-x64 is not an ELF binary" >&2
  exit 1
fi

systemd-sysusers "${TMPDIR}/jim.sysusers"
systemd-tmpfiles --create "${TMPDIR}/jim.tmpfiles"

install -d -o jim -g jim -m 0755 /opt/jim
install -o jim -g jim -m 0755 "${TMPDIR}/jim-linux-x64" /opt/jim/jim

if [[ ! -f /opt/jim/mapper.json ]]; then
  install -o jim -g jim -m 0644 "${TMPDIR}/mapper.json" /opt/jim/mapper.json
fi

if [[ ! -f /opt/jim/.env ]]; then
  cat > /opt/jim/.env <<'EOF'
PORT=8787
WEBHOOK_SECRET=
ALLOWED_SOURCE_NAMES=
ALLOWED_JENIS=Peraturan Menteri
ALLOWED_INSTITUTION_IDS=
ALLOWED_EXTERNAL_INSTITUTION_IDS=
MAPPING_DB_PATH=/var/lib/jim/mapping.sqlite
MAPPER_PATH=/opt/jim/mapper.json
ILDIS_DB_HOST=127.0.0.1
ILDIS_DB_PORT=3306
ILDIS_DB_USER=
ILDIS_DB_PASSWORD=
ILDIS_DB_NAME=
ILDIS_DOKUMEN_DIR=/mnt/data/ildis/common/dokumen
ILDIS_PUBLIC_DOMAIN=https://jdih.kemenkum.go.id
EOF
  chown jim:jim /opt/jim/.env
  chmod 0600 /opt/jim/.env
  echo "wrote /opt/jim/.env; edit it before relying on ingest"
fi

install -m 0644 "${TMPDIR}/jim.service" /etc/systemd/system/jim.service
systemctl daemon-reload
systemctl enable jim.service

SECRET="$(awk -F= '/^WEBHOOK_SECRET=/{print substr($0, index($0, "=") + 1)}' /opt/jim/.env)"
if [[ -n "${SECRET}" ]]; then
  systemctl restart jim.service
  echo "jim.service ${TAG} is running. Check with: systemctl status jim.service"
else
  echo "jim.service ${TAG} is installed and enabled."
  echo "Edit /opt/jim/.env, then run: systemctl restart jim.service"
fi

echo "If ILDIS_DOKUMEN_DIR is not /mnt/data/ildis/common/dokumen, add that path to ReadWritePaths in /etc/systemd/system/jim.service"

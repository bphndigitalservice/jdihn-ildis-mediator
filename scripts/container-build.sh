#!/usr/bin/env bash
set -euo pipefail

REGISTRY="${DOCKER_REGISTRY:-container-registry.bphn.go.id}"
REPOSITORY_PATH="${DOCKER_REPOSITORY_PATH:-internal-bphn}"
PLATFORMS="${DOCKER_PLATFORMS:-linux/amd64}"
IMAGE_NAME="${DOCKER_IMAGE_NAME:-jdihn-ildis-mediator}"
VERSION=""
DOCKERFILE="${DOCKER_DOCKERFILE:-Dockerfile}"

# Auto-detect container CLI: prefer podman if available, fall back to docker
if [[ -z "${CONTAINER_CLI:-}" ]]; then
  if command -v podman &>/dev/null; then
    CONTAINER_CLI="podman"
  else
    CONTAINER_CLI="docker"
  fi
fi

usage() {
  echo "Usage: $0 --version <version> [options]"
  echo ""
  echo "Build and push container images to the private registry."
  echo ""
  echo "Options:"
  echo "  --version VERSION      Semantic version (required, e.g. 1.0.0)"
  echo "  --platform PLATFORMS  Comma-separated platforms (default: linux/amd64)"
  echo "  --container-cli CLI   Container runtime: docker or podman (default: auto-detect)"
  echo "  -h, --help            Show this help message"
  echo ""
  echo "Environment variables (alternative to flags):"
  echo "  NEXT_RELEASE_VERSION        Version (used by release.sh)"
  echo "  DOCKER_PLATFORMS            Target platforms"
  echo "  CONTAINER_CLI               docker or podman"
  echo "  DOCKER_REGISTRY             Registry URL (default: container-registry.bphn.go.id)"
  echo "  DOCKER_REPOSITORY_PATH      Repository path (default: internal-bphn)"
  echo "  DOCKER_IMAGE_NAME           Image name (default: jdihn-ildis-mediator)"
  echo "  DOCKER_DOCKERFILE           Dockerfile path (default: Dockerfile)"
  echo "  DOCKER_REGISTRY_USERNAME    Registry username"
  echo "  DOCKER_REGISTRY_PASSWORD    Registry password"
  echo ""
  echo "Examples:"
  echo "  ./scripts/container-build.sh --version 1.0.0"
  echo "  ./scripts/container-build.sh --version 1.0.0 --platform 'linux/amd64,linux/arm64'"
}

while [[ $# -gt 0 ]]; do
  case $1 in
    --version)
      VERSION="$2"
      shift 2
      ;;
    --platform)
      PLATFORMS="$2"
      shift 2
      ;;
    --container-cli)
      CONTAINER_CLI="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      usage
      exit 1
      ;;
  esac
done

# Version from --version flag, fallback to NEXT_RELEASE_VERSION env var
VERSION="${VERSION:-${NEXT_RELEASE_VERSION:-}}"
if [[ -z "$VERSION" ]]; then
  echo "Error: --version is required (or set NEXT_RELEASE_VERSION)"
  usage
  exit 1
fi
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Error: --version must be a semantic version like 1.0.0"
  exit 1
fi
if [[ -z "${DOCKER_REGISTRY_USERNAME:-}" ]]; then
  echo "Error: DOCKER_REGISTRY_USERNAME is required"
  exit 1
fi
if [[ -z "${DOCKER_REGISTRY_PASSWORD:-}" ]]; then
  echo "Error: DOCKER_REGISTRY_PASSWORD is required"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

# Parse version into components for tagging
MAJOR="${VERSION%%.*}"
MINOR_PATCH="${VERSION#*.}"
MINOR="${MINOR_PATCH%%.*}"

FULL_IMAGE_NAME="${REGISTRY}/${REPOSITORY_PATH}/${IMAGE_NAME}"

# Container registry login
echo "Logging in to $REGISTRY..."
echo "${DOCKER_REGISTRY_PASSWORD}" | $CONTAINER_CLI login "$REGISTRY" -u "${DOCKER_REGISTRY_USERNAME}" --password-stdin

# Tag strategy: semver + latest
TAGS=(
  "${FULL_IMAGE_NAME}:${VERSION}"
  "${FULL_IMAGE_NAME}:${MAJOR}.${MINOR}"
  "${FULL_IMAGE_NAME}:${MAJOR}"
  "${FULL_IMAGE_NAME}:latest"
)

echo "Building image for version: ${VERSION} on platforms: ${PLATFORMS} using ${CONTAINER_CLI}..."
echo "  Dockerfile: ${DOCKERFILE}"
echo "  Image: ${FULL_IMAGE_NAME}"

if [[ "$CONTAINER_CLI" == "podman" ]]; then
  # Podman: use manifest-based multi-platform build
  MANIFEST_NAME="${FULL_IMAGE_NAME}:${VERSION}"

  # Create manifest list
  $CONTAINER_CLI manifest create "$MANIFEST_NAME" 2>/dev/null || true

  # Build for each platform and add to manifest
  IFS=',' read -ra PLATFORM_LIST <<< "$PLATFORMS"
  for PLAT in "${PLATFORM_LIST[@]}"; do
    $CONTAINER_CLI build \
      --platform "$PLAT" \
      --manifest "$MANIFEST_NAME" \
      --file "$DOCKERFILE" \
      .
  done

  # Push manifest with all tags
  for TAG in "${TAGS[@]}"; do
    if [[ "$TAG" != "$MANIFEST_NAME" ]]; then
      $CONTAINER_CLI manifest push "$MANIFEST_NAME" "$TAG"
    fi
  done
  $CONTAINER_CLI manifest push "$MANIFEST_NAME" "$MANIFEST_NAME"
else
  # Docker: use buildx for multi-platform build
  BUILDER_NAME="jdihn-ildis-mediator-builder"
  if ! $CONTAINER_CLI buildx inspect "$BUILDER_NAME" &>/dev/null; then
    echo "Creating buildx builder: $BUILDER_NAME..."
    $CONTAINER_CLI buildx create --name "$BUILDER_NAME" --driver docker-container --use
  else
    $CONTAINER_CLI buildx use "$BUILDER_NAME"
  fi

  TAG_ARGS=()
  for TAG in "${TAGS[@]}"; do
    TAG_ARGS+=("--tag" "$TAG")
  done

  $CONTAINER_CLI buildx build \
    --platform "$PLATFORMS" \
    --file "$DOCKERFILE" \
    "${TAG_ARGS[@]}" \
    --push \
    .
fi

echo "Successfully pushed ${FULL_IMAGE_NAME} tags: ${VERSION}, ${MAJOR}.${MINOR}, ${MAJOR}, latest"
echo "Release complete for version ${VERSION} using ${CONTAINER_CLI}"

# Container build script design

## Intent

Release the JDIHN ILDIS Mediator image to the private registry with the same `--version` flow as the other BPHN services. The copied `scripts/container-build.sh` still targets `jdihn-console-web`.

## Goals

- Retarget `scripts/container-build.sh` at this repo.
- Keep registry login, semver tags, docker/podman, and `--platform`.
- Document the release command in the README.

## Non-goals

- Do not move the Dockerfile to `deploy/docker/Dockerfile.bun`.
- Do not bake runtime config (`WEBHOOK_SECRET`, ILDIS DB, mapper) into the image.
- Do not add a `release.sh` wrapper.
- Do not change Compose runtime behavior.

## Constraints

- Default registry: `container-registry.bphn.go.id`
- Default repository path: `internal-bphn`
- Default image name: `jdihn-ildis-mediator`
- Default Dockerfile: `Dockerfile`
- Default platform: `linux/amd64`
- Builder name: `jdihn-ildis-mediator-builder`
- Image tags: `{version}`, `{major}.{minor}`, `{major}`, `latest`
- Full image: `{registry}/{repository}/{image}:{tag}`
- Registry username and password come from `DOCKER_REGISTRY_USERNAME` and `DOCKER_REGISTRY_PASSWORD`
- No Next.js `NEXT_PUBLIC_*` build args
- `COMMIT_SHA` is not passed unless the Dockerfile later consumes it
- Script must be executable

## Approaches

1. **Retarget the script at the existing root Dockerfile** (picked). Least movement; matches how this repo already builds.
2. Move the Dockerfile to `deploy/docker/Dockerfile.bun` so the copied script stays unchanged. Extra layout with no runtime benefit.
3. Leave console-web defaults and require env overrides on every release. Easy to push the wrong image name.

## Behavior

```bash
./scripts/container-build.sh --version 1.0.0
```

`--help` prints mediator defaults. Missing `--version` (and missing `NEXT_RELEASE_VERSION`) exits non-zero. Missing registry credentials exits non-zero before the build. The script builds with the root `Dockerfile` and pushes:

`container-registry.bphn.go.id/internal-bphn/jdihn-ildis-mediator:1.0.0` plus `1.0`, `1`, and `latest`.

## README

Document the command, required registry env vars, and that `--platform` defaults to `linux/amd64`.

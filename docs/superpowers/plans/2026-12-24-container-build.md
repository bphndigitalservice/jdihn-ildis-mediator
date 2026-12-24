# Container build script Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Retarget `scripts/container-build.sh` so this repo can build and push `jdihn-ildis-mediator` to the private registry.

**Architecture:** Keep the copied release script’s login, tag, docker/podman, and platform flow. Change defaults, help text, and builder name to this project. Drop Next.js build args. Document the command in the README.

**Tech Stack:** Bash, Docker/Podman, existing root `Dockerfile`

**Spec:** `docs/superpowers/specs/2026-12-24-container-build-design.md`

## Global Constraints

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
- Do not move the Dockerfile
- Do not bake runtime config into the image
- Do not add `release.sh`
- Do not change Compose runtime behavior

## Review Focus

- `--help` still advertising `jdihn-console-web` or `deploy/docker/Dockerfile.bun`: help must show mediator defaults
- Missing `--version` and missing `NEXT_RELEASE_VERSION`: script exits non-zero and does not log in
- Missing `DOCKER_REGISTRY_USERNAME` or `DOCKER_REGISTRY_PASSWORD`: script exits non-zero before build
- `DOCKER_IMAGE_NAME` override: help/defaults stay mediator, but an explicit env override is honored
- Script left non-executable: `./scripts/container-build.sh --help` must run

---

### Task 1: Retarget the container build script

**Files:**
- Modify: `scripts/container-build.sh`
- Test: `test/container-build.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - Executable `scripts/container-build.sh`
  - `--help` exits 0 and prints `jdihn-ildis-mediator` and `Dockerfile`
  - `--help` does not print `jdihn-console-web`, `Dockerfile.bun`, `NEXT_PUBLIC_`, or `docker-release.sh`
  - Missing version exits non-zero and prints `--version is required`
  - Missing registry credentials with `--version 1.0.0` exits non-zero and mentions `DOCKER_REGISTRY_PASSWORD` or `DOCKER_REGISTRY_USERNAME`
  - Script source keeps `IMAGE_NAME="${DOCKER_IMAGE_NAME:-jdihn-ildis-mediator}"` so `DOCKER_IMAGE_NAME` can override the default

- [ ] **Step 1: Write the failing test**

Create `test/container-build.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const script = join(repoRoot, "scripts/container-build.sh");

async function run(args: string[], env: Record<string, string | undefined> = {}) {
  const proc = Bun.spawn({
    cmd: [script, ...args],
    cwd: repoRoot,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const exitCode = await proc.exited;
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  return { exitCode, stdout, stderr, output: `${stdout}${stderr}` };
}

describe("container-build.sh", () => {
  test("help shows mediator image and root Dockerfile", async () => {
    const result = await run(["--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("jdihn-ildis-mediator");
    expect(result.output).toContain("Dockerfile");
    expect(result.output).not.toContain("jdihn-console-web");
    expect(result.output).not.toContain("Dockerfile.bun");
    expect(result.output).not.toContain("NEXT_PUBLIC_");
    expect(result.output).not.toContain("docker-release.sh");
  });

  test("missing version exits non-zero", async () => {
    const result = await run([], { NEXT_RELEASE_VERSION: "" });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("--version is required");
  });

  test("missing registry password exits non-zero before build", async () => {
    const result = await run(["--version", "1.0.0"], {
      DOCKER_REGISTRY_USERNAME: "user",
      DOCKER_REGISTRY_PASSWORD: "",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("DOCKER_REGISTRY_PASSWORD");
  });

  test("DOCKER_IMAGE_NAME remains overridable", async () => {
    const source = await Bun.file(script).text();
    expect(source).toContain('IMAGE_NAME="${DOCKER_IMAGE_NAME:-jdihn-ildis-mediator}"');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test test/container-build.test.ts`
Expected: FAIL because help still shows console-web defaults, the script may not be executable, and credential checks still use the copied script behavior

- [ ] **Step 3: Retarget `scripts/container-build.sh`**

Change defaults and copy:

- `IMAGE_NAME` default `jdihn-ildis-mediator`
- `DOCKERFILE` default `Dockerfile`
- usage examples use `./scripts/container-build.sh`
- usage defaults name the mediator image and root `Dockerfile`
- remove `BUILD_ARG_NAMES` and the `.env` / `NEXT_PUBLIC_*` build-arg collection
- docker buildx builder name `jdihn-ildis-mediator-builder`
- keep registry, repository path, platform, login, tags, podman manifest flow, and `--push`

Then: `chmod +x scripts/container-build.sh`

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test test/container-build.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add scripts/container-build.sh test/container-build.test.ts
git commit -m "feat: retarget container build script for mediator"
```

---

### Task 2: Document the registry release command

**Files:**
- Modify: `README.md`
- Test: `test/container-build.test.ts`

**Interfaces:**
- Consumes: executable `scripts/container-build.sh` from Task 1
- Produces: README Docker section documents `./scripts/container-build.sh --version 1.0.0`, `DOCKER_REGISTRY_USERNAME`, `DOCKER_REGISTRY_PASSWORD`, and default platform `linux/amd64`

- [ ] **Step 1: Write the failing test**

Add to `test/container-build.test.ts`:

```ts
test("README documents the mediator registry release command", async () => {
  const readme = await Bun.file(join(repoRoot, "README.md")).text();
  expect(readme).toContain("./scripts/container-build.sh --version 1.0.0");
  expect(readme).toContain("DOCKER_REGISTRY_USERNAME");
  expect(readme).toContain("DOCKER_REGISTRY_PASSWORD");
  expect(readme).toContain("linux/amd64");
  expect(readme).toContain("jdihn-ildis-mediator");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test test/container-build.test.ts`
Expected: FAIL because README does not yet mention the release script

- [ ] **Step 3: Document the release command in `README.md`**

In the Docker section, add the registry release command, required username/password env vars, default platform `linux/amd64`, and that the pushed image is `container-registry.bphn.go.id/internal-bphn/jdihn-ildis-mediator`.

- [ ] **Step 4: Run the full suite**

Run: `bun test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add README.md test/container-build.test.ts
git commit -m "docs: document mediator registry image release"
```

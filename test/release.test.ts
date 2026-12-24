import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const nextVersion = join(repoRoot, "scripts/next-version.sh");

async function read(path: string): Promise<string> {
  return Bun.file(join(repoRoot, path)).text();
}

async function runVersion(cwd: string, args: string[] = []) {
  const proc = Bun.spawn({
    cmd: [nextVersion, ...args],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const exitCode = await proc.exited;
  const stdout = (await new Response(proc.stdout).text()).trim();
  const stderr = await new Response(proc.stderr).text();
  return { exitCode, stdout, stderr, output: `${stdout}${stderr}` };
}

function initRepo(): string {
  const dir = mkdtempSync(join(repoRoot, ".tmp-jim-version-"));
  const git = (args: string[]) => {
    const proc = Bun.spawnSync({
      cmd: ["git", ...args],
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr));
    }
  };
  git(["init"]);
  git(["config", "user.email", "jim@example.test"]);
  git(["config", "user.name", "jim"]);
  writeFileSync(join(dir, "README.md"), "jim\n");
  git(["add", "README.md"]);
  git(["commit", "-m", "chore: start"]);
  return dir;
}

function commit(dir: string, message: string, file = "README.md") {
  writeFileSync(join(dir, file), `${message}\n`);
  Bun.spawnSync({ cmd: ["git", "add", file], cwd: dir });
  const proc = Bun.spawnSync({
    cmd: ["git", "commit", "-m", message],
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(proc.stderr));
  }
}

function tag(dir: string, name: string) {
  const proc = Bun.spawnSync({ cmd: ["git", "tag", name], cwd: dir });
  if (proc.exitCode !== 0) {
    throw new Error("git tag failed");
  }
}

describe("next-version.sh", () => {
  const repos: string[] = [];

  afterEach(() => {
    for (const dir of repos) {
      rmSync(dir, { recursive: true, force: true });
    }
    repos.length = 0;
  });

  function repo(): string {
    const dir = initRepo();
    repos.push(dir);
    return dir;
  }

  test("starts at 1.0.0 when the repo has no version tag", async () => {
    const dir = repo();
    const result = await runVersion(dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("1.0.0");
  });

  test("bumps patch for a fix after the latest tag", async () => {
    const dir = repo();
    tag(dir, "v1.2.3");
    commit(dir, "fix: correct mapper lookup");
    const result = await runVersion(dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("1.2.4");
  });

  test("bumps minor for a feat after the latest tag", async () => {
    const dir = repo();
    tag(dir, "v1.2.3");
    commit(dir, "feat: add allow list");
    const result = await runVersion(dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("1.3.0");
  });

  test("bumps major for a breaking change after the latest tag", async () => {
    const dir = repo();
    tag(dir, "v1.2.3");
    commit(dir, "feat!: drop findDocumentType");
    const result = await runVersion(dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("2.0.0");
  });

  test("exits 2 when HEAD is already tagged", async () => {
    const dir = repo();
    tag(dir, "v1.2.3");
    const result = await runVersion(dir);
    expect(result.exitCode).toBe(2);
  });

  test("exits 2 when only chore commits landed after the latest tag", async () => {
    const dir = repo();
    tag(dir, "v1.2.3");
    commit(dir, "chore: update readme");
    const result = await runVersion(dir);
    expect(result.exitCode).toBe(2);
  });

  test("accepts an explicit version override", async () => {
    const dir = repo();
    const result = await runVersion(dir, ["--version", "3.4.5"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("3.4.5");
  });
});

describe("linux x64 jim and GitHub release", () => {
  test("compile:linux-x64 writes a linux x64 jim binary", async () => {
    const pkg = JSON.parse(await read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["compile:linux-x64"]).toContain("bun-linux-x64");
    expect(pkg.scripts["compile:linux-x64"]).toContain("dist/jim-linux-x64");
  });

  test("CI workflow tests the mediator", async () => {
    const workflow = await read(".github/workflows/ci.yml");
    expect(workflow).toContain("bun test");
    expect(workflow).toContain("oven-sh/setup-bun");
  });

  test("release workflow publishes GHCR image and linux x64 jim with semantic versions", async () => {
    const workflow = await read(".github/workflows/release.yml");
    expect(workflow).toContain("ghcr.io");
    expect(workflow).toContain("packages: write");
    expect(workflow).toContain("scripts/next-version.sh");
    expect(workflow).toContain("compile:linux-x64");
    expect(workflow).toContain("jim-linux-x64");
    expect(workflow).toContain("install-ubuntu.sh");
    expect(workflow).toContain("jdihn-ildis-mediator");
    expect(workflow).toMatch(/1\.0\.0|semver|next-version/);
  });

  test("README documents GHCR and the linux x64 jim release asset", async () => {
    const readme = await read("README.md");
    expect(readme).toContain("ghcr.io");
    expect(readme).toContain("jim-linux-x64");
    expect(readme).toContain(".github/workflows/release.yml");
  });
});

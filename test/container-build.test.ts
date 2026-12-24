import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

function stubCli(): { cli: string; logPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "container-build-cli-"));
  const cli = join(dir, "container-cli");
  const logPath = join(dir, "cli.log");
  writeFileSync(
    cli,
    `#!/usr/bin/env bash
echo "$@" >> "${logPath}"
exit 0
`,
  );
  chmodSync(cli, 0o755);
  writeFileSync(logPath, "");
  return { cli, logPath };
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

  test("empty registry password does not invoke the container CLI", async () => {
    const { cli, logPath } = stubCli();
    const result = await run(["--version", "1.0.0"], {
      CONTAINER_CLI: cli,
      DOCKER_REGISTRY_USERNAME: "user",
      DOCKER_REGISTRY_PASSWORD: "",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("DOCKER_REGISTRY_PASSWORD");
    expect(readFileSync(logPath, "utf8")).toBe("");
  });

  test("non-semver version exits before login", async () => {
    const { cli, logPath } = stubCli();
    const result = await run(["--version", "foo"], {
      CONTAINER_CLI: cli,
      DOCKER_REGISTRY_USERNAME: "user",
      DOCKER_REGISTRY_PASSWORD: "secret",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output.toLowerCase()).toContain("version");
    expect(readFileSync(logPath, "utf8")).toBe("");
  });

  test("scan script requires a local image tag and fails when no scanner exists", async () => {
    const scan = join(repoRoot, "scripts/container-scan.sh");
    const missing = await Bun.spawn({
      cmd: [scan],
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await missing.exited).not.toBe(0);

    const noScanner = await Bun.spawn({
      cmd: [scan, "jdihn-ildis-mediator:scan-test"],
      cwd: repoRoot,
      env: { ...process.env, PATH: "/usr/bin:/bin" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = `${await new Response(noScanner.stdout).text()}${await new Response(noScanner.stderr).text()}`;
    expect(await noScanner.exited).not.toBe(0);
    expect(output.toLowerCase()).toContain("trivy");
  });

  test("README documents the mediator registry release command", async () => {
    const readme = await Bun.file(join(repoRoot, "README.md")).text();
    expect(readme).toContain("./scripts/container-build.sh --version 1.0.0");
    expect(readme).toContain("DOCKER_REGISTRY_USERNAME");
    expect(readme).toContain("DOCKER_REGISTRY_PASSWORD");
    expect(readme).toContain("linux/amd64");
    expect(readme).toContain("jdihn-ildis-mediator");
  });
});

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

  test("README documents the mediator registry release command", async () => {
    const readme = await Bun.file(join(repoRoot, "README.md")).text();
    expect(readme).toContain("./scripts/container-build.sh --version 1.0.0");
    expect(readme).toContain("DOCKER_REGISTRY_USERNAME");
    expect(readme).toContain("DOCKER_REGISTRY_PASSWORD");
    expect(readme).toContain("linux/amd64");
    expect(readme).toContain("jdihn-ildis-mediator");
  });
});

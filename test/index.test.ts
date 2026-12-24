import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");

describe("production entry", () => {
  test("empty WEBHOOK_SECRET cannot start the production process", async () => {
    const proc = Bun.spawn({
      cmd: ["/opt/homebrew/bin/bun", "run", "src/index.ts"],
      cwd: repoRoot,
      env: {
        ...process.env,
        WEBHOOK_SECRET: "",
        PORT: "18787",
        MAPPING_DB_PATH: ":memory:",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const timeout = Bun.sleep(3000).then(() => "timeout" as const);
    const exited = await Promise.race([proc.exited, timeout]);
    if (exited === "timeout") {
      proc.kill();
      throw new Error("process started with empty WEBHOOK_SECRET");
    }

    const stderr = await new Response(proc.stderr).text();
    expect(exited).not.toBe(0);
    expect(stderr).toContain("WEBHOOK_SECRET is required");
  });

  test("missing mapper file cannot start the production process", async () => {
    const proc = Bun.spawn({
      cmd: ["/opt/homebrew/bin/bun", "run", "src/index.ts"],
      cwd: repoRoot,
      env: {
        ...process.env,
        WEBHOOK_SECRET: "secret",
        PORT: "18788",
        MAPPING_DB_PATH: ":memory:",
        MAPPER_PATH: "/tmp/does-not-exist-mapper.json",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const timeout = Bun.sleep(3000).then(() => "timeout" as const);
    const exited = await Promise.race([proc.exited, timeout]);
    if (exited === "timeout") {
      proc.kill();
      throw new Error("process started with a missing mapper file");
    }

    expect(exited).not.toBe(0);
  });

  test("healthcheck exits non-zero when the server is down", async () => {
    const proc = Bun.spawn({
      cmd: ["/opt/homebrew/bin/bun", "run", "src/index.ts", "--healthcheck"],
      cwd: repoRoot,
      env: {
        ...process.env,
        WEBHOOK_SECRET: "",
        PORT: "18789",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const exited = await proc.exited;
    expect(exited).not.toBe(0);
  });
});

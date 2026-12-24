import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");

async function read(path: string): Promise<string> {
  return Bun.file(join(repoRoot, path)).text();
}

describe("jim binary", () => {
  test("compile writes dist/jim", async () => {
    const pkg = JSON.parse(await read("package.json")) as { scripts: { compile: string } };
    expect(pkg.scripts.compile).toContain("--outfile dist/jim");
    expect(pkg.scripts.compile).not.toContain("jdihn-ildis-mediator");
  });

  test("container image runs /jim", async () => {
    const dockerfile = await read("Dockerfile");
    const compose = await read("docker-compose.yml");
    expect(dockerfile).toContain("--outfile /out/jim");
    expect(dockerfile).toContain("COPY --from=build --chown=10001:10001 /out/jim /jim");
    expect(dockerfile).toContain('CMD ["/jim", "--healthcheck"]');
    expect(dockerfile).toContain('ENTRYPOINT ["/jim"]');
    expect(dockerfile).not.toContain("jdihn-ildis-mediator");
    expect(compose).toContain('["CMD", "/jim", "--healthcheck"]');
  });

  test("compose runtime drops privileges and caps resources", async () => {
    const compose = await read("docker-compose.yml");
    expect(compose).toContain('user: "10001:10001"');
    expect(compose).toContain("read_only: true");
    expect(compose).toContain("cap_drop:");
    expect(compose).toContain("- ALL");
    expect(compose).toContain("no-new-privileges:true");
    expect(compose).toContain("pids_limit:");
    expect(compose).toContain("mem_limit:");
    expect(compose).toContain("cpus:");
  });
});

describe("host deploy artifacts", () => {
  test("systemd unit starts jim as a dedicated user", async () => {
    const unit = await read("deploy/jim.service");
    expect(unit).toContain("ExecStart=/opt/jim/jim");
    expect(unit).toContain("WorkingDirectory=/opt/jim");
    expect(unit).toContain("User=jim");
    expect(unit).toContain("Group=jim");
    expect(unit).toContain("EnvironmentFile=/opt/jim/.env");
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("NoNewPrivileges=true");
    expect(unit).toContain("WantedBy=multi-user.target");
  });

  test("sysusers and tmpfiles create the jim account and directories", async () => {
    const sysusers = await read("deploy/jim.sysusers");
    const tmpfiles = await read("deploy/jim.tmpfiles");
    expect(sysusers).toMatch(/^u\s+jim\s/m);
    expect(tmpfiles).toContain("/opt/jim");
    expect(tmpfiles).toContain("/var/lib/jim");
  });

  test("install script copies the jim binary and enables the unit", async () => {
    const install = await read("deploy/install.sh");
    expect(install).toContain("dist/jim");
    expect(install).toContain("/opt/jim/jim");
    expect(install).toContain("jim.service");
    expect(install).toContain("systemctl enable --now jim.service");
  });

  test("README documents the jim binary and systemd unit", async () => {
    const readme = await read("README.md");
    expect(readme).toContain("dist/jim");
    expect(readme).toContain("deploy/jim.service");
    expect(readme).toContain("/opt/jim/jim");
    expect(readme).toContain("./jim --healthcheck");
  });

  test("Ubuntu installer runs without cloning the repository", async () => {
    const install = await read("deploy/install-ubuntu.sh");
    expect(install).toContain("jim-linux-x64");
    expect(install).toContain("bphndigitalservice/jdihn-ildis-mediator");
    expect(install).toContain("/opt/jim/jim");
    expect(install).toContain("jim.service");
    expect(install).toContain("systemctl enable");
    expect(install).toContain("/var/lib/jim/mapping.sqlite");
    expect(install).toContain("x86_64");
    expect(install).toContain("ubuntu");
    expect(install).not.toContain("git clone");
    expect(install).not.toContain("dist/jim");
  });

  test("Ubuntu installer does not treat os-release VERSION as the jim release", async () => {
    const install = await read("deploy/install-ubuntu.sh");
    const sourceIndex = install.indexOf("/etc/os-release");
    expect(sourceIndex).toBeGreaterThan(-1);
    expect(install.slice(sourceIndex)).not.toContain("$VERSION");
    expect(install.slice(sourceIndex)).not.toContain("${VERSION");
  });

  test("Ubuntu installer help does not require root", async () => {
    const proc = Bun.spawn({
      cmd: ["bash", join(repoRoot, "deploy/install-ubuntu.sh"), "--help"],
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await proc.exited;
    const output = `${await new Response(proc.stdout).text()}${await new Response(proc.stderr).text()}`;
    expect(exitCode).toBe(0);
    expect(output).toContain("install-ubuntu.sh");
    expect(output).toContain("jim-linux-x64");
  });

  test("README documents the Ubuntu one-line install", async () => {
    const readme = await read("README.md");
    expect(readme).toContain("deploy/install-ubuntu.sh");
    expect(readme).toContain("curl -fsSL");
    expect(readme).toContain("sudo bash");
  });
});

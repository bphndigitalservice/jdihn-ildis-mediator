import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadJenisMapper } from "../src/mapper";

describe("jenis mapper", () => {
  test("maps default seed jenis names case-insensitively", () => {
    const mapper = loadJenisMapper(join(import.meta.dir, "..", "mapper.json"));
    expect(mapper.resolve("Peraturan Menteri")).toBe(25);
    expect(mapper.resolve("peraturan menteri")).toBe(25);
    expect(mapper.resolve("Peraturan Kementerian")).toBe(16);
  });

  test("returns null for an unmapped jenis", () => {
    const mapper = loadJenisMapper(join(import.meta.dir, "..", "mapper.json"));
    expect(mapper.resolve("Undang-Undang")).toBeNull();
    expect(mapper.resolve(undefined)).toBeNull();
  });

  test("uses ildis_id from the file rather than seed defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "mapper-"));
    const path = join(dir, "mapper.json");
    writeFileSync(path, JSON.stringify({ "Peraturan Menteri": { ildis_id: 99 } }));
    expect(loadJenisMapper(path).resolve("Peraturan Menteri")).toBe(99);
  });

  test("throws when the mapper file is missing", () => {
    expect(() => loadJenisMapper("/tmp/does-not-exist-mapper.json")).toThrow();
  });

  test("throws when the mapper file is not JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "mapper-"));
    const path = join(dir, "mapper.json");
    writeFileSync(path, "not-json");
    expect(() => loadJenisMapper(path)).toThrow();
  });

  test("throws when jenis keys collide after case folding", () => {
    const dir = mkdtempSync(join(tmpdir(), "mapper-"));
    const path = join(dir, "mapper.json");
    writeFileSync(
      path,
      JSON.stringify({
        "Peraturan Menteri": { ildis_id: 25 },
        "peraturan menteri": { ildis_id: 99 },
      }),
    );
    expect(() => loadJenisMapper(path)).toThrow();
  });
});

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJenisResolution, loadJenisMapper, type LiveJenis } from "../src/mapper";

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

describe("jenis resolution", () => {
  const liveType = { id: 25, name: "PERATURAN MENTERI", singkatan: "PERMEN" };

  function resolution(options: {
    allowedJenis?: string[];
    mappedId?: number | null;
    type?: LiveJenis | null;
  } = {}) {
    return createJenisResolution({
      allowedJenis: options.allowedJenis ?? ["Peraturan Menteri"],
      mapper: {
        resolve(jenis) {
          if (options.mappedId === null) {
            return null;
          }
          if (jenis === undefined) {
            return null;
          }
          return options.mappedId ?? 25;
        },
      },
      findDocumentTypeById: async () => (options.type === undefined ? liveType : options.type),
    });
  }

  test("returns the live ILDIS type for an allowed jenis", async () => {
    await expect(resolution().resolve("Peraturan Menteri")).resolves.toEqual({
      outcome: "resolved",
      type: liveType,
    });
  });

  test("matches allowed jenis case-insensitively", async () => {
    await expect(resolution().resolve("peraturan menteri")).resolves.toEqual({
      outcome: "resolved",
      type: liveType,
    });
  });

  test("filters a jenis that is not on the allow list", async () => {
    await expect(resolution().resolve("Undang-Undang")).resolves.toEqual({ outcome: "filtered" });
  });

  test("filters a padded jenis because allow-list compare does not trim", async () => {
    await expect(resolution().resolve(" Peraturan Menteri ")).resolves.toEqual({ outcome: "filtered" });
  });

  test("fails when an allowed jenis has no mapper entry", async () => {
    await expect(resolution({ mappedId: null }).resolve("Peraturan Menteri")).rejects.toThrow(
      "missing mapper entry for jenis Peraturan Menteri",
    );
  });

  test("fails when the mapped ILDIS type is missing", async () => {
    await expect(resolution({ type: null }).resolve("Peraturan Menteri")).rejects.toThrow(
      "missing document_type for id 25",
    );
  });
});

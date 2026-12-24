import { describe, expect, test } from "bun:test";
import type { Config } from "../src/config";
import { shouldIngest } from "../src/filter";
import type { ForwarderEvent } from "../src/types";

function baseConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 8787,
    webhookSecret: "secret",
    allowedSourceNames: ["peraturan.go.id"],
    allowedJenis: ["Peraturan Menteri"],
    allowedInstitutionIds: [42],
    allowedExternalInstitutionIds: ["27"],
    mappingDbPath: "/tmp/forwarder.sqlite",
    mapperPath: "./mapper.json",
    ildisDb: { host: "127.0.0.1", port: 3306, user: "ildis", password: "pw", database: "ildis" },
    ildisDokumenDir: "/tmp/dokumen",
    ildisPublicDomain: "https://jdih.kemenkum.go.id",
    downloadTimeoutMs: 15000,
    downloadMaxBytes: 50 * 1024 * 1024,
    ...overrides,
  };
}

function baseEvent(overrides: Partial<ForwarderEvent> = {}): ForwarderEvent {
  return {
    event_id: "evt-1",
    action: "insert",
    source_name: "peraturan.go.id",
    document_id: 98765,
    institution_id: 42,
    origin_key: "peraturan.go.id:12345",
    document: {
      judul: "Peraturan Menteri Contoh",
      jenis: "Peraturan Menteri",
      noPeraturan: "12",
      tahun_pengundangan: 2026,
    },
    ...overrides,
  };
}

describe("shouldIngest", () => {
  test("allows allowed source, Peraturan Menteri, and allowed institution_id", () => {
    expect(shouldIngest(baseEvent(), baseConfig())).toBe(true);
  });

  test("allows allowed source, Peraturan Menteri, and allowed external_institution_id", () => {
    const event = baseEvent({
      institution_id: undefined,
      external_institution_id: "27",
    });
    expect(shouldIngest(event, baseConfig())).toBe(true);
  });

  test("filters institution mismatch", () => {
    const event = baseEvent({
      institution_id: 99,
      external_institution_id: "88",
    });
    expect(shouldIngest(event, baseConfig())).toBe(false);
  });

  test("rejects jenis Undang-Undang", () => {
    const event = baseEvent({
      document: { ...baseEvent().document, jenis: "Undang-Undang" },
    });
    expect(shouldIngest(event, baseConfig())).toBe(false);
  });

  test("rejects empty allow lists", () => {
    expect(shouldIngest(baseEvent(), baseConfig({ allowedSourceNames: [] }))).toBe(false);
    expect(
      shouldIngest(
        baseEvent(),
        baseConfig({ allowedInstitutionIds: [], allowedExternalInstitutionIds: [] }),
      ),
    ).toBe(false);
  });

  test("matches jenis case-insensitively", () => {
    const event = baseEvent({
      document: { ...baseEvent().document, jenis: "peraturan menteri" },
    });
    expect(shouldIngest(event, baseConfig())).toBe(true);
  });
});

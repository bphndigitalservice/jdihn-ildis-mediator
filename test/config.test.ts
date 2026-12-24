import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertProductionConfig, loadConfig } from "../src/config";

describe("loadConfig", () => {
  test("defaults allowedJenis, download limits, and port", () => {
    const config = loadConfig({});
    expect(config.port).toBe(8787);
    expect(config.allowedJenis).toEqual(["Peraturan Menteri"]);
    expect(config.downloadMaxBytes).toBe(50 * 1024 * 1024);
    expect(config.downloadTimeoutMs).toBe(15000);
    expect(config.mapperPath).toBe("./mapper.json");
  });

  test("reads MAPPER_PATH", () => {
    expect(loadConfig({ MAPPER_PATH: "/config/mapper.json" }).mapperPath).toBe("/config/mapper.json");
  });

  test("parses comma-separated allow lists, trimming and dropping empties", () => {
    const config = loadConfig({
      ALLOWED_SOURCE_NAMES: " peraturan.go.id, ,jdih.kemenkum.go.id ",
      ALLOWED_JENIS: " Peraturan Menteri , Permenkum ",
      ALLOWED_INSTITUTION_IDS: " 42, ,7 ",
      ALLOWED_EXTERNAL_INSTITUTION_IDS: " 27, ,abc ",
    });
    expect(config.allowedSourceNames).toEqual(["peraturan.go.id", "jdih.kemenkum.go.id"]);
    expect(config.allowedJenis).toEqual(["Peraturan Menteri", "Permenkum"]);
    expect(config.allowedInstitutionIds).toEqual([42, 7]);
    expect(config.allowedExternalInstitutionIds).toEqual(["27", "abc"]);
  });

  test("reads webhook, mapping, and ildis env names", () => {
    const config = loadConfig({
      PORT: "9000",
      WEBHOOK_SECRET: "hub-secret",
      MAPPING_DB_PATH: "/tmp/forwarder.sqlite",
      ILDIS_DB_HOST: "127.0.0.1",
      ILDIS_DB_PORT: "3307",
      ILDIS_DB_USER: "ildis",
      ILDIS_DB_PASSWORD: "pw",
      ILDIS_DB_NAME: "ildis",
      ILDIS_DOKUMEN_DIR: "/mnt/data/ildis/common/dokumen",
      ILDIS_PUBLIC_DOMAIN: "https://jdih.kemenkum.go.id",
    });
    expect(config.port).toBe(9000);
    expect(config.webhookSecret).toBe("hub-secret");
    expect(config.mappingDbPath).toBe("/tmp/forwarder.sqlite");
    expect(config.ildisDb).toEqual({
      host: "127.0.0.1",
      port: 3307,
      user: "ildis",
      password: "pw",
      database: "ildis",
    });
    expect(config.ildisDokumenDir).toBe("/mnt/data/ildis/common/dokumen");
    expect(config.ildisPublicDomain).toBe("https://jdih.kemenkum.go.id");
  });

  test("reads webhook and database secrets from files", () => {
    const dir = mkdtempSync(join(tmpdir(), "forwarder-secrets-"));
    const webhookFile = join(dir, "webhook_secret");
    const passwordFile = join(dir, "ildis_db_password");
    writeFileSync(webhookFile, " file-secret \n");
    writeFileSync(passwordFile, " file-password \n");

    const config = loadConfig({
      WEBHOOK_SECRET: "env-secret",
      WEBHOOK_SECRET_FILE: webhookFile,
      ILDIS_DB_PASSWORD: "env-password",
      ILDIS_DB_PASSWORD_FILE: passwordFile,
    });

    expect(config.webhookSecret).toBe("file-secret");
    expect(config.ildisDb.password).toBe("file-password");
  });

  test("assertProductionConfig rejects an empty webhook secret", () => {
    expect(() => assertProductionConfig(loadConfig({}))).toThrow("WEBHOOK_SECRET is required");
    expect(() => assertProductionConfig(loadConfig({ WEBHOOK_SECRET: "   " }))).toThrow(
      "WEBHOOK_SECRET is required",
    );
    expect(() => assertProductionConfig(loadConfig({ WEBHOOK_SECRET: "hub-secret" }))).not.toThrow();
  });
});

import { readFileSync } from "node:fs";

export type Config = {
  port: number;
  webhookSecret: string;
  allowedSourceNames: string[];
  allowedJenis: string[];
  allowedInstitutionIds: number[];
  allowedExternalInstitutionIds: string[];
  mappingDbPath: string;
  mapperPath: string;
  ildisDb: { host: string; port: number; user: string; password: string; database: string };
  ildisDokumenDir: string;
  ildisPublicDomain: string;
  downloadTimeoutMs: number;
  downloadMaxBytes: number;
};

const DEFAULT_PORT = 8787;
const DEFAULT_ILDIS_DB_PORT = 3306;
const DEFAULT_ALLOWED_JENIS = ["Peraturan Menteri"];
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 15000;
const DEFAULT_DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return {
    port: parsePositiveInt(env.PORT, DEFAULT_PORT),
    webhookSecret: readSecret(env, "WEBHOOK_SECRET"),
    allowedSourceNames: parseCsv(env.ALLOWED_SOURCE_NAMES),
    allowedJenis: env.ALLOWED_JENIS === undefined ? [...DEFAULT_ALLOWED_JENIS] : parseCsv(env.ALLOWED_JENIS),
    allowedInstitutionIds: parseCsv(env.ALLOWED_INSTITUTION_IDS)
      .map((entry) => Number(entry))
      .filter((id) => Number.isInteger(id)),
    allowedExternalInstitutionIds: parseCsv(env.ALLOWED_EXTERNAL_INSTITUTION_IDS),
    mappingDbPath: env.MAPPING_DB_PATH ?? "",
    mapperPath: env.MAPPER_PATH === undefined || env.MAPPER_PATH.trim() === "" ? "./mapper.json" : env.MAPPER_PATH,
    ildisDb: {
      host: env.ILDIS_DB_HOST ?? "",
      port: parsePositiveInt(env.ILDIS_DB_PORT, DEFAULT_ILDIS_DB_PORT),
      user: env.ILDIS_DB_USER ?? "",
      password: readSecret(env, "ILDIS_DB_PASSWORD"),
      database: env.ILDIS_DB_NAME ?? "",
    },
    ildisDokumenDir: env.ILDIS_DOKUMEN_DIR ?? "",
    ildisPublicDomain: env.ILDIS_PUBLIC_DOMAIN ?? "",
    downloadTimeoutMs: DEFAULT_DOWNLOAD_TIMEOUT_MS,
    downloadMaxBytes: DEFAULT_DOWNLOAD_MAX_BYTES,
  };
}

function parseCsv(value: string | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function assertProductionConfig(config: Config): void {
  if (config.webhookSecret.trim() === "") {
    throw new Error("WEBHOOK_SECRET is required");
  }
}

function readSecret(env: Record<string, string | undefined>, name: string): string {
  const filePath = env[`${name}_FILE`];
  if (filePath !== undefined && filePath.trim() !== "") {
    return readFileSync(filePath, "utf8").trim();
  }
  return env[name] ?? "";
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

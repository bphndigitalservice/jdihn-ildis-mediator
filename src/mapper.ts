import { readFileSync } from "node:fs";
import type { LiveJenis } from "./types";

export type { LiveJenis };

export type JenisMapper = {
  resolve(jenis: string | undefined): number | null;
};

export type JenisResolution = {
  resolve(
    jenis: string | undefined,
  ): Promise<{ outcome: "filtered" } | { outcome: "resolved"; type: LiveJenis }>;
};

export function createJenisResolution(options: {
  allowedJenis: string[];
  mapper: JenisMapper;
  findDocumentTypeById(id: number): Promise<LiveJenis | null>;
}): JenisResolution {
  const allowed = new Set(options.allowedJenis.map((entry) => entry.toLowerCase()));
  return {
    async resolve(jenis) {
      if (jenis === undefined || !allowed.has(jenis.toLowerCase())) {
        return { outcome: "filtered" };
      }
      const mappedId = options.mapper.resolve(jenis);
      if (mappedId === null) {
        throw new Error(`missing mapper entry for jenis ${jenis}`);
      }
      const type = await options.findDocumentTypeById(mappedId);
      if (type === null) {
        throw new Error(`missing document_type for id ${mappedId}`);
      }
      return { outcome: "resolved", type };
    },
  };
}

export function loadJenisMapper(path: string): JenisMapper {
  const parsed = parseMapperFile(path);
  const byJenis = new Map<string, number>();

  for (const [jenis, entry] of Object.entries(parsed)) {
    const key = jenis.trim().toLowerCase();
    if (key === "") {
      throw new Error(`mapper entry has an empty jenis key`);
    }
    if (byJenis.has(key)) {
      throw new Error(`mapper has colliding jenis keys for ${jenis}`);
    }
    byJenis.set(key, readIldisId(jenis, entry));
  }

  return {
    resolve(jenis: string | undefined): number | null {
      if (jenis === undefined) {
        return null;
      }
      return byJenis.get(jenis.trim().toLowerCase()) ?? null;
    },
  };
}

function parseMapperFile(path: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`mapper file cannot be read: ${path}`, { cause: error });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`mapper file is not JSON: ${path}`, { cause: error });
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`mapper file must be a JSON object: ${path}`);
  }

  return parsed as Record<string, unknown>;
}

function readIldisId(jenis: string, entry: unknown): number {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry) || !("ildis_id" in entry)) {
    throw new Error(`mapper entry for ${jenis} is missing ildis_id`);
  }
  const id = (entry as { ildis_id: unknown }).ildis_id;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
    throw new Error(`mapper entry for ${jenis} has an invalid ildis_id`);
  }
  return id;
}

import type { Config } from "./config";
import { downloadPdf, storedFilename, truncateKeepingPdfExtension, writeDokumenFile } from "./files";
import { shouldIngest } from "./filter";
import type { IldisClient } from "./ildis";
import { mapDocument } from "./map";
import type { JenisMapper } from "./mapper";
import type { Store } from "./store";
import type { ForwarderEvent } from "./types";

export type IngestFiles = {
  downloadPdf: typeof downloadPdf;
  storedFilename: typeof storedFilename;
  writeDokumenFile: typeof writeDokumenFile;
};

export type IngestDeps = {
  store: Store;
  ildis: IldisClient;
  files: IngestFiles;
  mapper: JenisMapper;
  config: Config;
};

export const defaultIngestFiles: IngestFiles = {
  downloadPdf,
  storedFilename,
  writeDokumenFile,
};

const ingestLockTails = new Map<string, Promise<void>>();

export async function ingestEvent(
  event: ForwarderEvent,
  deps: IngestDeps,
): Promise<"ingested" | "filtered" | "duplicate"> {
  return withIngestLocks(event, () => ingestEventExclusive(event, deps));
}

async function ingestEventExclusive(
  event: ForwarderEvent,
  deps: IngestDeps,
): Promise<"ingested" | "filtered" | "duplicate"> {
  if (deps.store.getProcessed(event.event_id) !== null) {
    return "duplicate";
  }

  if (!shouldIngest(event, deps.config)) {
    deps.store.markProcessed(event.event_id, "filtered", "filtered");
    return "filtered";
  }

  const jenis = event.document.jenis ?? "";
  const mappedId = deps.mapper.resolve(event.document.jenis);
  if (mappedId === null) {
    throw new Error(`missing mapper entry for jenis ${jenis}`);
  }
  const type = await deps.ildis.findDocumentTypeById(mappedId);
  if (type === null) {
    throw new Error(`missing document_type for id ${mappedId}`);
  }

  const mapped = mapDocument(event, type);
  const ildisId = await resolveIldisId(event, mapped, deps);

  await copyPdfIfUsable(event, mapped.judul, ildisId, deps);
  await copyAbstrakIfUsable(event, ildisId, deps);

  deps.store.putMapping(event.document_id, ildisId, event.source_name, event.origin_key);
  deps.store.markProcessed(event.event_id, "ingested", `wrote ildis ${ildisId}`);
  return "ingested";
}

async function resolveIldisId(
  event: ForwarderEvent,
  mapped: ReturnType<typeof mapDocument>,
  deps: IngestDeps,
): Promise<number> {
  const mappedId = deps.store.getMappedIldisId(event.document_id);
  if (mappedId !== null) {
    await deps.ildis.updateDocument(mappedId, mapped);
    return mappedId;
  }

  const matches = await deps.ildis.findByJenisNomorTahun(
    mapped.jenis_peraturan,
    mapped.nomor_peraturan,
    mapped.tahun_terbit,
  );
  const existingId = matches[0];
  if (existingId !== undefined) {
    if (matches.length > 1) {
      console.warn(
        `multiple ildis matches for ${mapped.jenis_peraturan} ${mapped.nomor_peraturan} ${mapped.tahun_terbit}; using lowest id ${existingId}`,
      );
    }
    await deps.ildis.updateDocument(existingId, mapped);
    return existingId;
  }

  return deps.ildis.insertDocument(mapped);
}

async function copyPdfIfUsable(
  event: ForwarderEvent,
  judul: string,
  ildisId: number,
  deps: IngestDeps,
): Promise<void> {
  const url = event.document.urlDownload;
  if (!usableUrl(url)) {
    return;
  }

  const bytes = await deps.files.downloadPdf(url, downloadOpts(deps.config));
  const filename = truncateStoredName(
    deps.files.storedFilename(ildisId, event.document.fileDownload, "download.pdf"),
  );
  await deps.files.writeDokumenFile(deps.config.ildisDokumenDir, filename, bytes);
  const publicUrl = `${deps.config.ildisPublicDomain}/common/dokumen/${filename}`;
  await deps.ildis.upsertLampiran(ildisId, filename, publicUrl, judul === "" ? filename : judul);
}

async function copyAbstrakIfUsable(event: ForwarderEvent, ildisId: number, deps: IngestDeps): Promise<void> {
  const url = event.document.urlAbstrak;
  if (!usableUrl(url)) {
    return;
  }

  const bytes = await deps.files.downloadPdf(url, downloadOpts(deps.config));
  const filename = truncateStoredName(
    deps.files.storedFilename(ildisId, filenameFromUrl(url), "abstrak.pdf"),
  );
  await deps.files.writeDokumenFile(deps.config.ildisDokumenDir, filename, bytes);
  await deps.ildis.setAbstrakFilename(ildisId, filename);
}

function truncateStoredName(filename: string): string {
  return truncateKeepingPdfExtension(filename, 255);
}

function downloadOpts(config: Config): { timeoutMs: number; maxBytes: number } {
  return { timeoutMs: config.downloadTimeoutMs, maxBytes: config.downloadMaxBytes };
}

function usableUrl(value: string | undefined): value is string {
  if (value === undefined) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== "-";
}

function filenameFromUrl(url: string): string | undefined {
  try {
    const pathname = new URL(url).pathname;
    const segment = pathname.split("/").filter((part) => part.length > 0).at(-1);
    return segment === undefined || segment.length === 0 ? undefined : segment;
  } catch {
    return undefined;
  }
}

async function withIngestLocks<T>(event: ForwarderEvent, fn: () => Promise<T>): Promise<T> {
  const keys = ingestLockKeys(event);
  return withLock(keys[0] ?? `event:${event.event_id}`, async () => {
    const second = keys[1];
    if (second === undefined) {
      return fn();
    }
    return withLock(second, fn);
  });
}

function ingestLockKeys(event: ForwarderEvent): string[] {
  const keys = [`event:${String(event.event_id)}`];
  if (typeof event.document_id === "number") {
    keys.push(`document:${event.document_id}`);
  }
  return keys.sort();
}

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = ingestLockTails.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const current = previous.then(() => gate);
  ingestLockTails.set(key, current);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (ingestLockTails.get(key) === current) {
      ingestLockTails.delete(key);
    }
  }
}

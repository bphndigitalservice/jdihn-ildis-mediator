import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import type { Config } from "../src/config";
import { downloadPdf, storedFilename, writeDokumenFile } from "../src/files";
import { signBody } from "../src/hmac";
import type { IldisClient } from "../src/ildis";
import { ingestEvent, type IngestDeps, type IngestFiles } from "../src/ingest";
import type { IldisDocumentWrite } from "../src/map";
import type { JenisMapper } from "../src/mapper";
import { openStore, type Store } from "../src/store";
import type { ForwarderEvent } from "../src/types";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%fixture\n");
const HTML_BYTES = new TextEncoder().encode("<html>not a pdf</html>");

type StoredDocument = {
  id: number;
  row: IldisDocumentWrite;
  abstrak?: string;
};

type Lampiran = {
  ildisId: number;
  filename: string;
  publicUrl: string;
  judul: string;
};

type MemoryIldis = IldisClient & {
  documents: StoredDocument[];
  lampiran: Lampiran[];
  calls: {
    findDocumentType: number;
    findDocumentTypeById: number;
    findByJenisNomorTahun: number;
    insertDocument: number;
    updateDocument: number;
    upsertLampiran: number;
    setAbstrakFilename: number;
  };
  seed(row: IldisDocumentWrite, id?: number): number;
};

function baseConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 8787,
    webhookSecret: "secret",
    allowedSourceNames: ["peraturan.go.id"],
    allowedJenis: ["Peraturan Menteri"],
    allowedInstitutionIds: [42],
    allowedExternalInstitutionIds: ["27"],
    mappingDbPath: ":memory:",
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

function publishedRow(overrides: Partial<IldisDocumentWrite> = {}): IldisDocumentWrite {
  return {
    judul: "Peraturan Menteri Contoh",
    jenis_peraturan: "Peraturan Menteri",
    singkatan_jenis: "Permen",
    dokumen_type_id: 7,
    nomor_peraturan: "12",
    tahun_terbit: "2026",
    tanggal_penetapan: "",
    tanggal_pengundangan: "",
    status: "",
    teu: "",
    sumber: "",
    tempat_terbit: "",
    penerbit: "",
    bahasa: "",
    bidang_hukum: "",
    nomor_panggil: "",
    tipe_dokumen: 1,
    is_publish: 1,
    slug: "permen-12-2026",
    ...overrides,
  };
}

function memoryIldis(options: { types?: { id: number; name: string; singkatan: string }[] } = {}): MemoryIldis {
  const types = options.types ?? [{ id: 7, name: "Peraturan Menteri", singkatan: "Permen" }];
  const documents: StoredDocument[] = [];
  const lampiran: Lampiran[] = [];
  const calls = {
    findDocumentType: 0,
    findDocumentTypeById: 0,
    findByJenisNomorTahun: 0,
    insertDocument: 0,
    updateDocument: 0,
    upsertLampiran: 0,
    setAbstrakFilename: 0,
  };
  let nextId = 1;

  const client: MemoryIldis = {
    documents,
    lampiran,
    calls,
    seed(row, id) {
      const assigned = id ?? nextId;
      documents.push({ id: assigned, row: { ...row } });
      if (assigned >= nextId) {
        nextId = assigned + 1;
      }
      return assigned;
    },
    async findDocumentType(jenis: string) {
      calls.findDocumentType += 1;
      const needle = jenis.toLowerCase();
      return types.find((type) => type.name.toLowerCase() === needle || type.singkatan.toLowerCase() === needle) ?? null;
    },
    async findDocumentTypeById(id: number) {
      calls.findDocumentTypeById += 1;
      return types.find((type) => type.id === id) ?? null;
    },
    async findByJenisNomorTahun(jenis: string, nomor: string, tahun: string) {
      calls.findByJenisNomorTahun += 1;
      return documents
        .filter(
          (doc) =>
            doc.row.tipe_dokumen === 1 &&
            doc.row.jenis_peraturan === jenis &&
            doc.row.nomor_peraturan.trim() === nomor.trim() &&
            doc.row.tahun_terbit.trim() === tahun.trim(),
        )
        .map((doc) => doc.id)
        .sort((a, b) => a - b);
    },
    async insertDocument(row: IldisDocumentWrite) {
      calls.insertDocument += 1;
      const id = nextId;
      nextId += 1;
      documents.push({ id, row: { ...row } });
      return id;
    },
    async updateDocument(id: number, row: IldisDocumentWrite) {
      calls.updateDocument += 1;
      const current = documents.find((doc) => doc.id === id);
      if (current === undefined) {
        throw new Error(`missing ildis document ${id}`);
      }
      current.row = { ...row };
    },
    async upsertLampiran(ildisId: number, filename: string, publicUrl: string, judul: string) {
      calls.upsertLampiran += 1;
      const existing = lampiran.find((entry) => entry.ildisId === ildisId);
      if (existing === undefined) {
        lampiran.push({ ildisId, filename, publicUrl, judul });
        return;
      }
      existing.filename = filename;
      existing.publicUrl = publicUrl;
      existing.judul = judul;
    },
    async setAbstrakFilename(ildisId: number, filename: string) {
      calls.setAbstrakFilename += 1;
      const current = documents.find((doc) => doc.id === ildisId);
      if (current === undefined) {
        throw new Error(`missing ildis document ${ildisId}`);
      }
      current.abstrak = filename;
    },
  };

  return client;
}

function memoryFiles(options: {
  download?: IngestFiles["downloadPdf"];
  writes?: { dir: string; filename: string; bytes: Uint8Array }[];
} = {}): IngestFiles & { writes: { dir: string; filename: string; bytes: Uint8Array }[]; downloads: { url: string; timeoutMs: number; maxBytes: number }[] } {
  const writes = options.writes ?? [];
  const downloads: { url: string; timeoutMs: number; maxBytes: number }[] = [];
  return {
    writes,
    downloads,
    storedFilename,
    async downloadPdf(url, opts) {
      downloads.push({ url, timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes });
      if (options.download) {
        return options.download(url, opts);
      }
      return PDF_BYTES;
    },
    async writeDokumenFile(dir, filename, bytes) {
      writes.push({ dir, filename, bytes });
    },
  };
}

function ildisCallCount(ildis: MemoryIldis): number {
  return Object.values(ildis.calls).reduce((sum, count) => sum + count, 0);
}

function memoryMapper(entries: Record<string, number> = { "Peraturan Menteri": 7, "Peraturan & Menteri": 7 }): JenisMapper {
  const byJenis = new Map(Object.entries(entries).map(([jenis, id]) => [jenis.toLowerCase(), id]));
  return {
    resolve(jenis: string | undefined): number | null {
      if (jenis === undefined) {
        return null;
      }
      return byJenis.get(jenis.toLowerCase()) ?? null;
    },
  };
}

describe("ingestEvent", () => {
  let store: Store | undefined;
  let dir: string | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  function tempStore(): Store {
    dir = mkdtempSync(join(tmpdir(), "jdihn-ildis-ingest-"));
    store = openStore(join(dir, "mapping.sqlite"));
    return store;
  }

  function deps(overrides: Partial<IngestDeps> & { ildis?: MemoryIldis; files?: IngestFiles } = {}): IngestDeps & {
    store: Store;
    ildis: MemoryIldis;
    files: IngestFiles;
  } {
    const resolvedStore = overrides.store ?? tempStore();
    const resolvedIldis = overrides.ildis ?? memoryIldis();
    const resolvedFiles = overrides.files ?? memoryFiles();
    return {
      store: resolvedStore,
      ildis: resolvedIldis,
      files: resolvedFiles,
      mapper: overrides.mapper ?? memoryMapper(),
      config: overrides.config ?? baseConfig({ ildisDokumenDir: dir ?? "/tmp/dokumen" }),
    };
  }

  test("allowed event inserts published row and mapping", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });

    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.calls.insertDocument).toBe(1);
    expect(ildis.documents).toHaveLength(1);
    expect(ildis.documents[0]?.row.is_publish).toBe(1);
    expect(ildis.documents[0]?.row.tipe_dokumen).toBe(1);
    expect(ildis.documents[0]?.row.judul).toBe("Peraturan Menteri Contoh");
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(ildis.documents[0]?.id ?? null);
    expect(ingestDeps.store.getProcessed("evt-1")).toEqual({ outcome: "ingested" });
  });

  test("second event same document_id updates same ILDIS id", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });

    await ingestEvent(baseEvent(), ingestDeps);
    const firstId = ingestDeps.store.getMappedIldisId(98765);
    const outcome = await ingestEvent(
      baseEvent({
        event_id: "evt-2",
        action: "update",
        document: {
          judul: "Judul Baru",
          jenis: "Peraturan Menteri",
          noPeraturan: "12",
          tahun_pengundangan: 2026,
        },
      }),
      ingestDeps,
    );

    expect(outcome).toBe("ingested");
    expect(firstId).not.toBeNull();
    expect(ildis.calls.insertDocument).toBe(1);
    expect(ildis.calls.updateDocument).toBe(1);
    expect(ildis.documents).toHaveLength(1);
    expect(ildis.documents[0]?.id ?? null).toBe(firstId);
    expect(ildis.documents[0]?.row.judul).toBe("Judul Baru");
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(firstId);
  });

  test("existing ILDIS match without mapping updates that row", async () => {
    const ildis = memoryIldis();
    const existingId = ildis.seed(publishedRow({ judul: "Lama" }), 15);
    const ingestDeps = deps({ ildis });

    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ildis.calls.updateDocument).toBe(1);
    expect(ildis.documents).toHaveLength(1);
    expect(ildis.documents[0]?.id).toBe(existingId);
    expect(ildis.documents[0]?.row.judul).toBe("Peraturan Menteri Contoh");
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(existingId);
  });

  test("retry after partial write updates existing row", async () => {
    const ildis = memoryIldis();
    const existingId = ildis.seed(publishedRow({ judul: "Partial" }), 21);
    const ingestDeps = deps({ ildis });

    expect(ingestDeps.store.getMappedIldisId(98765)).toBeNull();
    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ildis.calls.updateDocument).toBe(1);
    expect(ildis.documents).toHaveLength(1);
    expect(ildis.documents[0]?.id).toBe(existingId);
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(existingId);
    expect(ingestDeps.store.getProcessed("evt-1")).toEqual({ outcome: "ingested" });
  });

  test("duplicate event_id does not call insert again", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });

    await ingestEvent(baseEvent(), ingestDeps);
    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("duplicate");
    expect(ildis.calls.insertDocument).toBe(1);
    expect(ildis.calls.updateDocument).toBe(0);
    expect(ildis.documents).toHaveLength(1);
  });

  test("filtered institution does not call ILDIS", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });
    const event = baseEvent({
      institution_id: 99,
      external_institution_id: "88",
    });

    const outcome = await ingestEvent(event, ingestDeps);

    expect(outcome).toBe("filtered");
    expect(ildisCallCount(ildis)).toBe(0);
    expect(ildis.documents).toHaveLength(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toEqual({ outcome: "filtered" });
    expect(ingestDeps.store.getMappedIldisId(98765)).toBeNull();
  });

  test("non-PDF URL throws and does not mark processed", async () => {
    const ildis = memoryIldis();
    const files = memoryFiles({
      download: async () => {
        throw new Error("download is not a PDF");
      },
    });
    const ingestDeps = deps({ ildis, files });
    const event = baseEvent({
      document: {
        ...baseEvent().document,
        urlDownload: "https://partner.example/not-a-pdf",
        fileDownload: "file.pdf",
      },
    });

    await expect(ingestEvent(event, ingestDeps)).rejects.toThrow();
    expect(ingestDeps.store.getProcessed("evt-1")).toBeNull();
    expect(ingestDeps.store.getMappedIldisId(98765)).toBeNull();
  });

  test("maps Peraturan Menteri through mapper id 25", async () => {
    const ildis = memoryIldis({
      types: [{ id: 25, name: "PERATURAN MENTERI", singkatan: "PERMEN" }],
    });
    const ingestDeps = deps({
      ildis,
      mapper: memoryMapper({ "Peraturan Menteri": 25 }),
    });

    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.documents[0]?.row.dokumen_type_id).toBe(25);
    expect(ildis.documents[0]?.row.jenis_peraturan).toBe("PERATURAN MENTERI");
    expect(ildis.documents[0]?.row.singkatan_jenis).toBe("PERMEN");
    expect(ildis.documents[0]?.row.slug).toBe("permen-12-2026");
  });

  test("maps Peraturan Menteri through a non-seed mapper id", async () => {
    const ildis = memoryIldis({
      types: [
        { id: 25, name: "PERATURAN MENTERI", singkatan: "PERMEN" },
        { id: 99, name: "PERATURAN MENTERI PRODUKSI", singkatan: "PERMEN-PROD" },
      ],
    });
    const ingestDeps = deps({
      ildis,
      mapper: memoryMapper({ "Peraturan Menteri": 99 }),
    });

    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.calls.findDocumentType).toBe(0);
    expect(ildis.documents[0]?.row.dokumen_type_id).toBe(99);
    expect(ildis.documents[0]?.row.jenis_peraturan).toBe("PERATURAN MENTERI PRODUKSI");
    expect(ildis.documents[0]?.row.singkatan_jenis).toBe("PERMEN-PROD");
  });

  test("unmapped jenis throws and does not mark processed", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({
      ildis,
      mapper: memoryMapper({}),
      config: baseConfig({ allowedJenis: ["Peraturan Menteri"] }),
    });

    await expect(ingestEvent(baseEvent(), ingestDeps)).rejects.toThrow("missing mapper entry for jenis Peraturan Menteri");
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toBeNull();
  });

  test("missing ILDIS id throws and does not mark processed", async () => {
    const ildis = memoryIldis({ types: [] });
    const ingestDeps = deps({
      ildis,
      mapper: memoryMapper({ "Peraturan Menteri": 25 }),
    });

    await expect(ingestEvent(baseEvent(), ingestDeps)).rejects.toThrow("missing document_type for id 25");
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toBeNull();
  });

  test("missing document_type throws and does not mark processed", async () => {
    const ildis = memoryIldis({ types: [] });
    const ingestDeps = deps({ ildis });

    await expect(ingestEvent(baseEvent(), ingestDeps)).rejects.toThrow();
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toBeNull();
  });

  test("match uses mapped htmlentities fields and lowest id", async () => {
    const ildis = memoryIldis({
      types: [{ id: 7, name: "Peraturan & Menteri", singkatan: "Permen" }],
    });
    ildis.seed(
      publishedRow({
        jenis_peraturan: "Peraturan &amp; Menteri",
        nomor_peraturan: "12 &amp; 13",
        tahun_terbit: "2026",
        judul: "Tinggi",
      }),
      9,
    );
    ildis.seed(
      publishedRow({
        jenis_peraturan: "Peraturan &amp; Menteri",
        nomor_peraturan: "12 &amp; 13",
        tahun_terbit: "2026",
        judul: "Rendah",
      }),
      3,
    );
    const ingestDeps = deps({
      ildis,
      config: baseConfig({ allowedJenis: ["Peraturan & Menteri"] }),
    });
    const event = baseEvent({
      document: {
        judul: "Baru",
        jenis: "Peraturan & Menteri",
        noPeraturan: "12 & 13",
        tahun_pengundangan: 2026,
      },
    });

    const outcome = await ingestEvent(event, ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ildis.documents.find((doc) => doc.id === 3)?.row.judul).toBe("Baru");
    expect(ildis.documents.find((doc) => doc.id === 9)?.row.judul).toBe("Tinggi");
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(3);
  });

  test("usable PDF and abstrak URLs download with config limits and write files", async () => {
    const ildis = memoryIldis();
    const files = memoryFiles();
    const ingestDeps = deps({
      ildis,
      files,
      config: baseConfig({
        ildisDokumenDir: "/var/ildis/common/dokumen",
        ildisPublicDomain: "https://jdih.kemenkum.go.id",
        downloadTimeoutMs: 4321,
        downloadMaxBytes: 12345,
      }),
    });
    const event = baseEvent({
      document: {
        ...baseEvent().document,
        urlDownload: "https://partner.example/file.pdf",
        fileDownload: "file.pdf",
        urlAbstrak: "https://partner.example/abstrak.pdf",
      },
    });

    const outcome = await ingestEvent(event, ingestDeps);
    const ildisId = ildis.documents[0]?.id;
    expect(ildisId).toBeDefined();
    if (ildisId === undefined) {
      throw new Error("expected inserted ildis id");
    }

    expect(outcome).toBe("ingested");
    expect(files.downloads).toEqual([
      { url: "https://partner.example/file.pdf", timeoutMs: 4321, maxBytes: 12345 },
      { url: "https://partner.example/abstrak.pdf", timeoutMs: 4321, maxBytes: 12345 },
    ]);
    expect(files.writes.map((write) => write.dir)).toEqual([
      "/var/ildis/common/dokumen",
      "/var/ildis/common/dokumen",
    ]);
    expect(files.writes[0]?.filename).toBe(`${ildisId}-file.pdf`);
    expect(ildis.lampiran[0]).toEqual({
      ildisId,
      filename: `${ildisId}-file.pdf`,
      publicUrl: `https://jdih.kemenkum.go.id/common/dokumen/${ildisId}-file.pdf`,
      judul: "Peraturan Menteri Contoh",
    });
    expect(ildis.documents[0]?.abstrak).toBe(`${ildisId}-abstrak.pdf`);
  });

  test("absent or dash URLs still publish metadata", async () => {
    const ildis = memoryIldis();
    const files = memoryFiles();
    const ingestDeps = deps({ ildis, files });
    const event = baseEvent({
      document: {
        ...baseEvent().document,
        urlDownload: "-",
        urlAbstrak: "",
      },
    });

    const outcome = await ingestEvent(event, ingestDeps);

    expect(outcome).toBe("ingested");
    expect(files.downloads).toHaveLength(0);
    expect(ildis.calls.upsertLampiran).toBe(0);
    expect(ildis.calls.setAbstrakFilename).toBe(0);
    expect(ildis.documents[0]?.row.is_publish).toBe(1);
  });

  test("overlapping ingest of the same new document inserts once", async () => {
    const ildis = memoryIldis();
    const insertDocument = ildis.insertDocument.bind(ildis);
    ildis.insertDocument = async (row) => {
      await Bun.sleep(40);
      return insertDocument(row);
    };
    const ingestDeps = deps({ ildis });
    const event = baseEvent();

    const outcomes = await Promise.all([ingestEvent(event, ingestDeps), ingestEvent(event, ingestDeps)]);

    expect(ildis.calls.insertDocument).toBe(1);
    expect(ildis.documents).toHaveLength(1);
    expect(outcomes.sort()).toEqual(["duplicate", "ingested"]);
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(ildis.documents[0]?.id ?? null);
    expect(ingestDeps.store.getProcessed("evt-1")).toEqual({ outcome: "ingested" });
  });

  test("overlapping events for the same document_id insert once", async () => {
    const ildis = memoryIldis();
    const insertDocument = ildis.insertDocument.bind(ildis);
    ildis.insertDocument = async (row) => {
      await Bun.sleep(40);
      return insertDocument(row);
    };
    const ingestDeps = deps({ ildis });

    const outcomes = await Promise.all([
      ingestEvent(baseEvent({ event_id: "evt-a" }), ingestDeps),
      ingestEvent(baseEvent({ event_id: "evt-b", action: "update" }), ingestDeps),
    ]);

    expect(ildis.calls.insertDocument).toBe(1);
    expect(ildis.documents).toHaveLength(1);
    expect(outcomes).toEqual(["ingested", "ingested"]);
    expect(ingestDeps.store.getMappedIldisId(98765)).toBe(ildis.documents[0]?.id ?? null);
  });
});

describe("webhook ingest route", () => {
  let store: Store | undefined;
  let dir: string | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    server?.stop(true);
    server = undefined;
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  function webhookApp(ildis: MemoryIldis, files: IngestFiles = memoryFiles()) {
    dir = mkdtempSync(join(tmpdir(), "jdihn-ildis-webhook-"));
    store = openStore(join(dir, "mapping.sqlite"));
    const config = baseConfig({ ildisDokumenDir: dir });
    return {
      store,
      ildis,
      app: createApp({
        ...config,
        store,
        ildis,
        files,
        mapper: memoryMapper(),
      }),
    };
  }

  async function postSigned(app: ReturnType<typeof createApp>, event: ForwarderEvent) {
    const body = JSON.stringify(event);
    return app.request("/webhooks/jdihn", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-JDIHN-Signature": signBody("secret", body),
      },
      body,
    });
  }

  test("rejects unsigned webhook", async () => {
    const ildis = memoryIldis();
    const { app, store: webhookStore } = webhookApp(ildis);

    const res = await app.request("/webhooks/jdihn", {
      method: "POST",
      body: JSON.stringify(baseEvent()),
    });

    expect(res.status).toBe(401);
    expect(ildisCallCount(ildis)).toBe(0);
    expect(webhookStore.getProcessed("evt-1")).toBeNull();
    expect(webhookStore.getMappedIldisId(98765)).toBeNull();
  });

  test("signed ingested event returns 200", async () => {
    const ildis = memoryIldis();
    const { app } = webhookApp(ildis);

    const res = await postSigned(app, baseEvent());

    expect(res.status).toBe(200);
    expect(ildis.documents).toHaveLength(1);
  });

  test("signed filtered event returns 200", async () => {
    const ildis = memoryIldis();
    const { app } = webhookApp(ildis);

    const res = await postSigned(
      app,
      baseEvent({ institution_id: 99, external_institution_id: "88" }),
    );

    expect(res.status).toBe(200);
    expect(ildisCallCount(ildis)).toBe(0);
  });

  test("signed duplicate event returns 200", async () => {
    const ildis = memoryIldis();
    const { app } = webhookApp(ildis);

    expect((await postSigned(app, baseEvent())).status).toBe(200);
    const res = await postSigned(app, baseEvent());

    expect(res.status).toBe(200);
    expect(ildis.calls.insertDocument).toBe(1);
  });

  test("rejects non-pdf download", async () => {
    server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(HTML_BYTES, { headers: { "content-type": "text/html" } });
      },
    });
    const ildis = memoryIldis();
    const { app, store: webhookStore } = webhookApp(ildis, {
      downloadPdf: (url, opts) => downloadPdf(url, { ...opts, allowPrivateHosts: true }),
      storedFilename,
      writeDokumenFile,
    });
    const event = baseEvent({
      document: {
        ...baseEvent().document,
        urlDownload: `http://127.0.0.1:${server.port}/html`,
        fileDownload: "file.pdf",
      },
    });

    const res = await postSigned(app, event);

    expect(res.status).toBe(500);
    expect(webhookStore.getProcessed("evt-1")).toBeNull();
  });

  test("missing document_type returns 500 and leaves event unprocessed", async () => {
    const ildis = memoryIldis({ types: [] });
    const { app, store: webhookStore } = webhookApp(ildis);

    const res = await postSigned(app, baseEvent());

    expect(res.status).toBe(500);
    expect(webhookStore.getProcessed("evt-1")).toBeNull();
    expect(ildis.documents).toHaveLength(0);
  });

  test("webhook 500 logs the ingest error and event_id", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const ildis = memoryIldis({ types: [] });
      const { app } = webhookApp(ildis);

      const res = await postSigned(app, baseEvent());

      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalled();
      const payload = errorSpy.mock.calls[0]?.[1] as { event_id?: string; error?: string } | undefined;
      expect(payload?.event_id).toBe("evt-1");
      expect(payload?.error?.toLowerCase()).toContain("document_type");
    } finally {
      errorSpy.mockRestore();
    }
  });

  test("webhook JSON parse failure logs the error", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const ildis = memoryIldis();
      const { app } = webhookApp(ildis);
      const body = "{";

      const res = await app.request("/webhooks/jdihn", {
        method: "POST",
        headers: { "X-JDIHN-Signature": signBody("secret", body) },
        body,
      });

      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

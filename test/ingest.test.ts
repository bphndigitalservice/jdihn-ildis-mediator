import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DokumenCopy } from "../src/files";
import type { AllowFilter } from "../src/filter";
import type { IldisDocumentWriter } from "../src/ildis";
import { ingestEvent, type IngestDeps } from "../src/ingest";
import type { IldisDocumentWrite } from "../src/map";
import type { JenisResolution, LiveJenis } from "../src/mapper";
import { openStore, type Store } from "../src/store";
import type { ForwarderEvent } from "../src/types";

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

type MemoryIldis = IldisDocumentWriter & {
  documents: StoredDocument[];
  lampiran: Lampiran[];
  calls: {
    findByJenisNomorTahun: number;
    insertDocument: number;
    updateDocument: number;
    upsertLampiran: number;
    setAbstrakFilename: number;
  };
  seed(row: IldisDocumentWrite, id?: number): number;
};

function baseAllow(overrides: Partial<AllowFilter> = {}): AllowFilter {
  return {
    allowedSourceNames: ["peraturan.go.id"],
    allowedInstitutionIds: [42],
    allowedExternalInstitutionIds: ["27"],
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

function memoryIldis(): MemoryIldis {
  const documents: StoredDocument[] = [];
  const lampiran: Lampiran[] = [];
  const calls = {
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

function memoryCopy(options: {
  publicDomain?: string;
  store?: DokumenCopy["store"];
} = {}): DokumenCopy & {
  calls: { ildisId: number; url: string; original: string | undefined; fallback: string }[];
} {
  const calls: { ildisId: number; url: string; original: string | undefined; fallback: string }[] = [];
  const publicDomain = options.publicDomain ?? "https://jdih.kemenkum.go.id";
  return {
    calls,
    async store(ildisId, url, original, fallback) {
      calls.push({ ildisId, url, original, fallback });
      if (options.store) {
        return options.store(ildisId, url, original, fallback);
      }
      const raw = original === undefined || original.trim() === "" ? fallback : original;
      const base = raw.split(/[/\\]+/).filter((part) => part.length > 0 && part !== "." && part !== "..").at(-1) ?? fallback;
      const withPdf = base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
      const filename = `${ildisId}-${withPdf}`;
      return {
        filename,
        publicUrl: `${publicDomain}/common/dokumen/${filename}`,
      };
    },
  };
}

function ildisCallCount(ildis: MemoryIldis): number {
  return Object.values(ildis.calls).reduce((sum, count) => sum + count, 0);
}

function memoryJenis(options: {
  outcome?: "filtered";
  type?: LiveJenis;
  error?: string;
} = {}): JenisResolution {
  return {
    async resolve() {
      if (options.error !== undefined) {
        throw new Error(options.error);
      }
      if (options.outcome === "filtered") {
        return { outcome: "filtered" };
      }
      return {
        outcome: "resolved",
        type: options.type ?? { id: 7, name: "Peraturan Menteri", singkatan: "Permen" },
      };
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

  function deps(overrides: Partial<IngestDeps> & { ildis?: MemoryIldis; copy?: DokumenCopy } = {}): IngestDeps & {
    store: Store;
    ildis: MemoryIldis;
    copy: DokumenCopy;
  } {
    const resolvedStore = overrides.store ?? tempStore();
    const resolvedIldis = overrides.ildis ?? memoryIldis();
    const resolvedCopy = overrides.copy ?? memoryCopy();
    return {
      store: resolvedStore,
      ildis: resolvedIldis,
      copy: resolvedCopy,
      jenis: overrides.jenis ?? memoryJenis(),
      allow: overrides.allow ?? baseAllow(),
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

  test("filtered source does not call ILDIS", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });
    const outcome = await ingestEvent(baseEvent({ source_name: "other.example" }), ingestDeps);

    expect(outcome).toBe("filtered");
    expect(ildisCallCount(ildis)).toBe(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toEqual({ outcome: "filtered" });
  });

  test("filtered jenis does not call ILDIS", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis, jenis: memoryJenis({ outcome: "filtered" }) });
    const event = baseEvent({
      document: { ...baseEvent().document, jenis: "Undang-Undang" },
    });

    const outcome = await ingestEvent(event, ingestDeps);

    expect(outcome).toBe("filtered");
    expect(ildisCallCount(ildis)).toBe(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toEqual({ outcome: "filtered" });
  });

  test("empty allow lists filter the event", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({
      ildis,
      allow: baseAllow({ allowedSourceNames: [] }),
    });

    expect(await ingestEvent(baseEvent(), ingestDeps)).toBe("filtered");
    expect(ildisCallCount(ildis)).toBe(0);

    const ildisInstitutions = memoryIldis();
    const institutionDeps = deps({
      ildis: ildisInstitutions,
      allow: baseAllow({ allowedInstitutionIds: [], allowedExternalInstitutionIds: [] }),
    });
    expect(await ingestEvent(baseEvent({ event_id: "evt-2" }), institutionDeps)).toBe("filtered");
    expect(ildisCallCount(ildisInstitutions)).toBe(0);
  });

  test("allowed external institution is ingested", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });
    const event = baseEvent({
      institution_id: undefined,
      external_institution_id: "27",
    });

    expect(await ingestEvent(event, ingestDeps)).toBe("ingested");
    expect(ildis.calls.insertDocument).toBe(1);
  });

  test("resolved jenis is ingested", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({ ildis });

    expect(await ingestEvent(baseEvent(), ingestDeps)).toBe("ingested");
    expect(ildis.calls.insertDocument).toBe(1);
  });

  test("non-PDF URL throws and does not mark processed", async () => {
    const ildis = memoryIldis();
    const copy = memoryCopy({
      store: async () => {
        throw new Error("download is not a PDF");
      },
    });
    const ingestDeps = deps({ ildis, copy });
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
    const ildis = memoryIldis();
    const ingestDeps = deps({
      ildis,
      jenis: memoryJenis({ type: { id: 25, name: "PERATURAN MENTERI", singkatan: "PERMEN" } }),
    });

    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.documents[0]?.row.dokumen_type_id).toBe(25);
    expect(ildis.documents[0]?.row.jenis_peraturan).toBe("PERATURAN MENTERI");
    expect(ildis.documents[0]?.row.singkatan_jenis).toBe("PERMEN");
    expect(ildis.documents[0]?.row.slug).toBe("permen-12-2026");
  });

  test("maps Peraturan Menteri through a non-seed mapper id", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({
      ildis,
      jenis: memoryJenis({
        type: { id: 99, name: "PERATURAN MENTERI PRODUKSI", singkatan: "PERMEN-PROD" },
      }),
    });

    const outcome = await ingestEvent(baseEvent(), ingestDeps);

    expect(outcome).toBe("ingested");
    expect(ildis.documents[0]?.row.dokumen_type_id).toBe(99);
    expect(ildis.documents[0]?.row.jenis_peraturan).toBe("PERATURAN MENTERI PRODUKSI");
    expect(ildis.documents[0]?.row.singkatan_jenis).toBe("PERMEN-PROD");
  });

  test("failed jenis resolution throws and does not mark processed", async () => {
    const ildis = memoryIldis();
    const ingestDeps = deps({
      ildis,
      jenis: memoryJenis({ error: "missing document_type for id 25" }),
    });

    await expect(ingestEvent(baseEvent(), ingestDeps)).rejects.toThrow("missing document_type for id 25");
    expect(ildis.calls.insertDocument).toBe(0);
    expect(ingestDeps.store.getProcessed("evt-1")).toBeNull();
  });

  test("match uses mapped htmlentities fields and lowest id", async () => {
    const ildis = memoryIldis();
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
      jenis: memoryJenis({ type: { id: 7, name: "Peraturan & Menteri", singkatan: "Permen" } }),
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

  test("usable PDF and abstrak URLs copy dokumen and record lampiran and abstrak", async () => {
    const ildis = memoryIldis();
    const copy = memoryCopy({ publicDomain: "https://jdih.kemenkum.go.id" });
    const ingestDeps = deps({ ildis, copy });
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
    expect(copy.calls).toEqual([
      {
        ildisId,
        url: "https://partner.example/file.pdf",
        original: "file.pdf",
        fallback: "download.pdf",
      },
      {
        ildisId,
        url: "https://partner.example/abstrak.pdf",
        original: "abstrak.pdf",
        fallback: "abstrak.pdf",
      },
    ]);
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
    const copy = memoryCopy();
    const ingestDeps = deps({ ildis, copy });
    const event = baseEvent({
      document: {
        ...baseEvent().document,
        urlDownload: "-",
        urlAbstrak: "",
      },
    });

    const outcome = await ingestEvent(event, ingestDeps);

    expect(outcome).toBe("ingested");
    expect(copy.calls).toHaveLength(0);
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

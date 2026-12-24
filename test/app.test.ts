import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createDokumenCopy, type DokumenCopy } from "../src/files";
import type { AllowFilter } from "../src/filter";
import { signBody } from "../src/hmac";
import type { IldisDocumentWriter } from "../src/ildis";
import { ingestEvent } from "../src/ingest";
import type { IldisDocumentWrite } from "../src/map";
import type { JenisResolution } from "../src/mapper";
import { openStore, type Store } from "../src/store";
import type { ForwarderEvent } from "../src/types";

const HTML_BYTES = new TextEncoder().encode("<html>not a pdf</html>");

const defaultAllow: AllowFilter = {
  allowedSourceNames: ["peraturan.go.id"],
  allowedInstitutionIds: [42],
  allowedExternalInstitutionIds: ["27"],
};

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

function memoryWriter(): IldisDocumentWriter & {
  documents: { id: number; row: IldisDocumentWrite }[];
  insertCalls: number;
} {
  const documents: { id: number; row: IldisDocumentWrite }[] = [];
  let nextId = 1;
  const writer = {
    documents,
    insertCalls: 0,
    async findByJenisNomorTahun() {
      return [];
    },
    async insertDocument(row: IldisDocumentWrite) {
      writer.insertCalls += 1;
      const id = nextId;
      nextId += 1;
      documents.push({ id, row });
      return id;
    },
    async updateDocument() {},
    async upsertLampiran() {},
    async setAbstrakFilename() {},
  };
  return writer;
}

const noopCopy: DokumenCopy = {
  async store(ildisId, _url, original, fallback) {
    const filename = `${ildisId}-${original ?? fallback}`;
    return {
      filename,
      publicUrl: `https://jdih.kemenkum.go.id/common/dokumen/${filename}`,
    };
  },
};

function stubJenis(error?: string): JenisResolution {
  return {
    async resolve() {
      if (error !== undefined) {
        throw new Error(error);
      }
      return {
        outcome: "resolved",
        type: { id: 7, name: "Peraturan Menteri", singkatan: "Permen" },
      };
    },
  };
}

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

  function webhookApp(options: {
    ildis?: ReturnType<typeof memoryWriter>;
    copy?: DokumenCopy;
    jenis?: JenisResolution;
  } = {}) {
    dir = mkdtempSync(join(tmpdir(), "jdihn-ildis-webhook-"));
    store = openStore(join(dir, "mapping.sqlite"));
    const ildis = options.ildis ?? memoryWriter();
    const copy = options.copy ?? noopCopy;
    const jenis = options.jenis ?? stubJenis();
    const mappingStore = store;
    return {
      store: mappingStore,
      ildis,
      app: createApp({
        webhookSecret: "secret",
        checkHealth: () => mappingStore.ping(),
        ingest: (event) => ingestEvent(event, { store: mappingStore, ildis, copy, jenis, allow: defaultAllow }),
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
    const { app, ildis, store: webhookStore } = webhookApp();

    const res = await app.request("/webhooks/jdihn", {
      method: "POST",
      body: JSON.stringify(baseEvent()),
    });

    expect(res.status).toBe(401);
    expect(ildis.insertCalls).toBe(0);
    expect(webhookStore.getProcessed("evt-1")).toBeNull();
    expect(webhookStore.getMappedIldisId(98765)).toBeNull();
  });

  test("signed ingested event returns 200", async () => {
    const { app, ildis } = webhookApp();

    const res = await postSigned(app, baseEvent());

    expect(res.status).toBe(200);
    expect(ildis.documents).toHaveLength(1);
  });

  test("signed filtered event returns 200", async () => {
    const { app, ildis } = webhookApp();

    const res = await postSigned(
      app,
      baseEvent({ institution_id: 99, external_institution_id: "88" }),
    );

    expect(res.status).toBe(200);
    expect(ildis.insertCalls).toBe(0);
  });

  test("signed duplicate event returns 200", async () => {
    const { app, ildis } = webhookApp();

    expect((await postSigned(app, baseEvent())).status).toBe(200);
    const res = await postSigned(app, baseEvent());

    expect(res.status).toBe(200);
    expect(ildis.insertCalls).toBe(1);
  });

  test("rejects non-pdf download", async () => {
    server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(HTML_BYTES, { headers: { "content-type": "text/html" } });
      },
    });
    dir = mkdtempSync(join(tmpdir(), "jdihn-ildis-webhook-"));
    store = openStore(join(dir, "mapping.sqlite"));
    const ildis = memoryWriter();
    const mappingStore = store;
    const copy = createDokumenCopy({
      dokumenDir: dir,
      publicDomain: "https://jdih.kemenkum.go.id",
      timeoutMs: 15000,
      maxBytes: 50 * 1024 * 1024,
      allowPrivateHosts: true,
    });
    const app = createApp({
      webhookSecret: "secret",
      checkHealth: () => mappingStore.ping(),
      ingest: (event) =>
        ingestEvent(event, { store: mappingStore, ildis, copy, jenis: stubJenis(), allow: defaultAllow }),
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
    expect(mappingStore.getProcessed("evt-1")).toBeNull();
  });

  test("missing document_type returns 500 and leaves event unprocessed", async () => {
    const { app, ildis, store: webhookStore } = webhookApp({
      jenis: stubJenis("missing document_type for id 7"),
    });

    const res = await postSigned(app, baseEvent());

    expect(res.status).toBe(500);
    expect(webhookStore.getProcessed("evt-1")).toBeNull();
    expect(ildis.documents).toHaveLength(0);
  });

  test("webhook 500 logs the ingest error and event_id", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { app } = webhookApp({
        jenis: stubJenis("missing document_type for id 7"),
      });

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
      const { app } = webhookApp();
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

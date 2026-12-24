import { describe, expect, test } from "bun:test";
import { createIldisClientFromQuery, type QueryFn } from "../src/ildis";
import type { IldisDocumentWrite } from "../src/map";

type QueryCall = { sql: string; params: unknown[] };

function recordingQuery(
  handler: (sql: string, params: unknown[]) => unknown,
): { query: QueryFn; calls: QueryCall[] } {
  const calls: QueryCall[] = [];
  const query: QueryFn = async (sql, params = []) => {
    calls.push({ sql, params: [...params] });
    return handler(sql, params);
  };
  return { query, calls };
}

function mappedRow(overrides: Partial<IldisDocumentWrite> = {}): IldisDocumentWrite {
  return {
    judul: "Peraturan Menteri Contoh",
    jenis_peraturan: "Peraturan Menteri",
    singkatan_jenis: "Permen",
    dokumen_type_id: 7,
    nomor_peraturan: "12",
    tahun_terbit: "2026",
    tanggal_penetapan: "2026-03-10",
    tanggal_pengundangan: "2026-03-15",
    status: "Berlaku",
    teu: "Kementerian Hukum",
    sumber: "BN 2026",
    tempat_terbit: "Jakarta",
    penerbit: "Kemenkum",
    bahasa: "Indonesia",
    bidang_hukum: "Hukum Administrasi",
    nomor_panggil: "KU 12",
    tipe_dokumen: 1,
    is_publish: 1,
    slug: "permen-12-2026",
    ...overrides,
  };
}

describe("ildis writer", () => {
  test("resolves document type by name", async () => {
    const { query, calls } = recordingQuery(() => [
      { id: 7, name: "Peraturan Menteri", singkatan: "Permen" },
    ]);
    const client = createIldisClientFromQuery(query);

    const found = await client.findDocumentType("Peraturan Menteri");

    expect(found).toEqual({ id: 7, name: "Peraturan Menteri", singkatan: "Permen" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.toLowerCase()).toContain("document_type");
    expect(calls[0]?.sql).toContain("?");
    expect(calls[0]?.params).toContain("Peraturan Menteri");
  });

  test("duplicate ildis match uses lowest id", async () => {
    const { query, calls } = recordingQuery(() => [9, 3]);
    const client = createIldisClientFromQuery(query);

    const ids = await client.findByJenisNomorTahun("Peraturan Menteri", "12", "2026");

    expect(ids).toEqual([3, 9]);
    expect(ids[0]).toBe(3);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.toLowerCase()).toContain("document");
    expect(calls[0]?.sql).toContain("?");
    expect(calls[0]?.params).toEqual(expect.arrayContaining(["Peraturan Menteri", "12", "2026"]));
  });

  test("findDocumentType matches singkatan case-insensitively and returns null when missing", async () => {
    const { query, calls } = recordingQuery((sql, params) => {
      const needle = String(params[0] ?? "").toLowerCase();
      if (needle === "permen") {
        return [{ id: 7, name: "Peraturan Menteri", singkatan: "Permen" }];
      }
      return [];
    });
    const client = createIldisClientFromQuery(query);

    await expect(client.findDocumentType("PERMEN")).resolves.toEqual({
      id: 7,
      name: "Peraturan Menteri",
      singkatan: "Permen",
    });
    await expect(client.findDocumentType("Undang-Undang")).resolves.toBeNull();
    expect(calls[0]?.sql.toLowerCase()).toMatch(/lower\s*\(\s*name\s*\)|lower\s*\(\s*singkatan\s*\)/);
    expect(calls.every((call) => !/insert\s+into\s+document_type/i.test(call.sql))).toBe(true);
  });

  test("findByJenisNomorTahun compares trimmed nomor and tahun as strings", async () => {
    const { query, calls } = recordingQuery(() => [{ id: 4 }]);
    const client = createIldisClientFromQuery(query);

    const ids = await client.findByJenisNomorTahun("Peraturan &amp; Menteri", " 12 ", " 2026 ");

    expect(ids).toEqual([4]);
    expect(calls[0]?.sql.toLowerCase()).toContain("tipe_dokumen");
    expect(calls[0]?.params).toEqual(
      expect.arrayContaining(["Peraturan &amp; Menteri", "12", "2026"]),
    );
  });

  test("insertDocument writes mapped fields and publishes peraturan", async () => {
    const { query, calls } = recordingQuery(() => ({ insertId: 42 }));
    const client = createIldisClientFromQuery(query);

    const id = await client.insertDocument(mappedRow({ is_publish: 1, tipe_dokumen: 1 }));

    expect(id).toBe(42);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.toLowerCase()).toMatch(/insert\s+into\s+document/);
    expect(calls[0]?.sql).toContain("?");
    expect(calls[0]?.params).toEqual(expect.arrayContaining([
      "Peraturan Menteri Contoh",
      "Peraturan Menteri",
      "Permen",
      7,
      "12",
      "2026",
    ]));
    expect(calls[0]?.sql.toLowerCase()).toMatch(/is_publish/);
    expect(calls[0]?.sql.toLowerCase()).toMatch(/tipe_dokumen/);
    expect(calls[0]?.sql).toMatch(/,\s*1,\s*1,/);
  });

  test("updateDocument keeps id, publishes, and refreshes updated_at", async () => {
    const { query, calls } = recordingQuery(() => ({ affectedRows: 1 }));
    const client = createIldisClientFromQuery(query);

    await client.updateDocument(15, mappedRow({ judul: "Judul Baru" }));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.toLowerCase()).toMatch(/update\s+document/);
    expect(calls[0]?.sql.toLowerCase()).toContain("updated_at");
    expect(calls[0]?.sql.toLowerCase()).not.toMatch(/delete\s+from\s+document/);
    expect(calls[0]?.params).toEqual(expect.arrayContaining(["Judul Baru", 15]));
    expect(calls[0]?.params.at(-1)).toBe(15);
    expect(calls[0]?.sql.toLowerCase()).toMatch(/is_publish\s*=\s*1/);
    expect(calls[0]?.sql.toLowerCase()).toMatch(/tipe_dokumen\s*=\s*1/);
  });

  test("upsertLampiran inserts then updates data_lampiran for the document", async () => {
    let existing: { id: number }[] = [];
    const { query, calls } = recordingQuery((sql) => {
      if (/select/i.test(sql) && /data_lampiran/i.test(sql)) {
        return existing;
      }
      if (/insert/i.test(sql)) {
        existing = [{ id: 1 }];
        return { insertId: 1 };
      }
      return { affectedRows: 1 };
    });
    const client = createIldisClientFromQuery(query);

    await client.upsertLampiran(42, "42-file.pdf", "https://jdih.example/common/dokumen/42-file.pdf", "Judul");
    await client.upsertLampiran(42, "42-file-v2.pdf", "https://jdih.example/common/dokumen/42-file-v2.pdf", "Judul");

    const writes = calls.filter((call) => /insert|update/i.test(call.sql));
    expect(writes).toHaveLength(2);
    expect(writes[0]?.sql.toLowerCase()).toContain("data_lampiran");
    expect(writes[0]?.params).toEqual(expect.arrayContaining([
      42,
      "42-file.pdf",
      "https://jdih.example/common/dokumen/42-file.pdf",
      "Judul",
    ]));
    expect(writes[0]?.sql.toLowerCase()).toMatch(/status/);
    expect(writes[0]?.sql.toLowerCase()).toMatch(/integrasi/);
    expect(writes[0]?.sql).toMatch(/1,\s*1/);
    expect(writes[1]?.params).toEqual(expect.arrayContaining([
      "42-file-v2.pdf",
      "https://jdih.example/common/dokumen/42-file-v2.pdf",
    ]));
  });

  test("setAbstrakFilename stores the filename on document.abstrak", async () => {
    const { query, calls } = recordingQuery(() => ({ affectedRows: 1 }));
    const client = createIldisClientFromQuery(query);

    await client.setAbstrakFilename(42, "42-abstrak.pdf");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.toLowerCase()).toMatch(/update\s+document/);
    expect(calls[0]?.sql.toLowerCase()).toContain("abstrak");
    expect(calls[0]?.params).toEqual(["42-abstrak.pdf", 42]);
  });
});

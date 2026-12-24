import mysql from "mysql2/promise";
import type { Config } from "./config";
import { truncateKeepingPdfExtension } from "./files";
import type { IldisDocumentWrite } from "./map";

export type QueryFn = (sql: string, params?: unknown[]) => Promise<unknown>;

export type IldisClient = {
  findDocumentType(jenis: string): Promise<{ id: number; name: string; singkatan: string } | null>;
  findDocumentTypeById(id: number): Promise<{ id: number; name: string; singkatan: string } | null>;
  findByJenisNomorTahun(jenis: string, nomor: string, tahun: string): Promise<number[]>;
  insertDocument(row: IldisDocumentWrite): Promise<number>;
  updateDocument(id: number, row: IldisDocumentWrite): Promise<void>;
  upsertLampiran(ildisId: number, filename: string, publicUrl: string, judul: string): Promise<void>;
  setAbstrakFilename(ildisId: number, filename: string): Promise<void>;
};

const LAMPIRAN_VARCHAR_MAX = 255;

const DOCUMENT_WRITE_COLUMNS = [
  "judul",
  "jenis_peraturan",
  "singkatan_jenis",
  "dokumen_type_id",
  "nomor_peraturan",
  "tahun_terbit",
  "tanggal_penetapan",
  "tanggal_pengundangan",
  "status",
  "teu",
  "sumber",
  "tempat_terbit",
  "penerbit",
  "bahasa",
  "bidang_hukum",
  "nomor_panggil",
  "slug",
] as const;

const DOCUMENT_UPDATE_COLUMNS = DOCUMENT_WRITE_COLUMNS.filter((column) => column !== "slug");

export function createIldisClient(config: Config): IldisClient {
  const pool = mysql.createPool({
    host: config.ildisDb.host,
    port: config.ildisDb.port,
    user: config.ildisDb.user,
    password: config.ildisDb.password,
    database: config.ildisDb.database,
  });

  return createIldisClientFromQuery(async (sql, params = []) => {
    const [result] = await pool.query(sql, params);
    return result;
  });
}

export function createIldisClientFromQuery(query: QueryFn): IldisClient {
  return {
    async findDocumentType(jenis: string) {
      const rows = asRows(
        await query(
          `SELECT id, name, singkatan
           FROM document_type
           WHERE LOWER(name) = LOWER(?) OR LOWER(singkatan) = LOWER(?)
           ORDER BY id ASC
           LIMIT 1`,
          [jenis, jenis],
        ),
      );
      const row = rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        id: Number(row.id),
        name: String(row.name ?? ""),
        singkatan: String(row.singkatan ?? ""),
      };
    },

    async findDocumentTypeById(id: number) {
      const rows = asRows(
        await query(
          `SELECT id, name, singkatan
           FROM document_type
           WHERE id = ?
           LIMIT 1`,
          [id],
        ),
      );
      const row = rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        id: Number(row.id),
        name: String(row.name ?? ""),
        singkatan: String(row.singkatan ?? ""),
      };
    },

    async findByJenisNomorTahun(jenis: string, nomor: string, tahun: string) {
      const result = await query(
        `SELECT id
         FROM document
         WHERE tipe_dokumen = 1
           AND jenis_peraturan = ?
           AND TRIM(nomor_peraturan) = ?
           AND TRIM(tahun_terbit) = ?
         ORDER BY id ASC`,
        [jenis, nomor.trim(), tahun.trim()],
      );
      return toIds(result);
    },

    async insertDocument(row: IldisDocumentWrite) {
      const values = documentWriteValues(row);
      const placeholders = DOCUMENT_WRITE_COLUMNS.map(() => "?").join(", ");
      const result = await query(
        `INSERT INTO document (
           ${DOCUMENT_WRITE_COLUMNS.join(", ")},
           tipe_dokumen,
           is_publish,
           created_at,
           updated_at
         ) VALUES (${placeholders}, 1, 1, NOW(), NOW())`,
        values,
      );
      return insertIdOf(result);
    },

    async updateDocument(id: number, row: IldisDocumentWrite) {
      const existing = asRows(await query(`SELECT slug FROM document WHERE id = ?`, [id]));
      const currentSlug = existing[0]?.slug;
      const slugEmpty =
        currentSlug === null || currentSlug === undefined || String(currentSlug).trim() === "";
      const columns = slugEmpty ? DOCUMENT_WRITE_COLUMNS : DOCUMENT_UPDATE_COLUMNS;
      const assignments = columns.map((column) => `${column} = ?`).join(", ");
      const values = slugEmpty
        ? documentWriteValues(row)
        : documentWriteValues(row).slice(0, -1);
      await query(
        `UPDATE document
         SET ${assignments},
             tipe_dokumen = 1,
             is_publish = 1,
             updated_at = NOW()
         WHERE id = ?`,
        [...values, id],
      );
    },

    async upsertLampiran(ildisId: number, filename: string, publicUrl: string, judul: string) {
      const storedFilename = truncateKeepingPdfExtension(filename, LAMPIRAN_VARCHAR_MAX);
      const storedUrl = truncateVarchar(publicUrl);
      const storedJudul = truncateVarchar(judul);
      const existing = asRows(
        await query(
          `SELECT id FROM data_lampiran WHERE id_dokumen = ? ORDER BY id ASC LIMIT 1`,
          [ildisId],
        ),
      );
      const current = existing[0];
      if (current === undefined) {
        await query(
          `INSERT INTO data_lampiran (
             id_dokumen, judul_lampiran, url_lampiran, dokumen_lampiran, status, integrasi, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 1, 1, NOW(), NOW())`,
          [ildisId, storedJudul, storedUrl, storedFilename],
        );
        return;
      }

      await query(
        `UPDATE data_lampiran
         SET judul_lampiran = ?,
             url_lampiran = ?,
             dokumen_lampiran = ?,
             status = 1,
             integrasi = 1,
             updated_at = NOW()
         WHERE id = ?`,
        [storedJudul, storedUrl, storedFilename, Number(current.id)],
      );
    },

    async setAbstrakFilename(ildisId: number, filename: string) {
      await query(`UPDATE document SET abstrak = ?, updated_at = NOW() WHERE id = ?`, [filename, ildisId]);
    },
  };
}

function documentWriteValues(row: IldisDocumentWrite): unknown[] {
  return [
    row.judul,
    row.jenis_peraturan,
    row.singkatan_jenis,
    row.dokumen_type_id,
    row.nomor_peraturan,
    row.tahun_terbit,
    emptyToNull(row.tanggal_penetapan),
    emptyToNull(row.tanggal_pengundangan),
    row.status,
    row.teu,
    row.sumber,
    row.tempat_terbit,
    row.penerbit,
    row.bahasa,
    row.bidang_hukum,
    row.nomor_panggil,
    row.slug,
  ];
}

function emptyToNull(value: string): string | null {
  return value === "" ? null : value;
}

function truncateVarchar(value: string, maxLength = LAMPIRAN_VARCHAR_MAX): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}

function asRows(result: unknown): Record<string, unknown>[] {
  if (!Array.isArray(result)) {
    return [];
  }
  return result.filter((row): row is Record<string, unknown> => row !== null && typeof row === "object");
}

function toIds(result: unknown): number[] {
  if (!Array.isArray(result)) {
    return [];
  }

  const ids = result
    .map((entry) => {
      if (typeof entry === "number") {
        return entry;
      }
      if (typeof entry === "bigint") {
        return Number(entry);
      }
      if (entry !== null && typeof entry === "object" && "id" in entry) {
        return Number((entry as { id: unknown }).id);
      }
      return Number(entry);
    })
    .filter((id) => Number.isInteger(id));

  return ids.sort((a, b) => a - b);
}

function insertIdOf(result: unknown): number {
  if (typeof result === "number" && Number.isInteger(result)) {
    return result;
  }
  if (result !== null && typeof result === "object" && "insertId" in result) {
    const insertId = Number((result as { insertId: unknown }).insertId);
    if (Number.isInteger(insertId) && insertId > 0) {
      return insertId;
    }
  }
  throw new Error("ildis insert did not return an insert id");
}

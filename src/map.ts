import type { ForwarderEvent } from "./types";

export type IldisDocumentWrite = {
  judul: string;
  jenis_peraturan: string;
  singkatan_jenis: string;
  dokumen_type_id: number;
  nomor_peraturan: string;
  tahun_terbit: string;
  tanggal_penetapan: string;
  tanggal_pengundangan: string;
  status: string;
  teu: string;
  sumber: string;
  tempat_terbit: string;
  penerbit: string;
  bahasa: string;
  bidang_hukum: string;
  nomor_panggil: string;
  tipe_dokumen: 1;
  is_publish: 1;
  slug: string;
};

const SLUG_MAX_LENGTH = 60;

export function htmlEntities(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function peraturanSlug(singkatan: string, nomor: string, tahun: string): string {
  const slug = `${singkatan}-${nomor}-${tahun}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (slug.length <= SLUG_MAX_LENGTH) {
    return slug;
  }

  return slug.slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, "");
}

export function mapDocument(
  event: ForwarderEvent,
  type: { id: number; name: string; singkatan: string },
): IldisDocumentWrite {
  const document = event.document;
  const nomor = asString(document.noPeraturan);
  const tahun = asString(document.tahun_pengundangan);

  return {
    judul: htmlEntities(asString(document.judul)),
    jenis_peraturan: htmlEntities(type.name),
    singkatan_jenis: type.singkatan,
    dokumen_type_id: type.id,
    nomor_peraturan: htmlEntities(nomor),
    tahun_terbit: htmlEntities(tahun),
    tanggal_penetapan: htmlEntities(asString(document.tanggal_penetapan)),
    tanggal_pengundangan: htmlEntities(asString(document.tanggal_pengundangan)),
    status: asString(document.status),
    teu: asString(document.teuBadan),
    sumber: htmlEntities(asString(document.sumber)),
    tempat_terbit: htmlEntities(asString(document.tempatTerbit)),
    penerbit: asString(document.penerbit),
    bahasa: asString(document.bahasa),
    bidang_hukum: asString(document.bidangHukum),
    nomor_panggil: asString(document.noPanggil),
    tipe_dokumen: 1,
    is_publish: 1,
    slug: peraturanSlug(type.singkatan, nomor, tahun),
  };
}

function asString(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  return String(value);
}

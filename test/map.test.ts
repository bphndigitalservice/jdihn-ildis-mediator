import { describe, expect, test } from "bun:test";
import { htmlEntities, mapDocument, peraturanSlug } from "../src/map";
import type { ForwarderEvent } from "../src/types";

const resolvedType = { id: 7, name: "Peraturan Menteri", singkatan: "Permen" };

function baseEvent(document: ForwarderEvent["document"] = {}): ForwarderEvent {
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
      tanggal_penetapan: "2026-03-10",
      tanggal_pengundangan: "2026-03-15",
      status: "Berlaku",
      teuBadan: "Kementerian Hukum",
      sumber: "BN 2026",
      tempatTerbit: "Jakarta",
      penerbit: "Kemenkum",
      bahasa: "Indonesia",
      bidangHukum: "Hukum Administrasi",
      noPanggil: "KU 12",
      ...document,
    },
  };
}

describe("htmlEntities", () => {
  test("encodes ampersand as &amp;", () => {
    expect(htmlEntities("A & B")).toBe("A &amp; B");
  });

  test("encodes quotes and angle brackets like PHP htmlentities", () => {
    expect(htmlEntities(`a&b"c'd<e>f`)).toBe("a&amp;b&quot;c&#039;d&lt;e&gt;f");
  });
});

describe("peraturanSlug", () => {
  test("builds permen-12-2026 from singkatan nomor tahun", () => {
    expect(peraturanSlug("Permen", "12", "2026")).toBe("permen-12-2026");
  });

  test("lowercases, replaces non-alnum, trims dashes, and caps at 60", () => {
    expect(peraturanSlug("Per.Men", "12/A", "2026")).toBe("per-men-12-a-2026");
    const long = peraturanSlug("x".repeat(40), "y".repeat(40), "2026");
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("-")).toBe(false);
  });
});

describe("mapDocument", () => {
  test("maps hub fields onto ildis peraturan columns and publishes", () => {
    const mapped = mapDocument(baseEvent(), resolvedType);

    expect(mapped.is_publish).toBe(1);
    expect(mapped.tipe_dokumen).toBe(1);
    expect(mapped.judul).toBe("Peraturan Menteri Contoh");
    expect(mapped.jenis_peraturan).toBe("Peraturan Menteri");
    expect(mapped.singkatan_jenis).toBe("Permen");
    expect(mapped.dokumen_type_id).toBe(7);
    expect(mapped.nomor_peraturan).toBe("12");
    expect(mapped.tahun_terbit).toBe("2026");
    expect(mapped.tanggal_penetapan).toBe("2026-03-10");
    expect(mapped.tanggal_pengundangan).toBe("2026-03-15");
    expect(mapped.status).toBe("Berlaku");
    expect(mapped.teu).toBe("Kementerian Hukum");
    expect(mapped.sumber).toBe("BN 2026");
    expect(mapped.tempat_terbit).toBe("Jakarta");
    expect(mapped.penerbit).toBe("Kemenkum");
    expect(mapped.bahasa).toBe("Indonesia");
    expect(mapped.bidang_hukum).toBe("Hukum Administrasi");
    expect(mapped.nomor_panggil).toBe("KU 12");
    expect(mapped.slug).toBe("permen-12-2026");
  });

  test("applies htmlentities on the ildis create text fields", () => {
    const mapped = mapDocument(
      baseEvent({
        judul: "A & B",
        noPeraturan: "12 & 13",
        tahun_pengundangan: "2026",
        tempatTerbit: "Jakarta & Bandung",
        tanggal_penetapan: "2026-03-10",
        tanggal_pengundangan: "2026-03-15",
        sumber: "BN & LN",
      }),
      { id: 7, name: "Peraturan & Menteri", singkatan: "Permen" },
    );

    expect(mapped.judul).toBe("A &amp; B");
    expect(mapped.jenis_peraturan).toBe("Peraturan &amp; Menteri");
    expect(mapped.nomor_peraturan).toBe("12 &amp; 13");
    expect(mapped.tahun_terbit).toBe("2026");
    expect(mapped.tempat_terbit).toBe("Jakarta &amp; Bandung");
    expect(mapped.sumber).toBe("BN &amp; LN");
    expect(mapped.singkatan_jenis).toBe("Permen");
  });
});

export type LiveJenis = {
  id: number;
  name: string;
  singkatan: string;
};

export type ForwarderEvent = {
  event_id: string;
  action: "insert" | "update";
  source_name: string;
  document_id: number;
  institution_id?: number;
  external_institution_id?: string;
  origin_key: string;
  document: {
    judul?: string;
    jenis?: string;
    noPeraturan?: string;
    tahun_pengundangan?: number | string;
    urlDownload?: string;
    fileDownload?: string;
    urlAbstrak?: string;
    [key: string]: unknown;
  };
};

import { mkdir, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

const PDF_MAGIC = new TextEncoder().encode("%PDF");
const MAX_STORED_FILENAME_LENGTH = 255;
const DEFAULT_FALLBACK = "download.pdf";

export async function downloadPdf(
  url: string,
  opts: { timeoutMs: number; maxBytes: number },
): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs) });
  if (!response.ok) {
    throw new Error(`download failed: HTTP ${response.status}`);
  }

  const bytes = await readLimited(response, opts.maxBytes);
  if (!startsWithPdfMagic(bytes)) {
    throw new Error("download is not a PDF");
  }
  return bytes;
}

export function storedFilename(ildisId: number, original: string | undefined, fallback: string): string {
  const sanitized = sanitizeFilename(original) || sanitizeFilename(fallback) || DEFAULT_FALLBACK;
  const prefix = `${ildisId}-`;
  const maxNameLength = Math.max(0, MAX_STORED_FILENAME_LENGTH - prefix.length);
  const name = sanitized.length > maxNameLength ? sanitized.slice(0, maxNameLength) : sanitized;
  return `${prefix}${name}`;
}

export async function writeDokumenFile(dir: string, filename: string, bytes: Uint8Array): Promise<void> {
  const targetDir = resolve(dir);
  const target = resolve(targetDir, filename);
  if (target !== targetDir && !target.startsWith(targetDir + sep)) {
    throw new Error("filename escapes dokumen dir");
  }
  if (
    filename.length === 0 ||
    filename === "." ||
    filename === ".." ||
    filename.includes("/") ||
    filename.includes("\\")
  ) {
    throw new Error("filename escapes dokumen dir");
  }

  await mkdir(targetDir, { recursive: true });
  await writeFile(target, bytes);
}

function sanitizeFilename(value: string | undefined): string {
  if (value === undefined) {
    return "";
  }
  const segments = value
    .split(/[/\\]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");
  return segments.at(-1) ?? "";
}

function startsWithPdfMagic(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC.length) {
    return false;
  }
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (bytes[i] !== PDF_MAGIC[i]) {
      return false;
    }
  }
  return true;
}

async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error("download exceeds maxBytes");
    }
  }

  if (response.body === null) {
    return new Uint8Array();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("download exceeds maxBytes");
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

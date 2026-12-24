import { lookup } from "node:dns/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { resolve, sep } from "node:path";

const PDF_MAGIC = new TextEncoder().encode("%PDF");
const MAX_STORED_FILENAME_LENGTH = 255;
const DEFAULT_FALLBACK = "download.pdf";
const PDF_EXTENSION = ".pdf";
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_DOWNLOAD_HOSTS = blockedDownloadHosts();

type DownloadFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

type DownloadPdfOptions = {
  timeoutMs: number;
  maxBytes: number;
  allowPrivateHosts?: boolean;
  fetch?: DownloadFetch;
};

export type StoredDokumen = {
  filename: string;
  publicUrl: string;
};

export type DokumenCopy = {
  store(
    ildisId: number,
    url: string,
    original: string | undefined,
    fallback: string,
  ): Promise<StoredDokumen>;
};

export type DokumenCopyOptions = {
  dokumenDir: string;
  publicDomain: string;
  timeoutMs: number;
  maxBytes: number;
  allowPrivateHosts?: boolean;
  fetch?: DownloadFetch;
};

export function createDokumenCopy(options: DokumenCopyOptions): DokumenCopy {
  return {
    async store(ildisId, url, original, fallback) {
      const bytes = await downloadPdf(url, {
        timeoutMs: options.timeoutMs,
        maxBytes: options.maxBytes,
        allowPrivateHosts: options.allowPrivateHosts,
        fetch: options.fetch,
      });
      const filename = storedFilename(ildisId, original, fallback);
      await writeDokumenFile(options.dokumenDir, filename, bytes);
      return {
        filename,
        publicUrl: `${options.publicDomain}/common/dokumen/${filename}`,
      };
    },
  };
}

async function downloadPdf(url: string, opts: DownloadPdfOptions): Promise<Uint8Array> {
  const fetchImpl = opts.fetch ?? fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs);
  let currentUrl = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertDownloadUrlAllowed(currentUrl, opts);
    const response = await fetchImpl(currentUrl, { redirect: "manual", signal });

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (location === null || location.trim() === "") {
        throw new Error("download redirect missing location");
      }
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }

    if (!response.ok) {
      throw new Error(`download failed: HTTP ${response.status}`);
    }

    const bytes = await readLimited(response, opts.maxBytes);
    if (!startsWithPdfMagic(bytes)) {
      throw new Error("download is not a PDF");
    }
    return bytes;
  }

  throw new Error("download exceeded redirect limit");
}

function storedFilename(ildisId: number, original: string | undefined, fallback: string): string {
  const sanitized = sanitizeFilename(original) || sanitizeFilename(fallback) || DEFAULT_FALLBACK;
  const withPdf = ensurePdfExtension(sanitized);
  const prefix = `${ildisId}-`;
  const maxNameLength = Math.max(PDF_EXTENSION.length, MAX_STORED_FILENAME_LENGTH - prefix.length);
  const name = truncateKeepingPdfExtension(withPdf, maxNameLength);
  return `${prefix}${name}`;
}

function truncateKeepingPdfExtension(value: string, maxLength: number): string {
  const withPdf = ensurePdfExtension(value);
  if (withPdf.length <= maxLength) {
    return withPdf;
  }
  if (maxLength <= PDF_EXTENSION.length) {
    return PDF_EXTENSION.slice(0, Math.max(0, maxLength));
  }
  const stem = withPdf.slice(0, -PDF_EXTENSION.length);
  return `${stem.slice(0, maxLength - PDF_EXTENSION.length)}${PDF_EXTENSION}`;
}

async function writeDokumenFile(dir: string, filename: string, bytes: Uint8Array): Promise<void> {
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

async function assertDownloadUrlAllowed(url: string, opts: DownloadPdfOptions): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("download URL is invalid");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("download URL scheme is not allowed");
  }

  if (opts.allowPrivateHosts === true) {
    return;
  }

  const hostname = stripIpv6Brackets(parsed.hostname).toLowerCase();
  if (hostname.length === 0 || isBlockedHostname(hostname)) {
    throw new Error("download host is not allowed");
  }

  if (isIP(hostname) !== 0) {
    if (isBlockedAddress(hostname)) {
      throw new Error("download host is not allowed");
    }
    return;
  }

  if (opts.fetch !== undefined) {
    return;
  }

  const resolved = await lookup(hostname, { all: true });
  if (resolved.length === 0 || resolved.some((entry) => isBlockedAddress(entry.address))) {
    throw new Error("download host is not allowed");
  }
}

function isBlockedHostname(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "localhost.localdomain"
  ) {
    return true;
  }
  return isIP(hostname) !== 0 && isBlockedAddress(hostname);
}

function isBlockedAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice("::ffff:".length);
    if (isIP(mapped) === 4) {
      return BLOCKED_DOWNLOAD_HOSTS.check(mapped, "ipv4");
    }
  }

  const version = isIP(normalized);
  if (version === 4) {
    return BLOCKED_DOWNLOAD_HOSTS.check(normalized, "ipv4");
  }
  if (version === 6) {
    return BLOCKED_DOWNLOAD_HOSTS.check(normalized, "ipv6");
  }
  return true;
}

function blockedDownloadHosts(): BlockList {
  const list = new BlockList();
  list.addSubnet("0.0.0.0", 8, "ipv4");
  list.addSubnet("10.0.0.0", 8, "ipv4");
  list.addSubnet("127.0.0.0", 8, "ipv4");
  list.addSubnet("169.254.0.0", 16, "ipv4");
  list.addSubnet("172.16.0.0", 12, "ipv4");
  list.addSubnet("192.168.0.0", 16, "ipv4");
  list.addAddress("::", "ipv6");
  list.addAddress("::1", "ipv6");
  list.addSubnet("fc00::", 7, "ipv6");
  list.addSubnet("fe80::", 10, "ipv6");
  return list;
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function ensurePdfExtension(name: string): string {
  if (name.toLowerCase().endsWith(PDF_EXTENSION)) {
    return `${name.slice(0, -PDF_EXTENSION.length)}${PDF_EXTENSION}`;
  }
  return `${name}${PDF_EXTENSION}`;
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

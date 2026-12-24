import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadPdf, storedFilename, writeDokumenFile } from "../src/files";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%fixture\n");
const HTML_BYTES = new TextEncoder().encode("<html>not a pdf</html>");
const DOWNLOAD_OPTS = { timeoutMs: 2000, maxBytes: 50 * 1024 * 1024, allowPrivateHosts: true };

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/ok.pdf") {
        return new Response(PDF_BYTES, { headers: { "content-type": "application/pdf" } });
      }
      if (path === "/html") {
        return new Response(HTML_BYTES, { headers: { "content-type": "text/html" } });
      }
      if (path === "/missing") {
        return new Response("gone", { status: 404 });
      }
      if (path === "/huge.pdf") {
        const huge = new Uint8Array(64);
        huge.set(PDF_BYTES.subarray(0, 4));
        return new Response(huge, { headers: { "content-type": "application/pdf" } });
      }
      if (path === "/slow.pdf") {
        await Bun.sleep(250);
        return new Response(PDF_BYTES, { headers: { "content-type": "application/pdf" } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
});

describe("downloadPdf", () => {
  test("PDF magic accepted", async () => {
    const bytes = await downloadPdf(`${baseUrl}/ok.pdf`, DOWNLOAD_OPTS);
    expect(bytes).toEqual(PDF_BYTES);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("%PDF");
  });

  test("rejects non-pdf download", async () => {
    await expect(downloadPdf(`${baseUrl}/html`, DOWNLOAD_OPTS)).rejects.toThrow();
  });

  test("throws when status is not 2xx", async () => {
    await expect(downloadPdf(`${baseUrl}/missing`, DOWNLOAD_OPTS)).rejects.toThrow();
  });

  test("throws when body exceeds maxBytes", async () => {
    await expect(
      downloadPdf(`${baseUrl}/huge.pdf`, { timeoutMs: 2000, maxBytes: 16, allowPrivateHosts: true }),
    ).rejects.toThrow();
  });

  test("throws when download exceeds timeoutMs", async () => {
    await expect(
      downloadPdf(`${baseUrl}/slow.pdf`, {
        timeoutMs: 50,
        maxBytes: 50 * 1024 * 1024,
        allowPrivateHosts: true,
      }),
    ).rejects.toThrow();
  });

  test("file URL rejected", async () => {
    await expect(
      downloadPdf("file:///tmp/secret.pdf", { timeoutMs: 2000, maxBytes: 50 * 1024 * 1024 }),
    ).rejects.toThrow();
  });

  test("redirect to a private or loopback host is rejected under production rules", async () => {
    await expect(
      downloadPdf("https://partner.example/file.pdf", {
        timeoutMs: 2000,
        maxBytes: 50 * 1024 * 1024,
        fetch: async (input) => {
          const url = String(input);
          if (url === "https://partner.example/file.pdf") {
            return new Response(null, {
              status: 302,
              headers: { Location: "http://127.0.0.1/secret.pdf" },
            });
          }
          throw new Error(`unexpected fetch of ${url}`);
        },
      }),
    ).rejects.toThrow();
  });

  test("production rules reject loopback hosts", async () => {
    await expect(
      downloadPdf(`${baseUrl}/ok.pdf`, { timeoutMs: 2000, maxBytes: 50 * 1024 * 1024 }),
    ).rejects.toThrow();
  });
});

describe("storedFilename", () => {
  test("uses ildis id and original filename", () => {
    expect(storedFilename(42, "file.pdf", "download.pdf")).toBe("42-file.pdf");
  });

  test("uses fallback when original is missing", () => {
    expect(storedFilename(7, undefined, "download.pdf")).toBe("7-download.pdf");
  });

  test("drops directory segments so the name cannot escape the dokumen dir", () => {
    expect(storedFilename(9, "../../etc/passwd", "download.pdf")).toBe("9-passwd.pdf");
    expect(storedFilename(9, "nested\\..\\secret.pdf", "download.pdf")).toBe("9-secret.pdf");
    expect(storedFilename(9, "/tmp/../file.pdf", "download.pdf")).toBe("9-file.pdf");
  });

  test("keeps the stored name within 255 characters", () => {
    const longName = `${"a".repeat(300)}.pdf`;
    const stored = storedFilename(123, longName, "download.pdf");
    expect(stored.startsWith("123-")).toBe(true);
    expect(stored.length).toBeLessThanOrEqual(255);
    expect(stored.endsWith(".pdf")).toBe(true);
  });

  test("partner name without extension gets .pdf", () => {
    expect(storedFilename(42, "peraturan-menteri", "download.pdf")).toBe("42-peraturan-menteri.pdf");
  });

  test("truncation of a long name still ends with .pdf", () => {
    const stored = storedFilename(8, "b".repeat(400), "download.pdf");
    expect(stored.length).toBeLessThanOrEqual(255);
    expect(stored.endsWith(".pdf")).toBe(true);
  });
});

describe("writeDokumenFile", () => {
  test("writes bytes to dir/filename", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ildis-dokumen-"));
    try {
      const filename = storedFilename(11, "file.pdf", "download.pdf");
      await writeDokumenFile(dir, filename, PDF_BYTES);
      const written = await readFile(join(dir, filename));
      expect(new Uint8Array(written)).toEqual(PDF_BYTES);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects a filename that would escape dir", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ildis-dokumen-"));
    try {
      await expect(writeDokumenFile(dir, "../escape.pdf", PDF_BYTES)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

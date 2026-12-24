import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDokumenCopy } from "../src/files";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%fixture\n");
const HTML_BYTES = new TextEncoder().encode("<html>not a pdf</html>");
const PUBLIC_DOMAIN = "https://jdih.kemenkum.go.id";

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

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "ildis-dokumen-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function testCopy(
  dir: string,
  overrides: {
    timeoutMs?: number;
    maxBytes?: number;
    allowPrivateHosts?: boolean;
    fetch?: typeof fetch;
  } = {},
) {
  return createDokumenCopy({
    dokumenDir: dir,
    publicDomain: PUBLIC_DOMAIN,
    timeoutMs: overrides.timeoutMs ?? 2000,
    maxBytes: overrides.maxBytes ?? 50 * 1024 * 1024,
    allowPrivateHosts: overrides.allowPrivateHosts ?? true,
    fetch: overrides.fetch,
  });
}

describe("dokumen copy", () => {
  test("stores a PDF and returns the filename and public URL", async () => {
    await withTempDir(async (dir) => {
      const copy = testCopy(dir);
      const stored = await copy.store(42, `${baseUrl}/ok.pdf`, "file.pdf", "download.pdf");

      expect(stored).toEqual({
        filename: "42-file.pdf",
        publicUrl: "https://jdih.kemenkum.go.id/common/dokumen/42-file.pdf",
      });
      expect(new Uint8Array(await readFile(join(dir, "42-file.pdf")))).toEqual(PDF_BYTES);
    });
  });

  test("uses fallback when original is missing", async () => {
    await withTempDir(async (dir) => {
      const stored = await testCopy(dir).store(7, `${baseUrl}/ok.pdf`, undefined, "download.pdf");
      expect(stored.filename).toBe("7-download.pdf");
    });
  });

  test("drops directory segments so the name cannot escape the dokumen dir", async () => {
    await withTempDir(async (dir) => {
      const copy = testCopy(dir);
      expect((await copy.store(9, `${baseUrl}/ok.pdf`, "../../etc/passwd", "download.pdf")).filename).toBe(
        "9-passwd.pdf",
      );
      expect((await copy.store(9, `${baseUrl}/ok.pdf`, "nested\\..\\secret.pdf", "download.pdf")).filename).toBe(
        "9-secret.pdf",
      );
      expect((await copy.store(9, `${baseUrl}/ok.pdf`, "/tmp/../file.pdf", "download.pdf")).filename).toBe(
        "9-file.pdf",
      );
    });
  });

  test("keeps the stored name within 255 characters and ending with .pdf", async () => {
    await withTempDir(async (dir) => {
      const stored = await testCopy(dir).store(123, `${baseUrl}/ok.pdf`, `${"a".repeat(300)}.pdf`, "download.pdf");
      expect(stored.filename.startsWith("123-")).toBe(true);
      expect(stored.filename.length).toBeLessThanOrEqual(255);
      expect(stored.filename.endsWith(".pdf")).toBe(true);
    });
  });

  test("partner name without extension gets .pdf", async () => {
    await withTempDir(async (dir) => {
      const stored = await testCopy(dir).store(42, `${baseUrl}/ok.pdf`, "peraturan-menteri", "download.pdf");
      expect(stored.filename).toBe("42-peraturan-menteri.pdf");
    });
  });

  test("rejects non-pdf download", async () => {
    await withTempDir(async (dir) => {
      await expect(testCopy(dir).store(1, `${baseUrl}/html`, "file.pdf", "download.pdf")).rejects.toThrow();
    });
  });

  test("throws when status is not 2xx", async () => {
    await withTempDir(async (dir) => {
      await expect(testCopy(dir).store(1, `${baseUrl}/missing`, "file.pdf", "download.pdf")).rejects.toThrow();
    });
  });

  test("throws when body exceeds maxBytes", async () => {
    await withTempDir(async (dir) => {
      await expect(
        testCopy(dir, { maxBytes: 16 }).store(1, `${baseUrl}/huge.pdf`, "file.pdf", "download.pdf"),
      ).rejects.toThrow();
    });
  });

  test("throws when download exceeds timeoutMs", async () => {
    await withTempDir(async (dir) => {
      await expect(
        testCopy(dir, { timeoutMs: 50 }).store(1, `${baseUrl}/slow.pdf`, "file.pdf", "download.pdf"),
      ).rejects.toThrow();
    });
  });

  test("file URL rejected", async () => {
    await withTempDir(async (dir) => {
      await expect(
        testCopy(dir, { allowPrivateHosts: false }).store(1, "file:///tmp/secret.pdf", "file.pdf", "download.pdf"),
      ).rejects.toThrow();
    });
  });

  test("redirect to a private or loopback host is rejected under production rules", async () => {
    await withTempDir(async (dir) => {
      const copy = testCopy(dir, {
        allowPrivateHosts: false,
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
      });
      await expect(copy.store(1, "https://partner.example/file.pdf", "file.pdf", "download.pdf")).rejects.toThrow();
    });
  });

  test("production rules reject loopback hosts", async () => {
    await withTempDir(async (dir) => {
      await expect(
        testCopy(dir, { allowPrivateHosts: false }).store(1, `${baseUrl}/ok.pdf`, "file.pdf", "download.pdf"),
      ).rejects.toThrow();
    });
  });
});

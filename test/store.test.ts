import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store } from "../src/store";

describe("store", () => {
  let store: Store | undefined;
  let dir: string | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  function tempStore(): Store {
    dir = mkdtempSync(join(tmpdir(), "jdihn-ildis-store-"));
    store = openStore(join(dir, "mapping.sqlite"));
    return store;
  }

  test("records processed event and mapping", () => {
    const s = tempStore();
    s.markProcessed("evt-1", "ingested", "wrote ildis 99");
    expect(s.getProcessed("evt-1")).toEqual({ outcome: "ingested" });
    s.putMapping(10, 99, "peraturan.go.id", "origin-1");
    expect(s.getMappedIldisId(10)).toBe(99);
  });

  test("getProcessed returns null for unknown event", () => {
    const s = tempStore();
    expect(s.getProcessed("missing")).toBeNull();
  });

  test("getMappedIldisId returns null for unknown document", () => {
    const s = tempStore();
    expect(s.getMappedIldisId(404)).toBeNull();
  });

  test("putMapping upserts by jdihn document id", () => {
    const s = tempStore();
    s.putMapping(10, 99, "peraturan.go.id", "origin-1");
    s.putMapping(10, 100, "jdih.kemenkum.go.id", "origin-2");
    expect(s.getMappedIldisId(10)).toBe(100);
  });

  test("records filtered and failed outcomes", () => {
    const s = tempStore();
    s.markProcessed("evt-filtered", "filtered", "source not allowed");
    s.markProcessed("evt-failed", "failed", "missing document_type");
    expect(s.getProcessed("evt-filtered")).toEqual({ outcome: "filtered" });
    expect(s.getProcessed("evt-failed")).toEqual({ outcome: "failed" });
  });
});

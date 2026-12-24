import { afterEach, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { signBody, verifySignature } from "../src/hmac";
import type { IldisClient } from "../src/ildis";
import { openStore, type Store } from "../src/store";

const unusedIldis: IldisClient = {
  async findDocumentType() {
    throw new Error("ildis should not be called");
  },
  async findDocumentTypeById() {
    throw new Error("ildis should not be called");
  },
  async findByJenisNomorTahun() {
    throw new Error("ildis should not be called");
  },
  async insertDocument() {
    throw new Error("ildis should not be called");
  },
  async updateDocument() {
    throw new Error("ildis should not be called");
  },
  async upsertLampiran() {
    throw new Error("ildis should not be called");
  },
  async setAbstrakFilename() {
    throw new Error("ildis should not be called");
  },
};

describe("hmac", () => {
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
  });

  test("verifySignature accepts matching hmac", () => {
    const body = `{"event_id":"e1"}`;
    const header = signBody("secret", body);
    expect(verifySignature("secret", header, body)).toBe(true);
  });

  test("signBody uses sha256= plus lowercase hex", () => {
    const body = `{"event_id":"e1"}`;
    const header = signBody("secret", body);
    expect(header.startsWith("sha256=")).toBe(true);
    expect(header.slice("sha256=".length)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("verifySignature rejects missing header", () => {
    expect(verifySignature("secret", undefined, `{"event_id":"e1"}`)).toBe(false);
  });

  test("verifySignature rejects invalid signature", () => {
    const body = `{"event_id":"e1"}`;
    expect(verifySignature("secret", "sha256=deadbeef", body)).toBe(false);
  });

  test("verifySignature rejects when secret is empty", () => {
    const body = `{"event_id":"e1"}`;
    const header = signBody("", body);
    expect(verifySignature("", header, body)).toBe(false);
  });

  test("rejects unsigned webhook", async () => {
    const res = await createApp({ webhookSecret: "secret" }).request("/webhooks/jdihn", {
      method: "POST",
      body: `{"event_id":"e1"}`,
    });
    expect(res.status).toBe(401);
  });

  test("rejects webhook with invalid signature", async () => {
    const res = await createApp({ webhookSecret: "secret" }).request("/webhooks/jdihn", {
      method: "POST",
      headers: { "X-JDIHN-Signature": "sha256=deadbeef" },
      body: `{"event_id":"e1"}`,
    });
    expect(res.status).toBe(401);
  });

  test("signed webhook is accepted by ingest", async () => {
    store = openStore(":memory:");
    const body = JSON.stringify({
      event_id: "e1",
      action: "insert",
      source_name: "peraturan.go.id",
      document_id: 1,
      origin_key: "peraturan.go.id:1",
      document: { jenis: "Peraturan Menteri" },
    });
    const res = await createApp({
      webhookSecret: "secret",
      allowedSourceNames: [],
      store,
      ildis: unusedIldis,
    }).request("/webhooks/jdihn", {
      method: "POST",
      headers: { "X-JDIHN-Signature": signBody("secret", body) },
      body,
    });
    expect(res.status).toBe(200);
    expect(store.getProcessed("e1")).toEqual({ outcome: "filtered" });
  });
});

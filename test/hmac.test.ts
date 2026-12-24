import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { signBody, verifySignature } from "../src/hmac";

describe("hmac", () => {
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

  test("signed webhook returns 401 until ingest is implemented", async () => {
    const body = `{"event_id":"e1"}`;
    const res = await createApp({ webhookSecret: "secret" }).request("/webhooks/jdihn", {
      method: "POST",
      headers: { "X-JDIHN-Signature": signBody("secret", body) },
      body,
    });
    expect(res.status).toBe(401);
  });
});

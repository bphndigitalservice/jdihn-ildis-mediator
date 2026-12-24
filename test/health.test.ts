import { afterEach, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { openStore, type Store } from "../src/store";

describe("health", () => {
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
  });

  function healthApp(mappingStore: Store) {
    return createApp({
      webhookSecret: "secret",
      checkHealth: () => mappingStore.ping(),
      ingest: async () => {
        throw new Error("ingest should not be called");
      },
    });
  }

  test("returns ok when mapping db is reachable", async () => {
    store = openStore(":memory:");
    const res = await healthApp(store).request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("fails when mapping db is unreachable", async () => {
    store = openStore(":memory:");
    store.close();
    const res = await healthApp(store).request("/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });
});

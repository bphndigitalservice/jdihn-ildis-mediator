import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";

describe("health", () => {
  test("returns ok", async () => {
    const res = await createApp().request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

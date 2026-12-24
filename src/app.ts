import { Hono } from "hono";
import { loadConfig, type Config } from "./config";
import { verifySignature } from "./hmac";

export function createApp(overrides?: Partial<Config>): Hono {
  const config: Config = { ...loadConfig(), ...overrides };
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/webhooks/jdihn", async (c) => {
    const body = await c.req.text();
    const header = c.req.header("X-JDIHN-Signature");
    if (!verifySignature(config.webhookSecret, header, body)) {
      return c.body(null, 401);
    }

    // Ingest is added in a later task.
    return c.body(null, 401);
  });

  return app;
}

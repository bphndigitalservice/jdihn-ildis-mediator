import { Hono } from "hono";
import { verifySignature } from "./hmac";
import type { IngestOutcome } from "./ingest";
import type { ForwarderEvent } from "./types";

export type AppOptions = {
  webhookSecret: string;
  checkHealth: () => void;
  ingest: (event: ForwarderEvent) => Promise<IngestOutcome>;
};

export function createApp(options: AppOptions): Hono {
  const { webhookSecret, checkHealth, ingest } = options;
  const app = new Hono();

  app.get("/health", (c) => {
    try {
      checkHealth();
    } catch {
      return c.json({ ok: false }, 503);
    }
    return c.json({ ok: true });
  });

  app.post("/webhooks/jdihn", async (c) => {
    const body = await c.req.text();
    const header = c.req.header("X-JDIHN-Signature");
    if (!verifySignature(webhookSecret, header, body)) {
      return c.body(null, 401);
    }

    let eventId: string | undefined;
    try {
      const event = JSON.parse(body) as ForwarderEvent;
      if (typeof event.event_id === "string") {
        eventId = event.event_id;
      }
      const outcome = await ingest(event);
      return c.json({ outcome }, 200);
    } catch (error) {
      console.error("jdihn webhook ingest failed", {
        event_id: eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      if (error instanceof Error && error.stack !== undefined) {
        console.error(error.stack);
      }
      return c.body(null, 500);
    }
  });

  return app;
}

import { Hono } from "hono";
import { loadConfig, type Config } from "./config";
import { verifySignature } from "./hmac";
import type { IldisClient } from "./ildis";
import { defaultIngestFiles, ingestEvent, type IngestFiles } from "./ingest";
import { loadJenisMapper, type JenisMapper } from "./mapper";
import type { Store } from "./store";
import type { ForwarderEvent } from "./types";

export type AppOptions = Partial<Config> & {
  store?: Store;
  ildis?: IldisClient;
  files?: IngestFiles;
  mapper?: JenisMapper;
};

export function createApp(options?: AppOptions): Hono {
  const { store, ildis, files, mapper, ...overrides } = options ?? {};
  const config: Config = { ...loadConfig(), ...overrides };
  const app = new Hono();

  app.get("/health", (c) => {
    if (store !== undefined) {
      try {
        store.ping();
      } catch {
        return c.json({ ok: false }, 503);
      }
    }
    return c.json({ ok: true });
  });

  app.post("/webhooks/jdihn", async (c) => {
    const body = await c.req.text();
    const header = c.req.header("X-JDIHN-Signature");
    if (!verifySignature(config.webhookSecret, header, body)) {
      return c.body(null, 401);
    }

    let eventId: string | undefined;
    try {
      if (store === undefined || ildis === undefined) {
        throw new Error("ingest dependencies are not configured");
      }
      const event = JSON.parse(body) as ForwarderEvent;
      if (typeof event.event_id === "string") {
        eventId = event.event_id;
      }
      const outcome = await ingestEvent(event, {
        store,
        ildis,
        files: files ?? defaultIngestFiles,
        mapper: mapper ?? loadJenisMapper(config.mapperPath),
        config,
      });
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

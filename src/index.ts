import { createApp } from "./app";
import { assertProductionConfig, loadConfig } from "./config";
import { createDokumenCopy } from "./files";
import { createIldisClient } from "./ildis";
import { ingestEvent } from "./ingest";
import { createJenisResolution, loadJenisMapper } from "./mapper";
import { openStore } from "./store";

const config = loadConfig();

if (Bun.argv.includes("--healthcheck")) {
  await runHealthcheck(config.port);
} else {
  startServer();
}

function startServer(): void {
  try {
    assertProductionConfig(config);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  let mapper;
  try {
    mapper = loadJenisMapper(config.mapperPath);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const store = openStore(config.mappingDbPath);
  const ildis = createIldisClient(config);
  const copy = createDokumenCopy({
    dokumenDir: config.ildisDokumenDir,
    publicDomain: config.ildisPublicDomain,
    timeoutMs: config.downloadTimeoutMs,
    maxBytes: config.downloadMaxBytes,
  });
  const jenis = createJenisResolution({
    allowedJenis: config.allowedJenis,
    mapper,
    findDocumentTypeById: (id) => ildis.findDocumentTypeById(id),
  });
  const app = createApp({
    webhookSecret: config.webhookSecret,
    checkHealth: () => store.ping(),
    ingest: (event) => ingestEvent(event, { store, ildis, copy, jenis, allow: config }),
  });

  Bun.serve({
    port: config.port,
    fetch: app.fetch,
  });

  console.log(`Listening on http://localhost:${config.port}`);
}

async function runHealthcheck(port: number): Promise<void> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    process.exit(response.ok ? 0 : 1);
  } catch {
    process.exit(1);
  }
}

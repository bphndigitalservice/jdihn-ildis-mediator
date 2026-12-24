import { createApp } from "./app";
import { assertProductionConfig, loadConfig } from "./config";
import { createIldisClient } from "./ildis";
import { openStore } from "./store";

const config = loadConfig();
try {
  assertProductionConfig(config);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const store = openStore(config.mappingDbPath);
const ildis = createIldisClient(config);
const app = createApp({ ...config, store, ildis });

Bun.serve({
  port: config.port,
  fetch: app.fetch,
});

console.log(`Listening on http://localhost:${config.port}`);

import { createApp } from "./app";
import { loadConfig } from "./config";
import { createIldisClient } from "./ildis";
import { openStore } from "./store";

const config = loadConfig();
const store = openStore(config.mappingDbPath);
const ildis = createIldisClient(config);
const app = createApp({ ...config, store, ildis });

Bun.serve({
  port: config.port,
  fetch: app.fetch,
});

console.log(`Listening on http://localhost:${config.port}`);

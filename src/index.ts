import { createApp } from "./app";

const port = Number(process.env.PORT) || 8787;
const app = createApp();

Bun.serve({
  port,
  fetch: app.fetch,
});

console.log(`Listening on http://localhost:${port}`);

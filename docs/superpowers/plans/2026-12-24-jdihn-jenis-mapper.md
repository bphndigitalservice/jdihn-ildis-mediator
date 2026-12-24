# JDIHN jenis mapper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Map JDIHN `jenis` to ILDIS `document_type.id` through a mounted JSON file, using ILDIS seed IDs 25 and 16 as defaults.

**Architecture:** Load `mapper.json` from `MAPPER_PATH` at process start. Ingest looks up the webhook `jenis` in that map, then reads the live ILDIS `document_type` row by ID. Docker and the compiled binary both read the file from disk so production IDs can change without a rebuild.

**Tech Stack:** Bun, TypeScript, Hono, mysql2, Docker Compose

**Spec:** `docs/superpowers/specs/2026-12-24-jdihn-jenis-mapper-design.md`

## Global Constraints

- Default mapper entries: `"Peraturan Menteri"` → `ildis_id` 25, `"Peraturan Kementerian"` → `ildis_id` 16
- Mapper lookup is case-insensitive on JSON keys
- After mapping, resolve ILDIS with `SELECT id, name, singkatan FROM document_type WHERE id = ?`
- Write the live ILDIS `name` and `singkatan` onto the document row
- Missing map, invalid mapper file, or missing ILDIS row fails the event and leaves it unprocessed
- Production process refuses to start if the mapper cannot be loaded
- `ALLOWED_JENIS` remains the ingest filter
- `MAPPER_PATH` default is `./mapper.json` locally and `/config/mapper.json` in Docker
- Do not embed `mapper.json` in the AOT executable
- Compose mounts the mapper file read-only
- Do not create ILDIS `document_type` rows

## Review Focus

- Webhook `jenis` differs only by case from a mapper key: still maps to the configured ILDIS ID
- Mapper file is missing or not JSON: process does not start
- Mapped `ildis_id` is absent in ILDIS: ingest throws and does not mark the event processed
- `jenis` is allowed by `ALLOWED_JENIS` but absent from the mapper: ingest throws and does not mark the event processed
- Production ILDIS ID in the mounted file differs from the seed default: ingest uses the file ID, not 25 or 16

---

### Task 1: Load and resolve the mapper file

**Files:**
- Create: `src/mapper.ts`
- Create: `mapper.json`
- Test: `test/mapper.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `export type JenisMapper = { resolve(jenis: string | undefined): number | null }`
  - `export function loadJenisMapper(path: string): JenisMapper`
  - `loadJenisMapper` throws if the file is missing, unreadable, not a JSON object, or an entry lacks a positive integer `ildis_id`
  - `resolve` returns the mapped `ildis_id`, matching keys case-insensitively, or `null` when `jenis` is missing or unmapped

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadJenisMapper } from "../src/mapper";

describe("jenis mapper", () => {
  test("maps default seed jenis names case-insensitively", () => {
    const mapper = loadJenisMapper(join(import.meta.dir, "..", "mapper.json"));
    expect(mapper.resolve("Peraturan Menteri")).toBe(25);
    expect(mapper.resolve("peraturan menteri")).toBe(25);
    expect(mapper.resolve("Peraturan Kementerian")).toBe(16);
  });

  test("returns null for an unmapped jenis", () => {
    const mapper = loadJenisMapper(join(import.meta.dir, "..", "mapper.json"));
    expect(mapper.resolve("Undang-Undang")).toBeNull();
    expect(mapper.resolve(undefined)).toBeNull();
  });

  test("uses ildis_id from the file rather than seed defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "mapper-"));
    const path = join(dir, "mapper.json");
    writeFileSync(path, JSON.stringify({ "Peraturan Menteri": { ildis_id: 99 } }));
    expect(loadJenisMapper(path).resolve("Peraturan Menteri")).toBe(99);
  });

  test("throws when the mapper file is missing", () => {
    expect(() => loadJenisMapper("/tmp/does-not-exist-mapper.json")).toThrow();
  });

  test("throws when the mapper file is not JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "mapper-"));
    const path = join(dir, "mapper.json");
    writeFileSync(path, "not-json");
    expect(() => loadJenisMapper(path)).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test test/mapper.test.ts`
Expected: FAIL because `src/mapper.ts` and `mapper.json` do not exist

- [ ] **Step 3: Implement `loadJenisMapper` and default `mapper.json`**

Create `mapper.json` with the spec defaults. Implement `loadJenisMapper(path: string): JenisMapper` in `src/mapper.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test test/mapper.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/mapper.ts mapper.json test/mapper.test.ts
git commit -m "feat: load JDIHN jenis mapper from JSON"
```

---

### Task 2: Look up ILDIS document types by ID

**Files:**
- Modify: `src/ildis.ts`
- Test: `test/ildis.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `IldisClient.findDocumentTypeById(id: number): Promise<{ id: number; name: string; singkatan: string } | null>`
  - Query: `SELECT id, name, singkatan FROM document_type WHERE id = ? LIMIT 1`
  - Keep `findDocumentType(jenis: string)` until Task 3 switches ingest off it

- [ ] **Step 1: Write the failing test**

Add to `test/ildis.test.ts`:

```ts
test("resolves document type by id", async () => {
  const { query, calls } = recordingQuery(() => [
    { id: 25, name: "PERATURAN MENTERI", singkatan: "PERMEN" },
  ]);
  const client = createIldisClientFromQuery(query);

  await expect(client.findDocumentTypeById(25)).resolves.toEqual({
    id: 25,
    name: "PERATURAN MENTERI",
    singkatan: "PERMEN",
  });
  expect(calls[0]?.sql).toContain("?");
  expect(calls[0]?.params).toEqual([25]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test test/ildis.test.ts`
Expected: FAIL because `findDocumentTypeById` is not defined

- [ ] **Step 3: Implement `findDocumentTypeById` on `IldisClient`**

Add the method to the type and to `createIldisClientFromQuery`. Return `null` when no row exists.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test test/ildis.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ildis.ts test/ildis.test.ts
git commit -m "feat: look up ILDIS document types by id"
```

---

### Task 3: Resolve ingest types through the mapper

**Files:**
- Modify: `src/ingest.ts`
- Modify: `src/app.ts`
- Modify: `src/config.ts`
- Modify: `test/ingest.test.ts`
- Modify: `test/config.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Consumes:
  - `JenisMapper.resolve(jenis: string | undefined): number | null`
  - `IldisClient.findDocumentTypeById(id: number)`
- Produces:
  - `Config.mapperPath: string` from `MAPPER_PATH`, default `./mapper.json`
  - `IngestDeps.mapper: JenisMapper`
  - Ingest flow: `shouldIngest` → `mapper.resolve(event.document.jenis)` → `findDocumentTypeById` → `mapDocument`
  - Unmapped jenis throws `missing mapper entry for jenis ${jenis}`
  - Missing ILDIS row throws `missing document_type for id ${id}`
  - Production start loads the mapper and exits non-zero if load throws

- [ ] **Step 1: Write the failing tests**

In `test/config.test.ts`, assert `loadConfig({}).mapperPath === "./mapper.json"` and `loadConfig({ MAPPER_PATH: "/config/mapper.json" }).mapperPath === "/config/mapper.json"`.

In `test/ingest.test.ts`, change the memory ILDIS helper to implement `findDocumentTypeById`, pass a mapper into ingest deps, and add:

```ts
test("maps Peraturan Menteri through mapper id 25", async () => {
  // allowed event with jenis "Peraturan Menteri"
  // mapper.resolve returns 25
  // ILDIS type 25 is { id: 25, name: "PERATURAN MENTERI", singkatan: "PERMEN" }
  // inserted row has dokumen_type_id 25, jenis_peraturan "PERATURAN MENTERI", singkatan_jenis "PERMEN"
});

test("unmapped jenis throws and does not mark processed", async () => {
  // ALLOWED_JENIS includes the jenis, mapper.resolve returns null
  // ingestEvent throws, store.getProcessed(event_id) is null
});

test("missing ILDIS id throws and does not mark processed", async () => {
  // mapper returns 25, findDocumentTypeById returns null
  // ingestEvent throws, store.getProcessed(event_id) is null
});
```

Keep existing ingest tests passing by supplying a mapper that maps `"Peraturan Menteri"` to the memory type id they already use.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test test/config.test.ts test/ingest.test.ts`
Expected: FAIL because `mapperPath` and mapper-based ingest are missing

- [ ] **Step 3: Wire mapper path, ingest lookup, and production load**

Add `mapperPath` to `Config`. Add `mapper` to `IngestDeps` and `createApp` options. Change ingest to resolve jenis through the mapper and `findDocumentTypeById`. In `src/index.ts`, load the mapper before `Bun.serve` and exit 1 on failure. Healthcheck must still skip mapper load.

- [ ] **Step 4: Run the full suite**

Run: `bun test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ingest.ts src/app.ts src/config.ts src/index.ts test/ingest.test.ts test/config.test.ts
git commit -m "feat: ingest JDIHN jenis through the mapper file"
```

---

### Task 4: Mount the mapper for the binary and Docker

**Files:**
- Modify: `Dockerfile`
- Modify: `docker-compose.yml`
- Modify: `.env.example`
- Modify: `.dockerignore`
- Modify: `README.md`

**Interfaces:**
- Consumes: `MAPPER_PATH`, `mapper.json`
- Produces:
  - Image env `MAPPER_PATH=/config/mapper.json`
  - Compose mount `./mapper.json:/config/mapper.json:ro`
  - `.env.example` documents `MAPPER_PATH=./mapper.json`
  - `.dockerignore` does not exclude `mapper.json` from the build context; the runtime image still does not copy it in
  - README explains seed defaults 25 and 16 and that production IDs are edited in the mounted file

- [ ] **Step 1: Write the failing check**

Run: `ILDIS_DOKUMEN_DIR=/tmp/ildis-dokumen docker compose config`
Expected: the rendered Compose file does not yet mount `/config/mapper.json`

If Docker is unavailable, inspect `docker-compose.yml` and confirm the mapper volume is absent.

- [ ] **Step 2: Mount mapper.json and document MAPPER_PATH**

Set Docker `MAPPER_PATH=/config/mapper.json`. Add the read-only Compose volume. Document binary use: place `mapper.json` next to the working directory or set `MAPPER_PATH`. Keep the compiled binary reading the file from disk.

- [ ] **Step 3: Verify Compose config and tests**

Run: `ILDIS_DOKUMEN_DIR=/tmp/ildis-dokumen docker compose config`
Expected: volume maps `mapper.json` to `/config/mapper.json` read-only, and `MAPPER_PATH` is `/config/mapper.json`

Run: `bun test`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add Dockerfile docker-compose.yml .env.example .dockerignore README.md mapper.json
git commit -m "feat: mount jenis mapper into the binary and Docker"
```

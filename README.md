# JDIHN ILDIS Forwarder

Hono + Bun service that receives signed JDIHN sync-push webhooks and writes matching published peraturan into JDIH Kemenkum (ILDIS). ILDIS application code is not changed. The forwarder talks to ILDIS only through MySQL and the `common/dokumen` directory.

## Run

```bash
bun install
cp .env.example .env
# edit .env
bun run src/index.ts
```

Bun loads `.env` automatically. The process listens on `PORT` (default `8787`).

## Compile (AOT)

```bash
bun run compile
./dist/jdihn-ildis-forwarder
```

`bun compile` type-checks the program and writes a standalone executable. The compiled binary loads `.env` from the working directory. `bun compile` only targets the platform it runs on.

The binary reads `mapper.json` from disk. Place `mapper.json` in the working directory, or set `MAPPER_PATH` to the file. The JSON is not embedded in the executable.

## Docker

The image builds that AOT executable, then runs it on distroless as uid `10001` with a read-only root filesystem.

```bash
cp .env.example .env
# edit .env
# ILDIS_DOKUMEN_DIR must be the host path of ILDIS common/dokumen
# If MySQL runs on the host, set ILDIS_DB_HOST=host.docker.internal
docker compose up --build
```

Compose mounts `ILDIS_DOKUMEN_DIR` from the host, keeps the mapping SQLite file in the `mapping-data` volume, and mounts `./mapper.json` read-only at `/config/mapper.json`. The container user is uid `10001`; that user must be able to write the dokumen directory. Secrets can be supplied as `WEBHOOK_SECRET` / `ILDIS_DB_PASSWORD` or as files through `WEBHOOK_SECRET_FILE` / `ILDIS_DB_PASSWORD_FILE`. The image sets `MAPPER_PATH=/config/mapper.json` and does not copy the mapper into the executable.

- `GET /health` — process is up. When the mapping store is open, health also runs `SELECT 1` on SQLite and returns 503 if the mapping DB is unreachable.
- `POST /webhooks/jdihn` — HMAC-SHA256 of the raw body in `X-JDIHN-Signature` (`sha256=<hex>`), using `WEBHOOK_SECRET` (same value as the hub `FORWARDER_WEBHOOK_SECRET`). `WEBHOOK_SECRET` is required; the production process refuses to start when it is empty.

## Configuration

Copy `.env.example` and fill in real values. Do not commit `.env`.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP listen port. Default `8787`. |
| `WEBHOOK_SECRET` / `WEBHOOK_SECRET_FILE` | Shared HMAC secret with the hub. Required and must be non-empty. A file path is preferred in containers. |
| `ALLOWED_SOURCE_NAMES` | Comma-separated Integration Project `source_name` values. |
| `ALLOWED_JENIS` | Comma-separated mapped `jenis` values, case-insensitive. Default `Peraturan Menteri`. |
| `ALLOWED_INSTITUTION_IDS` | Comma-separated JDIHN `institution_id` values. |
| `ALLOWED_EXTERNAL_INSTITUTION_IDS` | Comma-separated partner `external_institution_id` values. |
| `MAPPING_DB_PATH` | SQLite file for processed events and JDIHN → ILDIS id mapping. |
| `MAPPER_PATH` | JSON file that maps JDIHN `jenis` to ILDIS `document_type.id`. Default `./mapper.json` locally and `/config/mapper.json` in Docker. |
| `ILDIS_DB_HOST` / `ILDIS_DB_PORT` / `ILDIS_DB_USER` / `ILDIS_DB_PASSWORD` / `ILDIS_DB_PASSWORD_FILE` / `ILDIS_DB_NAME` | ILDIS MySQL connection. Default port `3306`. A password file is preferred in containers. |
| `ILDIS_DOKUMEN_DIR` | Writable ILDIS `common/dokumen` directory. Production is typically `/mnt/data/ildis/common/dokumen`. |
| `ILDIS_PUBLIC_DOMAIN` | Public origin used in lampiran URLs, for example `https://jdih.kemenkum.go.id`. |

Empty `ALLOWED_SOURCE_NAMES`, or both institution lists empty, means ingest nothing. Those events are acknowledged as filtered and ILDIS is left unchanged.

`ALLOWED_JENIS` remains the ingest filter. After a jenis is allowed, the mapper translates it to an ILDIS `document_type.id`. Default `mapper.json` uses ILDIS seed IDs: Peraturan Menteri → `25`, Peraturan Kementerian → `16`. Lookup is case-insensitive. If production ILDIS IDs differ from the seed, edit the mounted `mapper.json`; do not rebuild the binary. The forwarder then reads the live ILDIS `name` and `singkatan` for that ID. A missing mapper entry or missing ILDIS row fails the event and leaves it unprocessed. The production process refuses to start if the mapper file cannot be loaded.

Download timeout and size cap are code defaults, not env-parsed: 15000 ms and 50 MiB. A PDF download must start with `%PDF`. Stored PDF and abstrak filenames always end with `.pdf` so ILDIS `SafeDownload` can serve them.

Partner file URLs must be `http:` or `https:`. Production downloads reject loopback, link-local, and RFC1918 hosts, and each redirect hop is re-validated.

## TEU on the public peraturan page

v1 writes `teuBadan` to `document.teu` as specified. The public peraturan view reads T.E.U Badan from `data_pengarang`, which this service does not populate.

## ILDIS permissions

The forwarder process needs:

- Network access to ILDIS MySQL.
- MySQL rights to `SELECT` on `document_type`, and `SELECT`, `INSERT`, and `UPDATE` on `document` and `data_lampiran`.
- Write access to `ILDIS_DOKUMEN_DIR` so PDF and abstrak files can be stored.
- Write access to the directory that holds `MAPPING_DB_PATH`.

The forwarder does not create `document_type` rows, unpublish documents, or delete ILDIS rows.

## Tests

```bash
bun test
```

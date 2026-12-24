# JDIHN ILDIS Mediator

Hono + Bun service that receives signed JDIHN sync-push webhooks and writes matching published peraturan into JDIH Kemenkum (ILDIS). ILDIS application code is not changed. The mediator talks to ILDIS only through MySQL and the `common/dokumen` directory.

## Run

```bash
bun install
cp .env.example .env
# edit .env
bun run src/index.ts
```

Bun loads `.env` automatically. The process listens on `PORT` (default `8787`).

## Deploy

Both production shapes need the same ILDIS access, a non-empty `WEBHOOK_SECRET`, a readable `mapper.json`, and a writable mapping SQLite path plus `ILDIS_DOKUMEN_DIR`. Point the JDIHN hub webhook at `POST /webhooks/jdihn` with the same HMAC secret as `FORWARDER_WEBHOOK_SECRET`. After `mapper.json` changes, restart the process so it reloads the file.

Confirm the process is up:

```bash
curl -fsS http://127.0.0.1:8787/health
```

`GET /health` returns ok when the process is listening. When the mapping store is open, health also runs `SELECT 1` on SQLite and returns 503 if the mapping DB is unreachable.

`POST /webhooks/jdihn` expects HMAC-SHA256 of the raw body in `X-JDIHN-Signature` (`sha256=<hex>`). The production process refuses to start when `WEBHOOK_SECRET` is empty or when the mapper file cannot be loaded.

### Binary

Compile on the same OS and CPU architecture that will run the service. Bun 1.5.0 is required on the build machine. The target host runs the compiled executable with `mapper.json` and `.env`.

```bash
bun install
bun run compile
```

That writes `dist/jdihn-ildis-mediator`. Copy these files onto the host, keeping them in one working directory:

- `jdihn-ildis-mediator` (from `dist/jdihn-ildis-mediator`)
- `mapper.json`
- `.env` created from `.env.example`

Edit `.env` with production values. Set `MAPPING_DB_PATH` to a writable SQLite file, `MAPPER_PATH=./mapper.json`, and `ILDIS_DOKUMEN_DIR` to the host ILDIS `common/dokumen` directory. If production ILDIS `document_type` IDs differ from the seed defaults, edit `mapper.json` before start.

The process user must be able to write `MAPPING_DB_PATH` and `ILDIS_DOKUMEN_DIR`, and must be able to reach ILDIS MySQL. Start from that working directory so the binary can load `.env`:

```bash
chmod 755 ./jdihn-ildis-mediator
./jdihn-ildis-mediator
```

A systemd unit can keep it running:

```ini
[Unit]
Description=JDIHN ILDIS Mediator
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/jdihn-ildis-mediator
ExecStart=/opt/jdihn-ildis-mediator/jdihn-ildis-mediator
Restart=on-failure
User=mediator
Group=mediator

[Install]
WantedBy=multi-user.target
```

Give `mediator` write access to the mapping SQLite directory and to `ILDIS_DOKUMEN_DIR`. Check the binary with `./jdihn-ildis-mediator --healthcheck` after it is listening.

### Docker

The image builds the AOT executable, then runs it on distroless as uid `10001` with a read-only root filesystem.

```bash
cp .env.example .env
# edit .env
# ILDIS_DOKUMEN_DIR must be the host path of ILDIS common/dokumen
# If MySQL runs on the host, set ILDIS_DB_HOST=host.docker.internal
docker compose up --build -d
```

Compose mounts `ILDIS_DOKUMEN_DIR` from the host, keeps the mapping SQLite file in the `mapping-data` volume, and mounts `./mapper.json` read-only at `/config/mapper.json`. The image sets `MAPPER_PATH=/config/mapper.json`. `mapper.json` stays on the host; edit it there and restart the container.

Uid `10001` must be able to write the host dokumen directory. Secrets can be supplied as `WEBHOOK_SECRET` / `ILDIS_DB_PASSWORD` in `.env`. File-based secrets need `WEBHOOK_SECRET_FILE` / `ILDIS_DB_PASSWORD_FILE` plus extra Compose mounts for those files.

Useful commands:

```bash
docker compose ps
docker compose logs -f mediator
docker compose restart mediator
curl -fsS http://127.0.0.1:8787/health
```

Compose publishes `PORT` (default `8787`) on the host.

To build and push a versioned image to the private registry:

```bash
export DOCKER_REGISTRY_USERNAME=...
export DOCKER_REGISTRY_PASSWORD=...
./scripts/container-build.sh --version 1.0.0
```

The default platform is `linux/amd64`. The script pushes `container-registry.bphn.go.id/internal-bphn/jdihn-ildis-mediator` with tags `1.0.0`, `1.0`, `1`, and `latest`.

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

`ALLOWED_JENIS` remains the ingest filter. After a jenis is allowed, the mapper translates it to an ILDIS `document_type.id`. Default `mapper.json` uses ILDIS seed IDs: Peraturan Menteri → `25`, Peraturan Kementerian → `16`. Lookup is case-insensitive. If production ILDIS IDs differ from the seed, edit the mounted `mapper.json`; do not rebuild the binary. The mediator then reads the live ILDIS `name` and `singkatan` for that ID. A missing mapper entry or missing ILDIS row fails the event and leaves it unprocessed. The production process refuses to start if the mapper file cannot be loaded.

Download timeout and size cap are code defaults, not env-parsed: 15000 ms and 50 MiB. A PDF download must start with `%PDF`. Stored PDF and abstrak filenames always end with `.pdf` so ILDIS `SafeDownload` can serve them.

Partner file URLs must be `http:` or `https:`. Production downloads reject loopback, link-local, and RFC1918 hosts, and each redirect hop is re-validated.

## TEU on the public peraturan page

v1 writes `teuBadan` to `document.teu` as specified. The public peraturan view reads T.E.U Badan from `data_pengarang`, which this service does not populate.

## ILDIS permissions

The mediator process needs:

- Network access to ILDIS MySQL.
- MySQL rights to `SELECT` on `document_type`, and `SELECT`, `INSERT`, and `UPDATE` on `document` and `data_lampiran`.
- Write access to `ILDIS_DOKUMEN_DIR` so PDF and abstrak files can be stored.
- Write access to the directory that holds `MAPPING_DB_PATH`.

The mediator does not create `document_type` rows, unpublish documents, or delete ILDIS rows.

## Tests

```bash
bun test
```

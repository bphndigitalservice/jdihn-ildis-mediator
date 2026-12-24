# JDIHN ILDIS Mediator

The mediator sits between **JDIHN** and **JDIH Kemenkum (ILDIS)**. JDIHN pushes signed peraturan events. The mediator decides which events belong to this institution, translates JDIHN `jenis` into a live ILDIS `document_type`, and writes the matching published peraturan, lampiran, and abstrak. ILDIS application code is not changed. The mediator talks to ILDIS only through MySQL and the `common/dokumen` directory.

Domain terms are defined in [GLOSSARY.md](GLOSSARY.md).

## Motive

JDIHN is the national legal-document hub. ILDIS is the public JDIH site for Kemenkum. Those two systems do not share document-type IDs, file layout, or write APIs.

Without this service, operators would either change ILDIS to speak JDIHN, or copy peraturan by hand. Both options couple the public site to hub identifiers and make production type IDs a rebuild problem.

The mediator exists so that:

- ILDIS stays the system of record for published peraturan. The mediator never creates `document_type` rows, unpublishes documents, or deletes ILDIS rows.
- JDIHN stays the source of incoming events. The mediator only accepts signed `POST /webhooks/jdihn` payloads.
- Operators can change which sources, institutions, and jenis are ingested, and which ILDIS type IDs those jenis map to, without rebuilding the binary.
- A retried or duplicated hub event does not create a second ILDIS peraturan for the same JDIHN document.

## Role

```mermaid
flowchart LR
  JDIHN["JDIHN\nlegal-document hub"]
  Mediator["Mediator\nHono + Bun"]
  Mapping["Mapping SQLite\nprocessed events\nJDIHN id → ILDIS id"]
  Mapper["mapper.json\njenis → document_type.id"]
  ILDISDB["ILDIS MySQL\ndocument_type\ndocument\ndata_lampiran"]
  Dokumen["ILDIS common/dokumen\nPDF + abstrak"]
  Public["JDIH Kemenkum\npublic peraturan pages"]

  JDIHN -->|"HMAC-signed webhook"| Mediator
  Mediator --> Mapping
  Mediator --> Mapper
  Mediator -->|"SELECT type by id\nINSERT/UPDATE peraturan"| ILDISDB
  Mediator -->|"store PDF"| Dokumen
  ILDISDB --> Public
  Dokumen --> Public
```

| System | Owns | Talks to the mediator by |
|---|---|---|
| JDIHN | Incoming peraturan events | `POST /webhooks/jdihn` with `X-JDIHN-Signature` |
| Mediator | Allow lists, jenis mapping, idempotency, ILDIS writes | HTTP in; MySQL, filesystem, and SQLite out |
| ILDIS | Published peraturan, lampiran, abstrak, public URLs | MySQL and `ILDIS_DOKUMEN_DIR` |

The mediator is not a general JDIHN replica. Empty source or institution allow lists mean ingest nothing. A jenis that is not on `ALLOWED_JENIS` is acknowledged as filtered and ILDIS is left unchanged.

## How an event is handled

```mermaid
sequenceDiagram
  participant JDIHN
  participant Mediator
  participant SQLite as Mapping SQLite
  participant Mapper as mapper.json
  participant ILDIS as ILDIS MySQL
  participant Files as common/dokumen

  JDIHN->>Mediator: POST /webhooks/jdihn
  Mediator->>Mediator: Verify HMAC-SHA256 of raw body
  alt bad or missing signature
    Mediator-->>JDIHN: 401
  else signed
    Mediator->>SQLite: Has this event_id already been processed?
    alt duplicate
      Mediator-->>JDIHN: 200 duplicate
    else new event
      Mediator->>Mediator: Filter source and institution
      alt filtered
        Mediator->>SQLite: Mark filtered
        Mediator-->>JDIHN: 200 filtered
      else allowed source and institution
        Mediator->>Mapper: Resolve allowed jenis to ILDIS type id
        Mediator->>ILDIS: SELECT live name and singkatan by id
        alt missing mapper entry or missing ILDIS type
          Mediator-->>JDIHN: 500, event left unprocessed
        else resolved
          Mediator->>ILDIS: Update mapped row, or match jenis+nomor+tahun, or insert
          opt usable PDF URL
            Mediator->>Files: Download PDF and store dokumen
            Mediator->>ILDIS: Upsert lampiran
          end
          opt usable abstrak URL
            Mediator->>Files: Download abstrak PDF
            Mediator->>ILDIS: Set document.abstrak
          end
          Mediator->>SQLite: Record mapping and mark ingested
          Mediator-->>JDIHN: 200 ingested
        end
      end
    end
  end
```

Decision order:

1. Reject unsigned or badly signed requests with `401`. Do not parse ingest.
2. If `event_id` is already in the mapping store, return `duplicate` and leave ILDIS unchanged.
3. If `source_name` is not allowed, or the institution is not allowed, mark `filtered`.
4. If `jenis` is missing or not on `ALLOWED_JENIS`, mark `filtered`. Allow-list compare is case-insensitive and does not trim.
5. Translate the allowed jenis through `mapper.json`. Mapper lookup is case-insensitive and trims. A missing entry fails the event.
6. Read the live ILDIS `document_type` row for that id. A missing row fails the event.
7. Write the published ILDIS peraturan:
   - existing JDIHN `document_id` mapping → update that ILDIS id
   - otherwise match `jenis_peraturan` + `nomor_peraturan` + `tahun_terbit` and use the lowest id
   - otherwise insert
8. Copy usable PDF and abstrak URLs into `common/dokumen`, then record lampiran / abstrak.
9. Store the JDIHN → ILDIS mapping and mark the event `ingested`.

A failed ingest returns `500` and does **not** mark the event processed, so JDIHN can retry. Concurrent events for the same `event_id` or `document_id` are serialized.

`GET /health` only checks that the mapping SQLite store answers `SELECT 1`. It does not check ILDIS MySQL or the dokumen directory.

## What the mediator writes

For an ingested peraturan the mediator writes:

- `document` with `tipe_dokumen = 1` and `is_publish = 1`
- live ILDIS `jenis_peraturan`, `singkatan_jenis`, and `dokumen_type_id`
- a slug from live singkatan, nomor, and tahun, capped at 60 characters
- lampiran pointing at `{ILDIS_PUBLIC_DOMAIN}/common/dokumen/{ildisId}-{name}.pdf`
- `document.abstrak` when an abstrak PDF was stored

Download timeout and size cap are code defaults: 15000 ms and 50 MiB. A download must start with `%PDF`. Stored names always end with `.pdf` so ILDIS `SafeDownload` can serve them. Partner URLs must be `http:` or `https:`. Production downloads reject loopback, link-local, and RFC1918 hosts, and each redirect hop is re-validated.

v1 writes `teuBadan` to `document.teu`. The public peraturan view reads T.E.U Badan from `data_pengarang`, which this service does not populate.

## Runbook

### Prerequisites

The process needs all of the following before it can ingest:

- A non-empty `WEBHOOK_SECRET` shared with JDIHN
- A readable `mapper.json`
- A writable `MAPPING_DB_PATH` directory
- Network access to ILDIS MySQL
- MySQL rights: `SELECT` on `document_type`; `SELECT`, `INSERT`, and `UPDATE` on `document` and `data_lampiran`
- Write access to `ILDIS_DOKUMEN_DIR` (production is typically `/mnt/data/ildis/common/dokumen`)
- Non-empty `ALLOWED_SOURCE_NAMES`, and at least one of `ALLOWED_INSTITUTION_IDS` or `ALLOWED_EXTERNAL_INSTITUTION_IDS`

The production process refuses to start when `WEBHOOK_SECRET` is empty or when the mapper file cannot be loaded.

### Local run

```bash
bun install
cp .env.example .env
# edit .env
bun run src/index.ts
```

Bun loads `.env` automatically. The process listens on `PORT` (default `8787`).

Confirm it is up:

```bash
curl -fsS http://127.0.0.1:8787/health
```

Point a local JDIHN sender at `http://127.0.0.1:8787/webhooks/jdihn`. The request body must be signed:

```text
X-JDIHN-Signature: sha256=<lowercase hex HMAC-SHA256 of the raw body>
```

### Wire JDIHN

1. Set the hub webhook URL to `https://<mediator-host>/webhooks/jdihn`.
2. Set the hub HMAC secret to the same value as mediator `WEBHOOK_SECRET`.
3. Confirm the hub sends `source_name`, `institution_id` or `external_institution_id`, `document.jenis`, `document.noPeraturan`, and `document.tahun_pengundangan`.
4. Send one allowed test event and check:
   - mediator returns `{"outcome":"ingested"}`
   - ILDIS has a published `document` row
   - mapping SQLite has the JDIHN `document_id`
   - PDF, if present, exists under `ILDIS_DOKUMEN_DIR`

### Change which peraturan are ingested

Edit `.env` (or Compose env) and restart:

- `ALLOWED_SOURCE_NAMES`
- `ALLOWED_INSTITUTION_IDS`
- `ALLOWED_EXTERNAL_INSTITUTION_IDS`
- `ALLOWED_JENIS`

Empty source names, or both institution lists empty, filters every event.

### Change jenis → ILDIS type IDs

Default `mapper.json`:

```json
{
  "Peraturan Menteri": { "ildis_id": 25 },
  "Peraturan Kementerian": { "ildis_id": 16 }
}
```

If production ILDIS `document_type.id` values differ from the seed, edit `mapper.json`. Do not rebuild the binary. Restart the process after the edit so it reloads the file.

A jenis that is allowed but missing from the mapper fails with `500` and stays unprocessed. Add the mapper entry, then let JDIHN retry.

### Binary deploy

The production binary is named `jim`. Compile on the same OS and CPU architecture that will run the service. Bun 1.5.0 is required on the build machine.

```bash
bun install
bun run compile
```

That writes `dist/jim`. For a Linux x64 host from another machine:

```bash
bun run compile:linux-x64
```

That writes `dist/jim-linux-x64`. GitHub Releases attach the same file. Host install uses the files in `deploy/`:

| File | Role |
|---|---|
| `deploy/jim.service` | systemd unit. Runs `/opt/jim/jim` as user `jim`. |
| `deploy/jim.sysusers` | Creates the `jim` system user. |
| `deploy/jim.tmpfiles` | Creates `/opt/jim` and `/var/lib/jim`. |
| `deploy/install.sh` | Installs the binary, mapper, env file, and unit from a checkout. |
| `deploy/install-ubuntu.sh` | Ubuntu one-line install. Downloads the release binary; no clone required. |

On Ubuntu x86_64, install from the GitHub Release without cloning this repository:

```bash
curl -fsSL https://raw.githubusercontent.com/bphndigitalservice/jdihn-ildis-mediator/main/deploy/install-ubuntu.sh | sudo bash
```

That runs `deploy/install-ubuntu.sh`. It downloads `jim-linux-x64` from the latest release, installs `/opt/jim/jim`, and enables `jim.service`. Pin a version with `JIM_VERSION=1.0.0`.

On a host that already has a checkout containing `dist/jim`:

```bash
sudo ./deploy/install.sh
```

The installer writes:

- `/opt/jim/jim`
- `/opt/jim/mapper.json`
- `/opt/jim/.env` from `.env.example` if `.env` is not already present
- `/etc/systemd/system/jim.service`

Edit `/opt/jim/.env` before ingest. Production paths for the unit:

```bash
MAPPING_DB_PATH=/var/lib/jim/mapping.sqlite
MAPPER_PATH=/opt/jim/mapper.json
ILDIS_DOKUMEN_DIR=/mnt/data/ildis/common/dokumen
```

Give `jim` write access to `/var/lib/jim` and to `ILDIS_DOKUMEN_DIR`. If the dokumen directory is not `/mnt/data/ildis/common/dokumen`, add that path to `ReadWritePaths` in `deploy/jim.service` before install, or edit `/etc/systemd/system/jim.service` and run `systemctl daemon-reload`.

```bash
sudo systemctl status jim.service
sudo journalctl -u jim.service -f
curl -fsS http://127.0.0.1:8787/health
/opt/jim/jim --healthcheck
```

Manual start from a working directory that contains `jim`, `mapper.json`, and `.env`:

```bash
chmod 755 ./jim
./jim
./jim --healthcheck
```

### Docker deploy

The image builds the AOT executable, then runs it on distroless as uid `10001` with a read-only root filesystem.

```bash
cp .env.example .env
# edit .env
# ILDIS_DOKUMEN_DIR must be the host path of ILDIS common/dokumen
# If MySQL runs on the host, set ILDIS_DB_HOST=host.docker.internal
docker compose up --build -d
```

Compose mounts `ILDIS_DOKUMEN_DIR` from the host, keeps mapping SQLite in the `mapping-data` volume, and mounts `./mapper.json` read-only at `/config/mapper.json`. Uid `10001` must be able to write the host dokumen directory. The Compose runtime is read-only, drops all capabilities, sets `no-new-privileges`, and caps the process at 512 MiB, 0.50 CPU, and 256 PIDs. Prefer `WEBHOOK_SECRET_FILE` and `ILDIS_DB_PASSWORD_FILE` over plaintext secrets in `.env`.

```bash
docker compose ps
docker compose logs -f mediator
docker compose restart mediator
curl -fsS http://127.0.0.1:8787/health
```

To build and push a versioned image:

```bash
export DOCKER_REGISTRY_USERNAME=...
export DOCKER_REGISTRY_PASSWORD=...
./scripts/container-build.sh --version 1.0.0
```

The default platform is `linux/amd64`. The script pushes `container-registry.bphn.go.id/internal-bphn/jdihn-ildis-mediator` with tags `1.0.0`, `1.0`, `1`, and `latest`.

### GitHub Actions release

`.github/workflows/ci.yml` runs `bun test` on pull requests and pushes to `main`.

`.github/workflows/release.yml` runs on `main`, on `v*.*.*` tags, and on manual dispatch. It computes the next semantic version from conventional commits (`fix` → patch, `feat` → minor, `feat!` or `BREAKING CHANGE` → major). The first release is `1.0.0`. Chore-only commits do not create a release.

Each release:

- tags `vX.Y.Z`
- publishes `dist/jim-linux-x64` and `deploy/install-ubuntu.sh` on the GitHub Release
- pushes `ghcr.io/bphndigitalservice/jdihn-ildis-mediator` with tags `X.Y.Z`, `X.Y`, `X`, and `latest`

The workflow uses `GITHUB_TOKEN`. The repository Actions settings must allow read and write permissions, and package writes to GHCR.

```bash
docker pull ghcr.io/bphndigitalservice/jdihn-ildis-mediator:1.0.0
```

Scan a local image before release:

```bash
docker build -t jdihn-ildis-mediator:1.0.0 .
./scripts/container-scan.sh jdihn-ildis-mediator:1.0.0
```

The scan script uses `trivy` or `grype` and fails on HIGH or CRITICAL findings.

### Health, logs, and outcomes

| Check | Meaning |
|---|---|
| `GET /health` → `{"ok":true}` | Process is listening and mapping SQLite answers `SELECT 1` |
| `GET /health` → `503` | Mapping SQLite is unreachable |
| webhook `401` | Missing or invalid `X-JDIHN-Signature` |
| webhook `200` `ingested` | ILDIS peraturan written and event marked processed |
| webhook `200` `filtered` | Event acknowledged; ILDIS unchanged |
| webhook `200` `duplicate` | `event_id` already processed |
| webhook `500` | Ingest failed; event left unprocessed; see process logs |

Failed ingest logs `jdihn webhook ingest failed` with `event_id` and the error message.

### Common failures

| Symptom | Likely cause | What to do |
|---|---|---|
| Process exits immediately | Empty `WEBHOOK_SECRET` or unreadable `mapper.json` | Fix the secret or mapper path, then start again |
| Every event is `filtered` | Empty allow lists, or source/institution/jenis not allowed | Fill the allow lists and restart |
| `500` `missing mapper entry for jenis …` | Allowed jenis is absent from `mapper.json` | Add the entry, restart, let JDIHN retry |
| `500` `missing document_type for id …` | Mapper points at an ILDIS id that does not exist | Correct `ildis_id` to the live production row |
| `500` `download is not a PDF` | Partner URL did not return a PDF | Fix the source URL; the event stays unprocessed |
| Health is ok but ingest fails | Health does not check MySQL or dokumen dir | Check ILDIS connectivity, MySQL grants, and write access to `ILDIS_DOKUMEN_DIR` |
| Duplicate ILDIS rows | Mapping SQLite was lost or replaced | Restore `MAPPING_DB_PATH`; do not start from an empty store in production |

## Configuration

Copy `.env.example` and fill in real values. Do not commit `.env`.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP listen port. Default `8787`. |
| `WEBHOOK_SECRET` / `WEBHOOK_SECRET_FILE` | Shared HMAC secret with JDIHN. Required and must be non-empty. A file path is preferred in containers. |
| `ALLOWED_SOURCE_NAMES` | Comma-separated Integration Project `source_name` values. |
| `ALLOWED_JENIS` | Comma-separated mapped `jenis` values, case-insensitive. Default `Peraturan Menteri`. |
| `ALLOWED_INSTITUTION_IDS` | Comma-separated JDIHN `institution_id` values. |
| `ALLOWED_EXTERNAL_INSTITUTION_IDS` | Comma-separated partner `external_institution_id` values. |
| `MAPPING_DB_PATH` | SQLite file for processed events and JDIHN → ILDIS id mapping. |
| `MAPPER_PATH` | JSON file that maps JDIHN `jenis` to ILDIS `document_type.id`. Default `./mapper.json` locally and `/config/mapper.json` in Docker. |
| `ILDIS_DB_HOST` / `ILDIS_DB_PORT` / `ILDIS_DB_USER` / `ILDIS_DB_PASSWORD` / `ILDIS_DB_PASSWORD_FILE` / `ILDIS_DB_NAME` | ILDIS MySQL connection. Default port `3306`. A password file is preferred in containers. |
| `ILDIS_DOKUMEN_DIR` | Writable ILDIS `common/dokumen` directory. |
| `ILDIS_PUBLIC_DOMAIN` | Public origin used in lampiran URLs, for example `https://jdih.kemenkum.go.id`. |

## Tests

```bash
bun test
```

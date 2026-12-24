# JDIHN jenis mapper design

## Intent

JDIHN document-type IDs are not ILDIS `document_type` IDs. The forwarder currently resolves ILDIS types by matching webhook `document.jenis` to `document_type.name` or `singkatan`. Production ILDIS IDs can also differ from the ILDIS seed. Mapping must be a JSON file that operators can edit without rebuilding the AOT binary.

## Seed defaults

From ILDIS `console/migrations/seed_data.sql`:

- Peraturan Menteri → `document_type.id = 25` (`PERATURAN MENTERI` / `PERMEN`)
- Peraturan Kementerian → `document_type.id = 16` (`PERATURAN KEMENTERIAN` / `PERATURAN KEMENTERIAN`)

## Behavior

- `mapper.json` is keyed by JDIHN `jenis`. Default contents:

```json
{
  "Peraturan Menteri": { "ildis_id": 25 },
  "Peraturan Kementerian": { "ildis_id": 16 }
}
```

- Lookup is case-insensitive on the JSON keys.
- On ingest, resolve `jenis` through the mapper, then `SELECT id, name, singkatan FROM document_type WHERE id = ?`.
- Use the live ILDIS name and singkatan for the written row.
- A missing map, unreadable mapper file, invalid JSON, or missing ILDIS row fails the event and leaves it unprocessed.
- The production process refuses to start if the mapper file cannot be loaded.
- `ALLOWED_JENIS` remains the ingest filter. The mapper only translates types that pass that filter.
- `MAPPER_PATH` selects the file. Default for local/binary use is `./mapper.json`. Docker uses `/config/mapper.json`.
- The JSON stays on disk. It is not embedded in the AOT executable. Compose mounts the host file read-only.

## Non-goals

- Do not write or create ILDIS `document_type` rows.
- Do not map by JDIHN numeric type ID unless a later change adds that field to the webhook.
- Do not bake production IDs into the compiled binary.

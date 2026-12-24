import { Database } from "bun:sqlite";

export type Outcome = "ingested" | "filtered" | "failed";

export type Store = {
  getProcessed(eventId: string): { outcome: Outcome } | null;
  markProcessed(eventId: string, outcome: Outcome, detail: string): void;
  getMappedIldisId(jdihnDocumentId: number): number | null;
  putMapping(jdihnDocumentId: number, ildisDocumentId: number, sourceName: string, originKey: string): void;
  ping(): void;
  close(): void;
};

export function openStore(path: string): Store {
  const db = new Database(path, { create: true });
  db.exec(`
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id TEXT PRIMARY KEY,
      received_at TEXT,
      outcome TEXT,
      detail TEXT
    );
    CREATE TABLE IF NOT EXISTS document_map (
      jdihn_document_id INTEGER PRIMARY KEY,
      ildis_document_id INTEGER NOT NULL,
      source_name TEXT,
      origin_key TEXT,
      updated_at TEXT
    );
  `);

  const getProcessedStmt = db.query("SELECT outcome FROM processed_events WHERE event_id = ?");
  const markProcessedStmt = db.query(
    "INSERT INTO processed_events (event_id, received_at, outcome, detail) VALUES (?, ?, ?, ?)",
  );
  const getMappedStmt = db.query("SELECT ildis_document_id FROM document_map WHERE jdihn_document_id = ?");
  const putMappingStmt = db.query(`
    INSERT INTO document_map (jdihn_document_id, ildis_document_id, source_name, origin_key, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(jdihn_document_id) DO UPDATE SET
      ildis_document_id = excluded.ildis_document_id,
      source_name = excluded.source_name,
      origin_key = excluded.origin_key,
      updated_at = excluded.updated_at
  `);

  return {
    getProcessed(eventId: string): { outcome: Outcome } | null {
      const row = getProcessedStmt.get(eventId) as { outcome: Outcome } | null;
      if (row === null) {
        return null;
      }
      return { outcome: row.outcome };
    },
    markProcessed(eventId: string, outcome: Outcome, detail: string): void {
      markProcessedStmt.run(eventId, new Date().toISOString(), outcome, detail);
    },
    getMappedIldisId(jdihnDocumentId: number): number | null {
      const row = getMappedStmt.get(jdihnDocumentId) as { ildis_document_id: number } | null;
      if (row === null) {
        return null;
      }
      return row.ildis_document_id;
    },
    putMapping(jdihnDocumentId: number, ildisDocumentId: number, sourceName: string, originKey: string): void {
      putMappingStmt.run(jdihnDocumentId, ildisDocumentId, sourceName, originKey, new Date().toISOString());
    },
    ping(): void {
      db.query("SELECT 1").get();
    },
    close(): void {
      db.close();
    },
  };
}

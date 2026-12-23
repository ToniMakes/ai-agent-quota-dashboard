import type { DatabaseSync } from "node:sqlite";
import type {
  QuotaReading,
  SessionRef,
  TokenTotals,
  Workload,
  WorkloadRun
} from "../core/workload.js";

type RunRow = {
  id: number;
  workload_id: number;
  started_at: string | null;
  ended_at: string | null;
  recorded_at: string | null;
  sessions_json: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  total_tokens: number | null;
  quota_start_json: string;
  quota_end_json: string;
};

export function createWorkloadTables(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS workloads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );

    CREATE TABLE IF NOT EXISTS workload_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workload_id INTEGER NOT NULL REFERENCES workloads(id) ON DELETE CASCADE,
      started_at TEXT,
      ended_at TEXT,
      recorded_at TEXT,
      sessions_json TEXT NOT NULL DEFAULT '[]',
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      cache_write_tokens INTEGER,
      total_tokens INTEGER,
      quota_start_json TEXT NOT NULL DEFAULT '[]',
      quota_end_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE INDEX IF NOT EXISTS workload_runs_workload_idx
      ON workload_runs(workload_id, id DESC);
  `);
}

export class WorkloadStore {
  constructor(private readonly database: DatabaseSync) {}

  ensureWorkload(name: string): number {
    this.database
      .prepare("INSERT INTO workloads (name) VALUES (?) ON CONFLICT(name) DO NOTHING;")
      .run(name);
    const row = this.database
      .prepare("SELECT id FROM workloads WHERE name = ?;")
      .get(name) as { id: number };
    return row.id;
  }

  listWorkloads(): Workload[] {
    const rows = this.database
      .prepare("SELECT id, name FROM workloads ORDER BY id DESC;")
      .all() as Workload[];
    return rows.map(({ id, name }) => ({ id, name }));
  }

  deleteWorkload(id: number): boolean {
    return (
      this.database.prepare("DELETE FROM workloads WHERE id = ?;").run(id).changes > 0
    );
  }

  listRuns(workloadId: number): WorkloadRun[] {
    const rows = this.database
      .prepare("SELECT * FROM workload_runs WHERE workload_id = ? ORDER BY id DESC;")
      .all(workloadId) as RunRow[];
    return rows.map(mapRun);
  }

  getRun(id: number): WorkloadRun | undefined {
    const row = this.database
      .prepare("SELECT * FROM workload_runs WHERE id = ?;")
      .get(id) as RunRow | undefined;
    return row && mapRun(row);
  }

  startRun(workloadId: number, startedAt: string): number {
    return Number(
      this.database
        .prepare("INSERT INTO workload_runs (workload_id, started_at) VALUES (?, ?);")
        .run(workloadId, startedAt).lastInsertRowid
    );
  }

  stopRun(id: number, endedAt: string): void {
    this.database
      .prepare("UPDATE workload_runs SET ended_at = ? WHERE id = ?;")
      .run(endedAt, id);
  }

  setQuotaAtStart(id: number, readings: QuotaReading[]): void {
    this.database
      .prepare("UPDATE workload_runs SET quota_start_json = ? WHERE id = ?;")
      .run(JSON.stringify(readings), id);
  }

  setQuotaAtEnd(id: number, readings: QuotaReading[]): void {
    this.database
      .prepare("UPDATE workload_runs SET quota_end_json = ? WHERE id = ?;")
      .run(JSON.stringify(readings), id);
  }

  addRecordedRun(
    workloadId: number,
    sessions: SessionRef[],
    tokens: TokenTotals,
    recordedAt: string
  ): void {
    const { lastInsertRowid } = this.database
      .prepare("INSERT INTO workload_runs (workload_id, recorded_at) VALUES (?, ?);")
      .run(workloadId, recordedAt);
    this.recordRun(Number(lastInsertRowid), sessions, tokens, recordedAt);
  }

  recordRun(
    id: number,
    sessions: SessionRef[],
    tokens: TokenTotals,
    recordedAt: string
  ): void {
    this.database
      .prepare(`
        UPDATE workload_runs SET
          recorded_at = ?,
          sessions_json = ?,
          input_tokens = ?,
          output_tokens = ?,
          cache_read_tokens = ?,
          cache_write_tokens = ?,
          total_tokens = ?
        WHERE id = ?;
      `)
      .run(
        recordedAt,
        JSON.stringify(sessions),
        tokens.inputTokens,
        tokens.outputTokens,
        tokens.cacheReadTokens,
        tokens.cacheWriteTokens,
        tokens.totalTokens,
        id
      );
  }

  deleteRun(id: number): void {
    this.database.prepare("DELETE FROM workload_runs WHERE id = ?;").run(id);
  }
}

function mapRun(row: RunRow): WorkloadRun {
  const run: WorkloadRun = {
    id: row.id,
    workloadId: row.workload_id,
    status: row.recorded_at ? "recorded" : row.ended_at ? "stopped" : "running",
    sessions: JSON.parse(row.sessions_json) as SessionRef[],
    quotaAtStart: JSON.parse(row.quota_start_json) as QuotaReading[],
    quotaAtEnd: JSON.parse(row.quota_end_json) as QuotaReading[]
  };

  if (row.started_at !== null) run.startedAt = row.started_at;
  if (row.ended_at !== null) run.endedAt = row.ended_at;
  if (row.recorded_at !== null) run.recordedAt = row.recorded_at;

  if (row.total_tokens !== null) {
    run.tokens = {
      inputTokens: row.input_tokens ?? 0,
      outputTokens: row.output_tokens ?? 0,
      cacheReadTokens: row.cache_read_tokens ?? 0,
      cacheWriteTokens: row.cache_write_tokens ?? 0,
      totalTokens: row.total_tokens
    };
  }

  return run;
}

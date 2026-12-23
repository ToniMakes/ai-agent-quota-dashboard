import type { WorkloadStore } from "../storage/workload-store.js";
import {
  estimateWorkload,
  sumSessionUsage,
  type QuotaReading,
  type SessionRef,
  type SessionSummary,
  type SessionUsageSource,
  type TokenTotals,
  type WorkloadRun,
  type WorkloadView
} from "./workload.js";

const recentSessionsPerTool = 40;
const maxNameLength = 60;
const maxSessionsPerRun = 50;

export type WorkloadErrorCode =
  | "invalid_request"
  | "not_found"
  | "already_running"
  | "already_recorded"
  | "session_missing"
  | "no_usage";

export class WorkloadError extends Error {
  constructor(
    readonly code: WorkloadErrorCode,
    message: string
  ) {
    super(message);
  }
}

export class WorkloadService {
  constructor(
    private readonly store: WorkloadStore,
    private readonly source: SessionUsageSource,
    private readonly readQuota: () => Promise<QuotaReading[]>,
    private readonly now: () => Date = () => new Date()
  ) {}

  list(): WorkloadView[] {
    return this.store.listWorkloads().map((workload) => {
      const runs = this.store.listRuns(workload.id);
      const estimate = estimateWorkload(runs);
      return { ...workload, ...(estimate ? { estimate } : {}), runs };
    });
  }

  listSessions(since?: Date): Promise<SessionSummary[]> {
    return this.source.listSessions({
      limit: recentSessionsPerTool,
      ...(since ? { since } : {})
    });
  }

  async start(name: unknown): Promise<void> {
    const startedAt = this.now().toISOString();
    const workloadId = this.store.ensureWorkload(parseName(name));

    if (this.store.listRuns(workloadId).some((run) => run.status !== "recorded")) {
      throw new WorkloadError("already_running", "This workload has an unfinished run.");
    }

    // Save first: reading quota can take several seconds.
    const runId = this.store.startRun(workloadId, startedAt);
    this.store.setQuotaAtStart(runId, await this.readQuota());
  }

  async stop(runId: number): Promise<void> {
    const endedAt = this.now().toISOString();

    if (this.requireRun(runId).status !== "running") {
      throw new WorkloadError("invalid_request", "This run is not in progress.");
    }

    this.store.stopRun(runId, endedAt);
    this.store.setQuotaAtEnd(runId, await this.readQuota());
  }

  // Token use of the given sessions, limited to a run's time range if given.
  async measure(sessions: unknown, runId?: number): Promise<TokenTotals> {
    const run = runId === undefined ? undefined : this.requireRun(runId);
    return this.measureSessions(parseSessionRefs(sessions), run);
  }

  async recordRun(runId: number, sessions: unknown): Promise<void> {
    const run = this.requireRun(runId);

    if (run.status !== "stopped") {
      throw new WorkloadError("invalid_request", "Finish this run before recording it.");
    }

    const refs = parseSessionRefs(sessions);
    this.store.recordRun(
      runId,
      refs,
      requireUsage(await this.measureSessions(refs, run)),
      this.now().toISOString()
    );
  }

  async recordSessions(name: unknown, sessions: unknown): Promise<void> {
    const parsedName = parseName(name);
    const refs = parseSessionRefs(sessions);
    const tokens = requireUsage(await this.measureSessions(refs));
    const workloadId = this.store.ensureWorkload(parsedName);
    const recorded = new Set(
      this.store
        .listRuns(workloadId)
        .filter((run) => !run.startedAt)
        .flatMap((run) => run.sessions.map(sessionKey))
    );

    if (refs.some((ref) => recorded.has(sessionKey(ref)))) {
      throw new WorkloadError(
        "already_recorded",
        "A selected session is already recorded for this workload."
      );
    }

    this.store.addRecordedRun(workloadId, refs, tokens, this.now().toISOString());
  }

  deleteRun(runId: number): void {
    this.requireRun(runId);
    this.store.deleteRun(runId);
  }

  deleteWorkload(workloadId: number): void {
    if (!this.store.deleteWorkload(workloadId)) {
      throw new WorkloadError("not_found", "Workload not found.");
    }
  }

  private requireRun(runId: number): WorkloadRun {
    const run = this.store.getRun(runId);

    if (!run) {
      throw new WorkloadError("not_found", "Run not found.");
    }

    return run;
  }

  private async measureSessions(
    refs: SessionRef[],
    range: { startedAt?: string; endedAt?: string } = {}
  ): Promise<TokenTotals> {
    const records = [];

    for (const ref of refs) {
      const usage = await this.source.readUsage(ref);

      if (!usage) {
        throw new WorkloadError(
          "session_missing",
          "A selected session is no longer on this device."
        );
      }

      records.push(usage);
    }

    return sumSessionUsage(records.flat(), range);
  }
}

function sessionKey(ref: SessionRef): string {
  return `${ref.agent}:${ref.id}`;
}

// A run with no recorded usage would drag the estimate down to zero.
function requireUsage(tokens: TokenTotals): TokenTotals {
  if (tokens.totalTokens === 0) {
    throw new WorkloadError("no_usage", "No token use was found for this selection.");
  }

  return tokens;
}

function parseName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";

  if (!name || name.length > maxNameLength) {
    throw new WorkloadError(
      "invalid_request",
      `Enter a name of 1 to ${maxNameLength} characters.`
    );
  }

  return name;
}

function parseSessionRefs(value: unknown): SessionRef[] {
  const refs = new Map<string, SessionRef>();

  for (const item of Array.isArray(value) ? value : []) {
    const agent: unknown = item?.agent;
    const id: unknown = item?.id;

    if ((agent !== "codex" && agent !== "claude-code") || typeof id !== "string") {
      throw new WorkloadError("invalid_request", "Invalid session.");
    }

    refs.set(sessionKey({ agent, id }), { agent, id });
  }

  if (refs.size === 0 || refs.size > maxSessionsPerRun) {
    throw new WorkloadError(
      "invalid_request",
      `Select 1 to ${maxSessionsPerRun} sessions.`
    );
  }

  return [...refs.values()];
}

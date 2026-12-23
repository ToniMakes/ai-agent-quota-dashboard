import { workloadReliableRunCount } from "../config/policy.js";
import type { AgentSummary } from "./types.js";

export type SessionAgent = "codex" | "claude-code";

export type SessionRef = { agent: SessionAgent; id: string };

export type SessionSummary = SessionRef & {
  title?: string;
  project?: string;
  startedAt?: string;
  updatedAt: string;
};

// The four parts never overlap, so their sum is the total.
export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type TokenTotals = TokenUsage & { totalTokens: number };

// One model request. `key` identifies the request across sessions, so a
// request copied into a forked session is only counted once.
export type SessionUsageRecord = {
  key: string;
  observedAt: string;
  usage: TokenUsage;
};

export type SessionUsageSource = {
  // `limit` applies to each tool.
  listSessions(options: { since?: Date; limit: number }): Promise<SessionSummary[]>;
  // Undefined when the session no longer exists on this device.
  readUsage(ref: SessionRef): Promise<SessionUsageRecord[] | undefined>;
};

export type QuotaReading = {
  agent: string;
  windowType: string;
  remainingPercent: number;
  observedAt: string;
};

export type WorkloadRunStatus = "running" | "stopped" | "recorded";

export type WorkloadRun = {
  id: number;
  workloadId: number;
  status: WorkloadRunStatus;
  // Only timed runs have these. Otherwise whole sessions were counted.
  startedAt?: string;
  endedAt?: string;
  recordedAt?: string;
  sessions: SessionRef[];
  tokens?: TokenTotals;
  quotaAtStart: QuotaReading[];
  quotaAtEnd: QuotaReading[];
};

export type Distribution = { median: number; min: number; max: number };

export type WorkloadEstimate = {
  runCount: number;
  preliminary: boolean;
  totalTokens: Distribution;
  tokensWithoutCacheReads: Distribution;
};

export type Workload = { id: number; name: string };

export type WorkloadView = Workload & {
  estimate?: WorkloadEstimate;
  runs: WorkloadRun[];
};

export function sumSessionUsage(
  records: Iterable<SessionUsageRecord>,
  range: { startedAt?: string; endedAt?: string } = {}
): TokenTotals {
  const start = range.startedAt ? Date.parse(range.startedAt) : -Infinity;
  const end = range.endedAt ? Date.parse(range.endedAt) : Infinity;
  const seen = new Set<string>();
  const totals: TokenTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0
  };

  for (const { key, observedAt, usage } of records) {
    const time = Date.parse(observedAt);

    if (seen.has(key) || !(time >= start && time <= end)) {
      continue;
    }

    seen.add(key);
    totals.inputTokens += usage.inputTokens;
    totals.outputTokens += usage.outputTokens;
    totals.cacheReadTokens += usage.cacheReadTokens;
    totals.cacheWriteTokens += usage.cacheWriteTokens;
  }

  totals.totalTokens =
    totals.inputTokens +
    totals.outputTokens +
    totals.cacheReadTokens +
    totals.cacheWriteTokens;
  return totals;
}

export function estimateWorkload(
  runs: readonly WorkloadRun[]
): WorkloadEstimate | undefined {
  const tokens = runs.flatMap((run) => (run.tokens ? [run.tokens] : []));

  if (tokens.length === 0) {
    return undefined;
  }

  return {
    runCount: tokens.length,
    preliminary: tokens.length < workloadReliableRunCount,
    totalTokens: distribution(tokens.map((item) => item.totalTokens)),
    tokensWithoutCacheReads: distribution(
      tokens.map((item) => item.totalTokens - item.cacheReadTokens)
    )
  };
}

// Median, so one unusually long day does not move the estimate much.
function distribution(values: number[]): Distribution {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle]!;

  return {
    median:
      sorted.length % 2 === 1
        ? upper
        : Math.round((sorted[middle - 1]! + upper) / 2),
    min: sorted[0]!,
    max: sorted.at(-1)!
  };
}

// Out-of-date readings are left out instead of being recorded as current.
export function readQuotaReadings(agents: readonly AgentSummary[]): QuotaReading[] {
  return agents.flatMap((agent) =>
    agent.snapshots.flatMap((snapshot) =>
      snapshot.freshness.status === "fresh" &&
      snapshot.remainingPercent !== undefined
        ? [
            {
              agent: snapshot.agent,
              windowType: snapshot.windowType,
              remainingPercent: snapshot.remainingPercent,
              observedAt: snapshot.observedAt
            }
          ]
        : []
    )
  );
}

import type { SessionUsageSource } from "../core/workload.js";
import type { WorkloadStore } from "../storage/workload-store.js";
import { createClaudeSessionSource } from "./claude-code/session-usage.js";
import { createCodexSessionSource } from "./codex/session-usage.js";

export function createSessionUsageSource(
  sources: Record<"codex" | "claude-code", SessionUsageSource> = {
    codex: createCodexSessionSource(),
    "claude-code": createClaudeSessionSource()
  }
): SessionUsageSource {
  return {
    async listSessions(options) {
      const results = await Promise.allSettled(
        Object.values(sources).map((source) => source.listSessions(options))
      );
      const sessions = results.flatMap((result) =>
        result.status === "fulfilled" ? result.value : []
      );
      const failure = results.find((result) => result.status === "rejected");

      // One unreadable tool should not hide the other's sessions.
      if (failure && sessions.length === 0) {
        throw failure.reason;
      }

      // The limit applies per tool, so a busy one cannot crowd out the other.
      return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    readUsage: (ref) => sources[ref.agent].readUsage(ref)
  };
}

export function createDemoSessionUsageSource(now = new Date()): SessionUsageSource {
  const demos = [
    { agent: "claude-code", title: "Daily standup notes", project: "work-log", hours: 0, scale: 1 },
    { agent: "codex", title: "Review open pull requests", project: "web-client", hours: 3, scale: 2.1 },
    { agent: "claude-code", title: "Weekly metrics report", project: "reports", hours: 26, scale: 1.3 }
  ] as const;
  const sessions = demos.map((demo, index) => ({
    ...demo,
    id: `00000000-0000-4000-8000-00000000000${index + 1}`,
    updatedAt: new Date(now.getTime() - demo.hours * 3_600_000).toISOString()
  }));

  return {
    async listSessions({ limit }) {
      return sessions
        .slice(0, limit)
        .map(({ agent, id, title, project, updatedAt }) => ({
          agent, id, title, project, updatedAt, startedAt: updatedAt
        }));
    },
    async readUsage(ref) {
      const session = sessions.find((item) => item.id === ref.id);

      if (!session) {
        return undefined;
      }

      // One request per second up to now, so even a short timed demo run
      // finds some usage.
      const end = Date.now();
      return Array.from({ length: 600 }, (_, index) => ({
        key: `demo:${session.id}:${index}`,
        observedAt: new Date(end - index * 1000).toISOString(),
        usage: {
          inputTokens: Math.round(30 * session.scale),
          outputTokens: Math.round(70 * session.scale),
          cacheReadTokens: Math.round(4_300 * session.scale),
          cacheWriteTokens: Math.round(270 * session.scale)
        }
      }));
    }
  };
}

// Saved in the demo's own in-memory database, never with real records.
export function seedDemoWorkloads(store: WorkloadStore, now = new Date()): void {
  const workloadId = store.ensureWorkload("Weekly metrics report");

  [2_950_000, 4_100_000, 3_300_000].forEach((totalTokens, index) => {
    const cacheReadTokens = Math.round(totalTokens * 0.9);
    const outputTokens = Math.round(totalTokens * 0.02);
    const inputTokens = Math.round(totalTokens * 0.01);
    store.addRecordedRun(
      workloadId,
      [{ agent: "claude-code", id: `00000000-0000-4000-8000-00000000001${index}` }],
      {
        cacheReadTokens,
        outputTokens,
        inputTokens,
        cacheWriteTokens: totalTokens - cacheReadTokens - outputTokens - inputTokens,
        totalTokens
      },
      new Date(now.getTime() - (3 - index) * 7 * 86_400_000).toISOString()
    );
  });
}

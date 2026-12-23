import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SqliteStore } from "../storage/sqlite-store.js";
import { WorkloadService } from "./workload-service.js";
import type { SessionUsageRecord, SessionUsageSource } from "./workload.js";

const record = (key: string, observedAt: string, tokens: number): SessionUsageRecord => ({
  key,
  observedAt,
  usage: { inputTokens: tokens, outputTokens: 0, cacheReadTokens: tokens, cacheWriteTokens: 0 }
});

function setup(usage: Record<string, SessionUsageRecord[]>) {
  const store = new SqliteStore(":memory:");
  const clock = { now: "2026-12-24T09:00:00.000Z" };
  const source: SessionUsageSource = {
    listSessions: async () => [],
    readUsage: async ({ id }) => usage[id]
  };
  const quota = [
    { agent: "codex", windowType: "weekly", remainingPercent: 60, observedAt: clock.now }
  ];
  const service = new WorkloadService(
    store.workloads, source, async () => quota, () => new Date(clock.now)
  );
  return { clock, service, store };
}

const session = (id: string) => [{ agent: "codex", id }];

describe("WorkloadService", () => {
  it("counts only usage between start and finish for a timed run", async () => {
    const { clock, service, store } = setup({
      a: [
        record("before", "2026-12-24T08:59:00.000Z", 1000),
        record("during", "2026-12-24T09:30:00.000Z", 20),
        record("after", "2026-12-24T10:01:00.000Z", 1000)
      ]
    });

    await service.start("  Daily   work ");
    await assert.rejects(service.start("daily work"), { code: "already_running" });
    const runId = service.list()[0]!.runs[0]!.id;
    await assert.rejects(service.recordRun(runId, session("a")), { code: "invalid_request" });
    clock.now = "2026-12-24T10:00:00.000Z";
    await service.stop(runId);
    await service.recordRun(runId, session("a"));

    const [workload] = service.list();
    assert.equal(workload?.name, "Daily work");
    assert.equal(workload?.runs[0]?.status, "recorded");
    assert.equal(workload?.runs[0]?.tokens?.totalTokens, 40);
    assert.equal(workload?.runs[0]?.quotaAtStart[0]?.remainingPercent, 60);
    assert.equal(workload?.runs[0]?.quotaAtEnd[0]?.remainingPercent, 60);
    store.close();
  });

  it("estimates with the median and is preliminary below three runs", async () => {
    const at = "2026-12-24T09:00:00.000Z";
    const { service, store } = setup({
      a: [record("a", at, 10)],
      b: [record("b", at, 20)],
      c: [record("c", at, 900)]
    });

    await service.recordSessions("Report", session("a"));
    await service.recordSessions("Report", session("b"));
    assert.equal(service.list()[0]?.estimate?.preliminary, true);
    await service.recordSessions("Report", session("c"));

    const estimate = service.list()[0]?.estimate;
    assert.equal(estimate?.preliminary, false);
    assert.deepEqual(estimate?.totalTokens, { median: 40, min: 20, max: 1800 });
    assert.equal(estimate?.tokensWithoutCacheReads.median, 20);
    store.close();
  });

  it("counts a request shared by two selected sessions once", async () => {
    const shared = record("shared", "2026-12-24T09:00:00.000Z", 5);
    const { service, store } = setup({ a: [shared], b: [shared] });
    const tokens = await service.measure([...session("a"), ...session("b")]);
    assert.equal(tokens.totalTokens, 10);
    store.close();
  });

  it("rejects repeats, empty usage, and missing sessions without saving", async () => {
    const { service, store } = setup({
      a: [record("a", "2026-12-24T09:00:00.000Z", 1)],
      empty: []
    });

    await assert.rejects(service.recordSessions("X", session("empty")), { code: "no_usage" });
    await assert.rejects(service.recordSessions("X", session("gone")), { code: "session_missing" });
    await assert.rejects(service.recordSessions("X", []), { code: "invalid_request" });
    assert.deepEqual(service.list(), []);

    await service.recordSessions("X", session("a"));
    await assert.rejects(service.recordSessions("X", session("a")), { code: "already_recorded" });
    service.deleteWorkload(service.list()[0]!.id);
    assert.deepEqual(service.list(), []);
    store.close();
  });
});

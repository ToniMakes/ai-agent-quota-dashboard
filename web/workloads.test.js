import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createWorkloadView, parseSessionKey, sessionKey } from "./workloads.js";

const tokens = {
  inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 90000, cacheWriteTokens: 7000, totalTokens: 100000
};
const run = {
  id: 7, status: "recorded", startedAt: "2026-12-24T01:00:00.000Z", endedAt: "2026-12-24T02:00:00.000Z",
  sessions: [{ agent: "codex", id: "a" }], tokens,
  quotaAtStart: [{ agent: "codex", windowType: "weekly", remainingPercent: 60 }], quotaAtEnd: []
};

describe("workload view", () => {
  it("shows a preliminary estimate and unknown quota instead of guessing", () => {
    const view = createWorkloadView(() => "en");
    const same = { median: 100000, min: 100000, max: 100000 };
    const html = view.list([{
      id: 1, name: "Daily", runs: [run],
      estimate: { runCount: 1, preliminary: true, totalTokens: same, tokensWithoutCacheReads: same }
    }]);

    assert.match(html, /About 100K tokens/);
    assert.match(html, /Preliminary, based on 1 run/);
    assert.match(html, /Codex weekly window remaining: 60% at start, unknown at end/);
    assert.doesNotMatch(html, /range/);
  });

  it("escapes names and session titles in both languages", () => {
    for (const language of ["en", "zh"]) {
      const view = createWorkloadView(() => language);
      const hostile = '<img src=x onerror="1">';
      const html = view.list([{ id: 1, name: hostile, runs: [] }]) + view.picker({
        title: hostile, selected: new Set(), timed: false,
        sessions: [{ agent: "codex", id: "a", title: hostile, project: hostile, updatedAt: run.endedAt }]
      });
      assert.doesNotMatch(html, /<img/);
    }
  });

  it("round-trips session keys", () => {
    const ref = { agent: "claude-code", id: "abc" };
    assert.deepEqual(parseSessionKey(sessionKey(ref)), ref);
  });
});

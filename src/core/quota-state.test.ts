import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  choosePrimarySnapshot,
  describeSnapshotFreshness,
  describeEmptyQuotaState,
  resolvePrimaryStatus,
  resolveQuotaStatus,
  withSnapshotFreshness
} from "./quota-state.js";
import type { AgentManifest, DoctorCheck, QuotaSnapshot } from "./types.js";

const baseSnapshot: QuotaSnapshot = {
  provider: "openai",
  agent: "codex",
  windowType: "weekly",
  unit: "percent",
  remainingPercent: 70,
  observedAt: "2026-08-09T00:00:00.000Z",
  source: "official_cli",
  confidence: "official",
  stale: false
};

const manifest: AgentManifest = {
  provider: "openai",
  agent: "codex",
  displayName: "Codex",
  shortName: "Codex",
  description: "OpenAI Codex local session and quota snapshots.",
  defaultDataPaths: [],
  supportedWindows: ["weekly"]
};

const baseCheck: DoctorCheck = {
  id: "codex:quota-source",
  provider: "openai",
  agent: "codex",
  label: "Quota source",
  status: "warn",
  message: "No readable Codex data path found",
  observedAt: "2026-08-09T00:00:00.000Z"
};

const claudeManifest: AgentManifest = {
  provider: "anthropic",
  agent: "claude-code",
  displayName: "Claude Code",
  shortName: "Claude",
  description: "Claude Code local usage files and statusline rate limits.",
  defaultDataPaths: [],
  supportedWindows: ["session_5h", "weekly"]
};

describe("quota state", () => {
  it("marks low remaining quota as warning", () => {
    assert.equal(
      resolveQuotaStatus({ ...baseSnapshot, remainingPercent: 20 }),
      "warning"
    );
  });

  it("marks critical quota at ten percent or less", () => {
    assert.equal(
      resolveQuotaStatus({ ...baseSnapshot, remainingPercent: 10 }),
      "critical"
    );
  });

  it("marks expired quota snapshots as stale", () => {
    assert.equal(
      resolveQuotaStatus(
        {
          ...baseSnapshot,
          expiresAt: "2026-08-09T00:30:00.000Z"
        },
        new Date("2026-08-09T01:00:00.000Z")
      ),
      "stale"
    );
  });

  it("marks old 5h quota snapshots as stale before they hit the reset time", () => {
    assert.equal(
      resolveQuotaStatus(
        {
          ...baseSnapshot,
          windowType: "session_5h",
          remainingPercent: 4,
          observedAt: "2026-08-09T00:00:00.000Z",
          expiresAt: "2026-08-09T05:00:00.000Z",
          resetAt: "2026-08-09T05:00:00.000Z"
        },
        new Date("2026-08-09T00:16:00.000Z")
      ),
      "stale"
    );
  });

  it("describes source-marked stale snapshots", () => {
    const freshness = describeSnapshotFreshness({
      ...baseSnapshot,
      stale: true
    });

    assert.deepEqual(freshness, {
      status: "stale",
      reason: "source_marked_stale",
      label: "marked stale by source"
    });
  });

  it("describes expired snapshots", () => {
    const freshness = describeSnapshotFreshness(
      {
        ...baseSnapshot,
        expiresAt: "2026-08-09T00:30:00.000Z"
      },
      new Date("2026-08-09T01:00:00.000Z")
    );

    assert.deepEqual(freshness, {
      status: "stale",
      reason: "expired",
      label: "expired observation"
    });
  });

  it("describes old 5h snapshots as needing refresh", () => {
    const freshness = describeSnapshotFreshness(
      {
        ...baseSnapshot,
        windowType: "session_5h",
        observedAt: "2026-08-09T00:00:00.000Z",
        expiresAt: "2026-08-09T05:00:00.000Z",
        resetAt: "2026-08-09T05:00:00.000Z"
      },
      new Date("2026-08-09T00:16:00.000Z")
    );

    assert.deepEqual(freshness, {
      status: "stale",
      reason: "too_old",
      label: "needs refresh"
    });
  });

  it("attaches freshness to agent-facing snapshots", () => {
    const snapshot = withSnapshotFreshness(baseSnapshot);

    assert.equal(snapshot.freshness.status, "fresh");
    assert.equal(snapshot.freshness.reason, "fresh");
  });

  it("describes the 5h window even when the weekly window is critical", () => {
    const now = new Date("2026-08-09T00:01:00.000Z");
    const snapshots: QuotaSnapshot[] = [
      { ...baseSnapshot, windowType: "weekly", remainingPercent: 5 },
      { ...baseSnapshot, windowType: "session_5h", remainingPercent: 90 }
    ];

    assert.equal(choosePrimarySnapshot(snapshots, now)?.windowType, "session_5h");
    assert.equal(resolvePrimaryStatus(snapshots, now), "healthy");
    assert.deepEqual(
      snapshots.map((snapshot) => withSnapshotFreshness(snapshot, now).status),
      ["critical", "healthy"]
    );
  });

  it("describes an exhausted window ahead of a healthy 5h window", () => {
    const now = new Date("2026-08-09T00:01:00.000Z");
    const session: QuotaSnapshot = {
      ...baseSnapshot,
      windowType: "session_5h",
      remainingPercent: 100,
      resetAt: "2026-08-09T05:00:00.000Z"
    };
    const weekly: QuotaSnapshot = {
      ...baseSnapshot,
      windowType: "weekly",
      remainingPercent: 0,
      resetAt: "2026-08-12T00:00:00.000Z"
    };
    const emptySession = { ...session, remainingPercent: 0 };
    const primaryWindow = (snapshots: QuotaSnapshot[]) =>
      choosePrimarySnapshot(snapshots, now)?.windowType;

    assert.equal(primaryWindow([session, weekly]), "weekly");
    assert.equal(resolvePrimaryStatus([session, weekly], now), "critical");
    // Both exhausted: the later reset decides when use can resume.
    assert.equal(primaryWindow([emptySession, weekly]), "weekly");
    assert.equal(
      primaryWindow([emptySession, { ...weekly, resetAt: "2026-08-09T02:00:00.000Z" }]),
      "session_5h"
    );
    const { resetAt: _unknown, ...weeklyWithoutReset } = weekly;
    assert.equal(primaryWindow([emptySession, weeklyWithoutReset]), "weekly");
    // An outdated reading or a used-up credit balance does not take over.
    assert.equal(primaryWindow([session, { ...weekly, stale: true }]), "session_5h");
    assert.equal(primaryWindow([session, { ...weekly, windowType: "credits" }]), "session_5h");
  });

  it("falls back to weekly, then to the most constrained other window", () => {
    const daily: QuotaSnapshot = { ...baseSnapshot, windowType: "daily", remainingPercent: 8 };
    const monthly: QuotaSnapshot = { ...baseSnapshot, windowType: "monthly" };

    assert.equal(choosePrimarySnapshot([daily, baseSnapshot])?.windowType, "weekly");
    assert.equal(choosePrimarySnapshot([monthly, daily])?.windowType, "daily");
  });

  it("does not describe an empty state when quota snapshots exist", () => {
    assert.equal(
      describeEmptyQuotaState(manifest, [baseSnapshot], [baseCheck]),
      undefined
    );
  });

  it("describes missing readable data paths", () => {
    const emptyState = describeEmptyQuotaState(manifest, [], [baseCheck]);

    assert.equal(emptyState?.reason, "no_readable_paths");
    assert.equal(emptyState?.title, "No readable data path");
    assert.match(emptyState?.action ?? "", /codex snapshot/);
  });

  it("describes readable paths without supported quota source", () => {
    const emptyState = describeEmptyQuotaState(manifest, [], [
      {
        ...baseCheck,
        message: "No supported Codex quota snapshot files found"
      }
    ]);

    assert.equal(emptyState?.reason, "no_supported_source");
    assert.equal(emptyState?.title, "No supported quota source");
  });

  it("describes Claude Code waiting for first statusline data after setup", () => {
    const emptyState = describeEmptyQuotaState(claudeManifest, [], [
      {
        id: "claude-code:statusline:statusline-command",
        provider: "anthropic",
        agent: "claude-code",
        label: "Statusline command",
        status: "pass",
        message: "Managed by AIQD",
        observedAt: "2026-08-09T00:00:00.000Z"
      },
      {
        id: "claude-code:statusline:shim",
        provider: "anthropic",
        agent: "claude-code",
        label: "AIQD shim",
        status: "pass",
        message: "Shim file found",
        observedAt: "2026-08-09T00:00:00.000Z"
      },
      {
        id: "claude-code:statusline:latest-snapshot",
        provider: "anthropic",
        agent: "claude-code",
        label: "Latest snapshot",
        status: "warn",
        message: "No statusline snapshot received yet",
        observedAt: "2026-08-09T00:00:00.000Z"
      },
      {
        id: "claude-code:quota-source",
        provider: "anthropic",
        agent: "claude-code",
        label: "Quota source",
        status: "warn",
        message: "No supported Claude Code statusline files found",
        observedAt: "2026-08-09T00:00:00.000Z"
      }
    ]);

    assert.equal(emptyState?.reason, "waiting_for_statusline_data");
    assert.equal(emptyState?.title, "Waiting for Claude Code data");
    assert.match(emptyState?.detail ?? "", /configured to call/);
    assert.match(emptyState?.action ?? "", /Open Claude Code/);
    assert.doesNotMatch(emptyState?.action ?? "", /setup claude-statusline --write/);
  });

  it("prefers adapter errors over source guidance", () => {
    const emptyState = describeEmptyQuotaState(manifest, [], [
      baseCheck,
      {
        ...baseCheck,
        id: "codex:adapter-error",
        label: "Adapter",
        status: "fail",
        message: "Adapter scan failed",
        detail: "Permission denied"
      }
    ]);

    assert.equal(emptyState?.reason, "adapter_error");
    assert.equal(emptyState?.detail, "Permission denied");
  });
});

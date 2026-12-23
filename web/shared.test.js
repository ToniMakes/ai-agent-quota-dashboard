import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  agentSubscriptionTier,
  availableCodexResetCredits,
  buildDisplayAgents,
  codexResetCreditReminderState,
  clamp,
  createI18n,
  defaultLanguage,
  defaultOnboardingPreferences,
  escapeHtml,
  filterAgentsByOnboarding,
  hasUsableResetAt,
  mergeClaudeSnapshots,
  mergeSnapshotResetTiming,
  isSameSnapshot,
  isStaleSnapshot,
  languageStorageKey,
  normalizeCodexResetCreditReminderPreferences,
  normalizeClaudeSources,
  normalizeOnboardingPreferences,
  pickPrimaryClaudeAgent,
  preferredClaudeDashboardSource,
  isClaudeConnectionBroken,
  isExhaustedSnapshot,
  isLowQuotaSnapshot,
  selectPrimarySnapshot,
  snapshotStatus,
  readinessDisplayName,
  resolveInitialLanguage,
  staleReasonLabel
} from "./shared.js";

function withStubbedWindow(storedLanguage, run) {
  const previousWindow = globalThis.window;

  globalThis.window = {
    localStorage: {
      getItem: (key) => (key === languageStorageKey ? storedLanguage : null)
    }
  };

  try {
    return run();
  } finally {
    globalThis.window = previousWindow;
  }
}

describe("resolveInitialLanguage", () => {
  it("falls back to the default language when nothing is stored", () => {
    withStubbedWindow(null, () => {
      assert.equal(resolveInitialLanguage(), defaultLanguage);
    });
  });

  it("uses a valid stored language", () => {
    withStubbedWindow("zh", () => {
      assert.equal(resolveInitialLanguage(), "zh");
    });
  });

  it("ignores an invalid stored value", () => {
    withStubbedWindow("fr", () => {
      assert.equal(resolveInitialLanguage(), defaultLanguage);
    });
  });
});

describe("createI18n", () => {
  it("tx picks the string matching the current language", () => {
    let language = "en";
    const { tx } = createI18n(() => language);

    assert.equal(tx("Hello", "你好"), "Hello");
    language = "zh";
    assert.equal(tx("Hello", "你好"), "你好");
  });

  it("tx substitutes template values", () => {
    const { tx } = createI18n(() => "en");

    assert.equal(
      tx("{count} items", "{count} 项", { count: 3 }),
      "3 items"
    );
  });

  it("sourceLabel maps known sources and passes through unknown ones", () => {
    const { sourceLabel } = createI18n(() => "en");

    assert.equal(sourceLabel("official_cli"), "Official CLI");
    assert.equal(sourceLabel("local_quota_snapshot"), "Local app data");
    assert.equal(sourceLabel("something_new"), "something_new");
  });

  it("formatRelative returns a placeholder for missing values", () => {
    const { formatRelative } = createI18n(() => "en");

    assert.equal(formatRelative(undefined), "--");
    assert.equal(formatRelative(""), "--");
  });

  it("compactNumber formats without throwing", () => {
    const { compactNumber } = createI18n(() => "en");

    assert.equal(typeof compactNumber(1500), "string");
  });
});

describe("clamp", () => {
  it("keeps values inside the range unchanged", () => {
    assert.equal(clamp(5, 0, 10), 5);
  });

  it("clamps below the minimum", () => {
    assert.equal(clamp(-5, 0, 10), 0);
  });

  it("clamps above the maximum", () => {
    assert.equal(clamp(15, 0, 10), 10);
  });
});

describe("escapeHtml", () => {
  it("escapes all five reserved HTML characters", () => {
    assert.equal(
      escapeHtml(`<script>alert("x" & 'y')</script>`),
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#039;y&#039;)&lt;/script&gt;"
    );
  });

  it("stringifies non-string input", () => {
    assert.equal(escapeHtml(42), "42");
  });
});

describe("isStaleSnapshot", () => {
  it("is stale when freshness status is stale", () => {
    assert.equal(
      isStaleSnapshot({ freshness: { status: "stale" } }),
      true
    );
  });

  it("is stale when the source marked it stale", () => {
    assert.equal(isStaleSnapshot({ stale: true }), true);
  });

  it("is stale when expiresAt is in the past", () => {
    assert.equal(
      isStaleSnapshot({ expiresAt: "2000-01-01T00:00:00.000Z" }),
      true
    );
  });

  it("is not stale for a fresh snapshot", () => {
    assert.equal(
      isStaleSnapshot({
        freshness: { status: "fresh" },
        stale: false,
        expiresAt: "2999-01-01T00:00:00.000Z"
      }),
      false
    );
  });
});

describe("isSameSnapshot", () => {
  const base = {
    provider: "anthropic",
    agent: "claude-code",
    windowType: "weekly",
    observedAt: "2026-08-13T00:00:00.000Z"
  };

  it("matches identical provider/agent/window/observedAt", () => {
    assert.equal(isSameSnapshot(base, { ...base }), true);
  });

  it("does not match when the window type differs", () => {
    assert.equal(
      isSameSnapshot(base, { ...base, windowType: "session_5h" }),
      false
    );
  });

  it("does not match when either snapshot is missing", () => {
    assert.equal(isSameSnapshot(base, undefined), false);
    assert.equal(isSameSnapshot(undefined, base), false);
  });
});

describe("hasUsableResetAt", () => {
  it("accepts future reset timestamps", () => {
    assert.equal(
      hasUsableResetAt({ resetAt: "2999-01-01T00:00:00.000Z" }),
      true
    );
  });

  it("rejects missing, invalid, or past reset timestamps", () => {
    assert.equal(hasUsableResetAt({}), false);
    assert.equal(hasUsableResetAt({ resetAt: "not-a-date" }), false);
    assert.equal(
      hasUsableResetAt({ resetAt: "2000-01-01T00:00:00.000Z" }),
      false
    );
  });
});

describe("mergeSnapshotResetTiming", () => {
  it("borrows a future reset for the same window", () => {
    const snapshot = {
      provider: "anthropic",
      agent: "claude-desktop",
      windowType: "weekly",
      observedAt: "2026-08-20T00:00:00.000Z"
    };

    const merged = mergeSnapshotResetTiming(snapshot, [
      {
        provider: "anthropic",
        agent: "claude-code",
        windowType: "weekly",
        observedAt: "2026-08-20T00:00:00.000Z",
        resetAt: "2999-01-01T00:00:00.000Z",
        expiresAt: "2000-01-01T00:00:00.000Z"
      }
    ]);

    assert.equal(merged.resetAt, "2999-01-01T00:00:00.000Z");
  });

  it("does not borrow freshness expiry as reset timing", () => {
    const snapshot = {
      provider: "anthropic",
      agent: "claude-desktop",
      windowType: "weekly",
      observedAt: "2026-08-20T00:00:00.000Z"
    };

    const merged = mergeSnapshotResetTiming(snapshot, [
      {
        provider: "anthropic",
        agent: "claude-desktop",
        windowType: "weekly",
        observedAt: "2026-08-20T00:00:00.000Z",
        expiresAt: "2999-01-01T00:00:00.000Z"
      }
    ]);

    assert.equal(merged.resetAt, undefined);
  });
});

describe("mergeClaudeSnapshots", () => {
  it("keeps winner percentages while adding reset timing from another source", () => {
    const desktopSnapshot = {
      provider: "anthropic",
      agent: "claude-desktop",
      windowType: "session_5h",
      remainingPercent: 26,
      observedAt: "2026-08-20T00:00:00.000Z"
    };

    const [merged] = mergeClaudeSnapshots([desktopSnapshot], [
      { snapshots: [desktopSnapshot] },
      {
        snapshots: [
          {
            provider: "anthropic",
            agent: "claude-code",
            windowType: "session_5h",
            remainingPercent: 100,
            observedAt: "2026-08-20T00:00:00.000Z",
            resetAt: "2999-01-01T00:00:00.000Z"
          }
        ]
      }
    ]);

    assert.equal(merged.remainingPercent, 26);
    assert.equal(merged.resetAt, "2999-01-01T00:00:00.000Z");
  });
});

describe("primary window and status", () => {
  const session = { windowType: "session_5h", remainingPercent: 90, status: "healthy" };
  const weekly = { windowType: "weekly", remainingPercent: 5, status: "critical" };

  it("keeps the headline and its status on the 5h window", () => {
    const primary = selectPrimarySnapshot({
      primarySnapshot: weekly,
      snapshots: [weekly, session]
    });

    assert.equal(primary, session);
    assert.equal(snapshotStatus(primary), "healthy");
    assert.equal(isLowQuotaSnapshot(weekly), true);
  });

  it("leads with an exhausted window while the 5h window is healthy", () => {
    const empty = {
      ...weekly,
      remainingPercent: 0,
      resetAt: "2999-01-02T00:00:00.000Z"
    };
    const emptySession = {
      ...session,
      remainingPercent: 0,
      resetAt: "2999-01-01T00:00:00.000Z",
      status: "critical"
    };

    assert.equal(selectPrimarySnapshot({ snapshots: [session, empty] }), empty);
    assert.equal(isExhaustedSnapshot(empty), true);
    assert.equal(isExhaustedSnapshot(weekly), false);
    assert.equal(selectPrimarySnapshot({ snapshots: [emptySession, empty] }), empty);

    const expired = { ...empty, expiresAt: "2020-01-01T00:00:00.000Z" };
    assert.equal(selectPrimarySnapshot({ snapshots: [session, expired] }), session);
  });

  it("falls back to weekly when there is no 5h window", () => {
    assert.equal(selectPrimarySnapshot({ snapshots: [weekly] }), weekly);
  });

  it("treats a reading that expired after loading as stale, not low", () => {
    const expired = { ...weekly, expiresAt: "2020-01-01T00:00:00.000Z" };

    assert.equal(snapshotStatus(expired), "stale");
    assert.equal(isLowQuotaSnapshot(expired), false);
    assert.equal(snapshotStatus(undefined), "unknown");
  });

  it("gives the merged Claude card the status of its displayed window", () => {
    const merged = buildDisplayAgents(
      [
        { agent: "claude-code", status: "critical", snapshots: [weekly], primarySnapshot: weekly },
        { agent: "claude-desktop", status: "healthy", snapshots: [session], primarySnapshot: session }
      ],
      "cli"
    ).find((agent) => agent.agent === "claude");

    assert.equal(merged.primarySnapshot.windowType, "session_5h");
    assert.equal(merged.status, "healthy");
  });
});

describe("normalizeClaudeSources", () => {
  it("defaults to desktop-only when nothing is set", () => {
    assert.deepEqual(
      normalizeClaudeSources({}, defaultOnboardingPreferences().claudeSources),
      { cli: false, desktop: true }
    );
  });

  it("falls back to desktop if both sources would otherwise be off", () => {
    assert.deepEqual(
      normalizeClaudeSources(
        { claudeSources: { cli: false, desktop: false } },
        defaultOnboardingPreferences().claudeSources
      ),
      { cli: false, desktop: true }
    );
  });

  it("honors an explicit cli-only selection", () => {
    assert.deepEqual(
      normalizeClaudeSources(
        { claudeSources: { cli: true, desktop: false } },
        defaultOnboardingPreferences().claudeSources
      ),
      { cli: true, desktop: false }
    );
  });
});

describe("normalizeOnboardingPreferences", () => {
  it("returns defaults for missing input", () => {
    assert.deepEqual(normalizeOnboardingPreferences(undefined), {
      agents: { claude: true, codex: true },
      claudeSources: { cli: false, desktop: true },
      claudeSource: "desktop",
      completed: false
    });
  });
});

describe("preferredClaudeDashboardSource / pickPrimaryClaudeAgent", () => {
  const freshCliAgent = {
    agent: "claude-code",
    primarySnapshot: { source: "official_statusline", observedAt: "2026-08-20T00:00:00.000Z" }
  };
  const freshDesktopAgent = {
    agent: "claude-desktop",
    primarySnapshot: { source: "local_quota_snapshot", observedAt: "2026-08-19T00:00:00.000Z" }
  };

  it("has no preference before onboarding is completed", () => {
    assert.equal(preferredClaudeDashboardSource({ completed: false }), undefined);
  });

  it("prefers whichever source the user explicitly selected, even if it is older", () => {
    const olderCliAgent = {
      agent: "claude-code",
      primarySnapshot: { source: "official_statusline", observedAt: "2026-08-01T00:00:00.000Z" }
    };
    const cliPreference = normalizeOnboardingPreferences({
      completed: true,
      claudeSources: { cli: true, desktop: false }
    });

    assert.equal(preferredClaudeDashboardSource(cliPreference), "cli");
    assert.equal(
      pickPrimaryClaudeAgent(olderCliAgent, freshDesktopAgent, "cli"),
      olderCliAgent
    );
  });

  it("falls back to freshness comparison when there is no explicit preference", () => {
    assert.equal(
      pickPrimaryClaudeAgent(freshCliAgent, freshDesktopAgent, undefined),
      freshCliAgent
    );
  });
});

describe("filterAgentsByOnboarding / buildDisplayAgents", () => {
  const agents = [
    { agent: "codex", provider: "openai" },
    {
      agent: "claude-code",
      provider: "anthropic",
      subscriptionTier: "Pro",
      snapshots: [],
      primarySnapshot: { source: "official_statusline", observedAt: "2026-08-20T00:00:00.000Z" }
    },
    {
      agent: "claude-desktop",
      provider: "anthropic",
      snapshots: [],
      primarySnapshot: { source: "local_quota_snapshot", observedAt: "2026-08-19T00:00:00.000Z" }
    }
  ];

  it("hides the CLI workflow when onboarding selected desktop-only", () => {
    const preferences = normalizeOnboardingPreferences({
      completed: true,
      claudeSources: { cli: false, desktop: true }
    });
    const visible = filterAgentsByOnboarding(agents, preferences).map((agent) => agent.agent);

    assert.deepEqual(visible, ["codex", "claude-desktop"]);
  });

  it("uses the newer reading when both Claude sources are selected", () => {
    const preferences = normalizeOnboardingPreferences({
      completed: true,
      claudeSources: { cli: true, desktop: true }
    });
    const visible = filterAgentsByOnboarding(agents, preferences);
    const merged = buildDisplayAgents(
      visible,
      preferredClaudeDashboardSource(preferences)
    ).find((agent) => agent.agent === "claude");

    assert.equal(visible.length, 3);
    assert.equal(merged.primarySnapshot.source, "official_statusline");
  });

  it("merges Claude Code and Claude Desktop into one card honoring the selected source", () => {
    const preferences = normalizeOnboardingPreferences({
      completed: true,
      claudeSources: { cli: true, desktop: false }
    });
    const merged = buildDisplayAgents(
      agents,
      preferredClaudeDashboardSource(preferences)
    ).find((agent) => agent.agent === "claude");

    assert.equal(merged.primarySnapshot.source, "official_statusline");
    assert.equal(merged.subscriptionTier, "Pro");
  });
});

describe("staleReasonLabel", () => {
  const tx = createI18n(() => "en").tx;
  const txZh = createI18n(() => "zh").tx;

  it("resolves the same English source string to the same Chinese wording regardless of caller", () => {
    const snapshot = { stale: true };

    assert.equal(staleReasonLabel(snapshot, tx), "marked as out of date by the source");
    assert.equal(staleReasonLabel(snapshot, txZh), "数据来源标记为较旧");
  });

  it("mentions a passed reset only when the source reported one", () => {
    const expired = { freshness: { reason: "expired" } };

    assert.equal(staleReasonLabel(expired, tx), "needs a refresh");
    assert.equal(
      staleReasonLabel({ ...expired, resetAt: "2020-01-01T00:00:00.000Z" }, tx),
      "past the reported reset time"
    );
  });
});

describe("Codex reset credit helpers", () => {
  const now = Date.parse("2026-09-12T00:00:00.000Z");
  const credits = [
    {
      resetType: "codexRateLimits",
      status: "available",
      expiresAt: "2026-09-15T00:00:00.000Z"
    },
    {
      resetType: "codexRateLimits",
      status: "available",
      expiresAt: "2026-09-13T00:00:00.000Z"
    },
    {
      resetType: "codexRateLimits",
      status: "used",
      expiresAt: "2026-09-14T00:00:00.000Z"
    },
    {
      resetType: "codexRateLimits",
      status: "available",
      expiresAt: "2026-09-01T00:00:00.000Z"
    }
  ];

  it("normalizes reminder preferences", () => {
    assert.deepEqual(
      normalizeCodexResetCreditReminderPreferences({
        enabled: true,
        daysBefore: 99
      }),
      { enabled: true, daysBefore: [30] }
    );
    assert.deepEqual(
      normalizeCodexResetCreditReminderPreferences({
        enabled: true,
        daysBefore: [3, "1", 3, 99]
      }),
      { enabled: true, daysBefore: [1, 3, 30] }
    );
  });

  it("sorts only future available reset credits", () => {
    assert.deepEqual(
      availableCodexResetCredits(credits, now).map((credit) => credit.expiresAt),
      ["2026-09-13T00:00:00.000Z", "2026-09-15T00:00:00.000Z"]
    );
  });

  it("reports when the next reset credit is inside the reminder window", () => {
    const reminder = codexResetCreditReminderState(
      credits,
      { enabled: true, daysBefore: [1, 3] },
      now
    );

    assert.equal(reminder.count, 2);
    assert.equal(reminder.daysUntilNext, 1);
    assert.equal(reminder.withinReminder, true);
  });

  it("does not warn for reset credits outside all selected reminder windows", () => {
    const reminder = codexResetCreditReminderState(
      credits,
      { enabled: true, daysBefore: [1] },
      Date.parse("2026-09-11T00:00:00.000Z")
    );

    assert.equal(reminder.withinReminder, false);
  });
});

describe("agentSubscriptionTier", () => {
  it("uses the agent-level tier before looking at quota labels", () => {
    assert.equal(
      agentSubscriptionTier({
        subscriptionTier: "Pro"
      }),
      "Pro"
    );
  });

  it("extracts a compact tier label from Codex plan labels", () => {
    assert.equal(
      agentSubscriptionTier({
        primarySnapshot: {
          planLabel: "codex prolite"
        },
        snapshots: []
      }),
      "Pro Lite"
    );
  });

  it("does not treat generic source labels as subscription tiers", () => {
    assert.equal(
      agentSubscriptionTier({
        primarySnapshot: {
          planLabel: "Claude Desktop usage history"
        },
        snapshots: [
          {
            planLabel: "Codex weekly quota"
          }
        ]
      }),
      undefined
    );
  });
});

describe("readinessDisplayName", () => {
  it("translates known display names only in Chinese", () => {
    assert.equal(readinessDisplayName({ displayName: "Mode" }, "en"), "Mode");
    assert.equal(readinessDisplayName({ displayName: "Mode" }, "zh"), "模式");
  });
});

describe("Claude Code connection", () => {
  it("is broken only when AIQD's own script cannot run", () => {
    const connected = { statusLineManagedByApp: true, shimExists: true };

    assert.equal(isClaudeConnectionBroken(connected), false);
    assert.equal(isClaudeConnectionBroken({ ...connected, shimIssue: "target_missing" }), true);
    assert.equal(isClaudeConnectionBroken({ ...connected, shimExists: false }), true);
    assert.equal(isClaudeConnectionBroken({ statusLineManagedByApp: false }), false);
    assert.equal(isClaudeConnectionBroken(undefined), false);
  });
});

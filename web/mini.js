import {
  applyMeterValues,
  codexResetCreditReminderState,
  codexResetCreditReminderStorageKey,
  buildDisplayAgents as sharedBuildDisplayAgents,
  createI18n,
  defaultCodexResetCreditReminderPreferences,
  escapeHtml,
  filterAgentsByOnboarding as sharedFilterAgentsByOnboarding,
  formatUsed as sharedFormatUsed,
  hasSnapshotMeterValue as hasMeterValue,
  isSameSnapshot,
  isStaleSnapshot,
  languageStorageKey,
  reportLanguageToDesktop,
  loadFirstRunOnboardingPreferences,
  mergeClaudeSnapshots,
  mergeSnapshotResetTiming,
  normalizeCodexResetCreditReminderPreferences,
  preferredClaudeDashboardSource as sharedPreferredClaudeDashboardSource,
  selectPrimarySnapshot,
  readinessDisplayName as sharedReadinessDisplayName,
  resolveInitialLanguage,
  shouldShowAgentFamily as sharedShouldShowAgentFamily,
  shouldShowClaudeCliWorkflow as sharedShouldShowClaudeCliWorkflow,
  shouldShowClaudeDesktopWorkflow as sharedShouldShowClaudeDesktopWorkflow,
  isExhaustedSnapshot,
  isLowQuotaSnapshot,
  snapshotStatus,
  snapshotMeterValue as meterValue,
  staleReasonLabel as sharedStaleReasonLabel
} from "./shared.js";

let currentLanguage = resolveInitialLanguage();
const { tx, locale, compactNumber, formatRelative } = createI18n(
  () => currentLanguage
);

const state = {
  agents: [],
  codexResetCreditReminderPreferences:
    defaultCodexResetCreditReminderPreferences(),
  generatedAt: undefined,
  isRefreshing: false,
  lastError: undefined,
  onboardingPreferences: undefined,
  refreshRuns: [],
  setupStatus: undefined,
  trialReadiness: undefined
};

const elements = {
  footer: document.querySelector("#mini-footer"),
  grid: document.querySelector("#mini-grid"),
  languageToggle: document.querySelector("#mini-language-toggle"),
  refreshButton: document.querySelector('[data-desktop-action="refresh"]'),
  shell: document.querySelector(".mini-shell")
};

const refreshIntervalMs = 15_000;
const mode = new URLSearchParams(window.location.search).get("mode") ?? "panel";

elements.shell.dataset.mode = mode;

elements.languageToggle?.addEventListener("click", () => {
  currentLanguage = currentLanguage === "zh" ? "en" : "zh";
  window.localStorage?.setItem(languageStorageKey, currentLanguage);
  reportLanguageToDesktop(currentLanguage);
  render();
});

document.addEventListener("click", async (event) => {
  const target = event.target;

  if (!(target instanceof Element)) {
    return;
  }

  const control = target.closest("[data-desktop-action]");

  if (!(control instanceof HTMLElement)) {
    return;
  }

  await runDesktopAction(control);
});

document.addEventListener("keydown", async (event) => {
  if (event.key === "Escape") {
    await window.aiqdDesktop?.hideCurrentWindow();
    return;
  }

  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  const target = event.target;

  if (!(target instanceof Element)) {
    return;
  }

  const control = target.closest("[data-desktop-action]");

  if (!(control instanceof HTMLElement) || control instanceof HTMLButtonElement) {
    return;
  }

  event.preventDefault();
  await runDesktopAction(control);
});

async function runDesktopAction(control) {
  const action = control.dataset.desktopAction;
  const target = control.dataset.dashboardTarget;

  if (action === "refresh") {
    await refreshNow();
    return;
  }

  if (action === "dashboard") {
    await openDashboardTarget(control.dataset.dashboardView ?? "dashboard", target);
  }

  if (action === "settings") {
    await openDashboardTarget("settings", target);
  }

  if (action === "doctor") {
    await openDashboardTarget("doctor", target);
  }

  if (action === "widget") {
    await window.aiqdDesktop?.toggleWidget();
  }

  if (action === "hide") {
    await window.aiqdDesktop?.hideCurrentWindow();
  }
}

async function openDashboardTarget(view, target) {
  if (window.aiqdDesktop) {
    await window.aiqdDesktop.openDashboard(view, target);
    return;
  }

  window.location.href = dashboardHref(view, target);
}

function dashboardHref(view, target) {
  const hash = target ? `#${encodeURIComponent(target)}` : "";

  return `/?view=${encodeURIComponent(view)}${hash}`;
}

function applyStaticTranslations() {
  document.documentElement.lang = currentLanguage === "zh" ? "zh-Hans" : "en";
  document.title = tx("AI Agent Quota Mini", "AI Agent Quota Mini");

  if (elements.languageToggle instanceof HTMLButtonElement) {
    elements.languageToggle.textContent = currentLanguage === "zh" ? "EN" : "中";
  }

  for (const item of document.querySelectorAll("[data-i18n-en]")) {
    item.textContent =
      currentLanguage === "zh" ? item.dataset.i18nZh : item.dataset.i18nEn;
  }

  for (const item of document.querySelectorAll("[data-i18n-title-en]")) {
    const value =
      currentLanguage === "zh"
        ? item.dataset.i18nTitleZh
        : item.dataset.i18nTitleEn;

    if (value) {
      item.setAttribute("title", value);
    }
  }

  for (const item of document.querySelectorAll("[data-i18n-aria-label-en]")) {
    const value =
      currentLanguage === "zh"
        ? item.dataset.i18nAriaLabelZh
        : item.dataset.i18nAriaLabelEn;

    if (value) {
      item.setAttribute("aria-label", value);
    }
  }
}

reportLanguageToDesktop(currentLanguage);
await load();
window.setInterval(load, refreshIntervalMs);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void load();
  }
});

async function load(options = {}) {
  const allowRefresh = options.allowRefresh ?? true;
  currentLanguage = resolveInitialLanguage();

  try {
    const [
      agentsPayload,
      onboardingPreferences,
      refreshRunsPayload,
      setupPayload,
      trialReadinessPayload
    ] = await Promise.all([
      fetchJson("/api/agents"),
      loadFirstRunOnboardingPreferences(),
      fetchJson("/api/refresh-runs"),
      fetchJson("/api/setup/claude-statusline"),
      fetchJson("/api/trial-readiness")
    ]);

    state.agents = agentsPayload.agents ?? [];
    state.codexResetCreditReminderPreferences =
      loadCodexResetCreditReminderPreferences();
    state.generatedAt = agentsPayload.generatedAt;
    state.lastError = undefined;
    state.onboardingPreferences = onboardingPreferences;
    state.refreshRuns = refreshRunsPayload.runs ?? [];
    state.setupStatus = setupPayload.status;
    state.trialReadiness = trialReadinessPayload.readiness;

    if (
      allowRefresh &&
      state.setupStatus?.latestHasRateLimits &&
      hasClaudeWaitingState(state.agents)
    ) {
      await fetchJson("/api/refresh", { method: "POST" });
      await load({ allowRefresh: false });
      return;
    }

    render();
  } catch {
    renderError();
  }
}

function render() {
  applyStaticTranslations();
  const agents = sortAgents(buildDisplayAgents(filterAgentsByOnboarding(state.agents)));
  const previousMeterValues = readMiniMeterValues();

  if (agents.length === 0) {
    elements.grid.innerHTML = `<p class="mini-empty">${escapeHtml(
      tx("No tools selected", "尚未选择工具")
    )}</p>`;
  } else {
    elements.grid.innerHTML = agents.map(renderAgent).join("");
    applyMeterValues(elements.grid);
  }

  animateMiniMeterChanges(previousMeterValues);

  renderFooter();
}

function readMiniMeterValues() {
  const values = new Map();

  for (const card of elements.grid.querySelectorAll(".mini-agent")) {
    const agentId = card.dataset.agentId;

    for (const meter of card.querySelectorAll("[data-quota-meter]")) {
      const value = meter.style.getPropertyValue("--value");
      if (agentId && value) {
        values.set(`${agentId}:${meter.dataset.quotaMeter}`, value.trim());
      }
    }
  }

  return values;
}

function animateMiniMeterChanges(previousValues) {
  for (const card of elements.grid.querySelectorAll(".mini-agent")) {
    const agentId = card.dataset.agentId;

    for (const meter of card.querySelectorAll("[data-quota-meter]")) {
      const previousValue = previousValues.get(
        `${agentId}:${meter.dataset.quotaMeter}`
      );
      const nextValue = meter.style.getPropertyValue("--value").trim();

      if (!previousValue || previousValue === nextValue) {
        continue;
      }

      meter.style.setProperty("--value", previousValue);
      void meter.offsetWidth;
      window.requestAnimationFrame(() => {
        if (meter.isConnected) {
          meter.style.setProperty("--value", nextValue);
        }
      });
    }
  }
}

function filterAgentsByOnboarding(agents) {
  return sharedFilterAgentsByOnboarding(agents, state.onboardingPreferences);
}

function shouldShowAgentFamily(family) {
  return sharedShouldShowAgentFamily(family, state.onboardingPreferences);
}

function shouldShowClaudeDesktopWorkflow() {
  return sharedShouldShowClaudeDesktopWorkflow(state.onboardingPreferences);
}

function shouldShowClaudeCliWorkflow() {
  return sharedShouldShowClaudeCliWorkflow(state.onboardingPreferences);
}

// Mirrors app.js: Claude Code CLI and Claude Desktop report the same
// underlying account, so the mini panel shows one auto-picked Claude card
// instead of two, same as the main dashboard. Honors the same onboarding
// source preference as the dashboard, via the shared implementation.
function buildDisplayAgents(agents) {
  return sharedBuildDisplayAgents(
    agents,
    sharedPreferredClaudeDashboardSource(state.onboardingPreferences)
  );
}

function renderAgent(agent) {
  const primary = selectPrimarySnapshot(agent);
  const status = snapshotStatus(primary);
  const guidance = primary ? undefined : emptyStateGuidance(agent);
  const detail = primary ? agentDetail(primary) : guidance.detail;
  const label = primary ? primaryLabel(primary) : guidance.label;

  return `
    <article
      class="mini-agent ${escapeHtml(status)}"
      data-agent-id="${escapeHtml(agent.agent)}"
      title="${escapeHtml(detail)}"
    >
      <div class="mini-agent-top">
        <span
          class="status-dot ${escapeHtml(status)}"
          role="img"
          aria-label="${escapeHtml(snapshotStatusLabel(primary))}"
          title="${escapeHtml(snapshotStatusLabel(primary))}"
        ></span>
        <strong>${escapeHtml(agent.shortName ?? agent.displayName)}</strong>
        <span class="mini-remaining">${formatRemaining(primary)}</span>
      </div>
      <div class="mini-primary-label">${escapeHtml(label)}</div>
      <div class="mini-meter" aria-hidden="true">
        <div
          class="mini-meter-fill ${escapeHtml(status)}"
          data-quota-meter="primary"
          data-meter-value="${meterValue(primary)}"
        ></div>
      </div>
      <div class="mini-window-list">${renderWindowRows(agent, primary)}</div>
      <div class="mini-detail">${escapeHtml(detail)}</div>
      ${renderMiniResetCreditSummary(agent)}
    </article>
  `;
}

async function refreshNow() {
  if (state.isRefreshing) {
    return;
  }

  state.isRefreshing = true;
  renderFooter();

  try {
    await fetchJson("/api/refresh", { method: "POST" });
    await load({ allowRefresh: false });
  } catch {
    state.lastError = tx("Couldn’t check local data", "无法检查本地数据");
    renderError();
  } finally {
    state.isRefreshing = false;
    renderFooter();
  }
}

function renderError() {
  elements.grid.innerHTML = `
    <article class="mini-agent unknown">
      <div class="mini-agent-top">
        <span class="status-dot unknown" aria-hidden="true"></span>
        <strong>${escapeHtml(tx("Offline", "离线"))}</strong>
        <span class="mini-remaining">--</span>
      </div>
      <div class="mini-primary-label">${escapeHtml(tx("offline", "离线"))}</div>
      <div class="mini-window-list">
        <div class="mini-empty-state">
          <strong>${escapeHtml(tx("Local service unavailable", "本地服务不可用"))}</strong>
          <span>${escapeHtml(tx("Restart the dashboard", "重启仪表盘"))}</span>
        </div>
      </div>
      <div class="mini-detail">${escapeHtml(tx("Waiting for local service", "等待本地服务"))}</div>
    </article>
  `;
  state.lastError =
    state.lastError ?? tx("Local service unavailable", "本地服务不可用");
  renderFooter();
}

function renderFooter() {
  const footer = footerState();
  elements.footer.textContent = footer.text;
  elements.footer.className = `mini-footer ${footer.kind}`;

  if (footer.title) {
    elements.footer.title = footer.title;
  } else {
    elements.footer.removeAttribute("title");
  }

  if (footer.action) {
    elements.footer.dataset.desktopAction = footer.action;
    if (footer.target) {
      elements.footer.dataset.dashboardTarget = footer.target;
    } else {
      delete elements.footer.dataset.dashboardTarget;
    }
    elements.footer.setAttribute("role", "button");
    elements.footer.setAttribute("tabindex", "0");
    elements.footer.setAttribute("aria-label", footer.ariaLabel ?? footer.text);
  } else {
    delete elements.footer.dataset.desktopAction;
    delete elements.footer.dataset.dashboardTarget;
    elements.footer.removeAttribute("role");
    elements.footer.removeAttribute("tabindex");
    elements.footer.removeAttribute("aria-label");
  }

  if (elements.refreshButton instanceof HTMLButtonElement) {
    elements.refreshButton.disabled = state.isRefreshing;
    elements.refreshButton.classList.toggle("is-spinning", state.isRefreshing);
  }
}

function showsDemoData() {
  return filterAgentsByOnboarding(state.agents).some(
    (agent) => agent.primarySnapshot?.source === "demo"
  );
}

function footerState() {
  if (state.isRefreshing) {
    return {
      kind: "pending",
      text: tx("Checking local data…", "正在检查本地数据…")
    };
  }

  if (state.lastError) {
    return {
      kind: "warning",
      text: state.lastError
    };
  }

  const latestRun = latestRefreshRun();

  if ((latestRun?.errors?.length ?? 0) > 0) {
    return {
      action: "doctor",
      ariaLabel: tx("Open Connections to review the refresh warning", "打开连接状态查看刷新提醒"),
      kind: "warning",
      target: "refresh-run-list",
      text: tx("Check finished with warnings - open Connections", "检查完成，但有提醒 - 打开连接状态"),
      title: refreshRunTitle(latestRun)
    };
  }

  if (showsDemoData()) {
    return {
      kind: "info",
      text: tx("Demo data - not your quota", "演示数据，不是你的真实额度")
    };
  }

  if (needsStrictReadinessSetup()) {
    const setup = strictReadinessProgress();

    if (latestRun && latestRun.snapshotsSaved > 0) {
      return {
        action: setup.action,
        ariaLabel: readinessActionLabel(
          setup.action,
          tx("finish local source setup", "完成本地数据来源设置")
        ),
        kind: "info",
        target: setup.target,
        text: tx(
          "{ready}/{total} ready - finish {missing}",
          "{ready}/{total} 就绪 - 完成 {missing}",
          {
            missing: setup.missingText,
            ready: setup.ready,
            total: setup.total
          }
        ),
        title: [setup.title, refreshRunTitle(latestRun)].join("\n")
      };
    }

    return {
      action: setup.action,
      ariaLabel: readinessActionLabel(
        setup.action,
        tx("connect a local source", "连接本地数据来源")
      ),
      kind: "info",
      target: setup.target,
      text: tx(
        "{ready}/{total} ready - finish {missing}",
        "{ready}/{total} 就绪 - 完成 {missing}",
        {
          missing: setup.missingText,
          ready: setup.ready,
          total: setup.total
        }
      ),
      title: latestRun ? [setup.title, refreshRunTitle(latestRun)].join("\n") : setup.title
    };
  }

  const visibleAgents = filterAgentsByOnboarding(state.agents);

  if (!state.trialReadiness && needsRealDataSetup(visibleAgents)) {
    const setup = setupProgress(visibleAgents);

    return {
      action: "settings",
      ariaLabel: tx("Open Settings to connect a local source", "打开设置连接本地数据来源"),
      kind: "info",
      target: setup.target,
      text: tx(
        "{ready}/{total} ready - finish {missing}",
        "{ready}/{total} 就绪 - 完成 {missing}",
        {
          missing: setup.missingText,
          ready: setup.ready,
          total: setup.total
        }
      ),
      title: latestRun ? [setup.title, refreshRunTitle(latestRun)].join("\n") : setup.title
    };
  }

  if (hasClaudeWaitingState(visibleAgents)) {
    return {
      action: state.setupStatus?.statusLineManagedByApp ? undefined : "settings",
      ariaLabel: tx("Open Settings for Claude Code setup", "打开设置配置 Claude Code"),
      kind: "info",
      target: "settings-content",
      text: state.setupStatus?.statusLineManagedByApp
        ? tx("Claude listening", "正在监听 Claude")
        : tx("Claude setup needed", "需要设置 Claude"),
      title: latestRun ? refreshRunTitle(latestRun) : undefined
    };
  }

  if (latestRun) {
    return {
      kind: "success",
      text: tx("{snapshots} - updated {time}", "{snapshots} - 更新于 {time}", {
        snapshots: snapshotCountText(latestRun.snapshotsSaved),
        time: formatRelative(latestRun.observedAt)
      }),
      title: refreshRunTitle(latestRun)
    };
  }

  return {
    kind: "success",
    text: tx("Last checked {time}", "上次检查：{time}", {
      time: formatRelative(state.generatedAt)
    })
  };
}

function readinessActionLabel(action, reason) {
  return action === "doctor"
    ? tx("Open Connections to {reason}", "打开连接状态以{reason}", { reason })
    : tx("Open Settings to {reason}", "打开设置以{reason}", { reason });
}

function latestRefreshRun() {
  return state.refreshRuns
    .slice()
    .sort((left, right) => Date.parse(right.observedAt) - Date.parse(left.observedAt))[0];
}

function loadCodexResetCreditReminderPreferences() {
  try {
    return normalizeCodexResetCreditReminderPreferences(
      JSON.parse(
        window.localStorage?.getItem(codexResetCreditReminderStorageKey) ?? "null"
      )
    );
  } catch {
    return defaultCodexResetCreditReminderPreferences();
  }
}

function snapshotCountText(count) {
  return tx("{count} snapshot{plural}", "{count} 个快照", {
    count,
    plural: count === 1 ? "" : "s"
  });
}

function refreshRunTitle(run) {
  const lines = [
    tx("Last checked {time}", "上次检查：{time}", {
      time: formatRelative(run.observedAt)
    }),
    tx(
      "{snapshots} snapshots / {usage} usage events / {doctor} doctor checks / {reset} reset events",
      "{snapshots} 个快照 / {usage} 条使用事件 / {doctor} 条诊断检查 / {reset} 条重置事件",
      {
        doctor: run.doctorChecksSaved,
        reset: run.resetEventsSaved,
        snapshots: run.snapshotsSaved,
        usage: run.usageEventsSaved
      }
    )
  ];

  if (run.errors?.length > 0) {
    lines.push(...run.errors);
  }

  return lines.join("\n");
}

function renderWindowRows(agent, primary) {
  const snapshots = prioritizeSnapshots(agent.snapshots ?? [], primary);

  if (snapshots.length === 0) {
    const guidance = emptyStateGuidance(agent);

    return `
      <div class="mini-empty-state">
        <strong>${escapeHtml(guidance.title)}</strong>
        <span>${escapeHtml(guidance.detail)}</span>
        <button
          class="mini-action"
          type="button"
          data-desktop-action="${escapeHtml(guidance.action)}"
          ${guidance.target ? `data-dashboard-target="${escapeHtml(guidance.target)}"` : ""}
        >${escapeHtml(guidance.actionLabel)}</button>
      </div>
    `;
  }

  const secondarySnapshots = snapshots.filter(
    (snapshot) => !isSameSnapshot(snapshot, primary)
  );

  if (secondarySnapshots.length === 0) {
    return "";
  }

  const visibleSnapshots = secondarySnapshots.slice(0, 1);
  const rows = visibleSnapshots.map(renderWindowRow).join("");
  const hiddenCount = secondarySnapshots.length - visibleSnapshots.length;
  const more =
    hiddenCount > 0
      ? `<div class="mini-window-more">${escapeHtml(
          tx("+{count} more {unit}", "另有 {count} 个{unit}", {
            count: hiddenCount,
            unit: tx(hiddenCount === 1 ? "window" : "windows", "窗口")
          })
        )}</div>`
      : "";

  return rows + more;
}

function renderMiniResetCreditSummary(agent) {
  if (agent.provider !== "openai" || agent.agent !== "codex") {
    return "";
  }

  const reminder = codexResetCreditReminderState(
    agent.resetCredits,
    state.codexResetCreditReminderPreferences
  );

  if (reminder.count === 0) {
    return "";
  }

  const statusClass = reminder.withinReminder ? "warning" : "healthy";
  const countText = tx("Resets x{count}", "重置额度 {count} 次", {
    count: reminder.count
  });
  const expiryText = reminder.withinReminder
    ? tx("Next expires in {days}d", "最近 {days} 天后到期", {
        count: reminder.count,
        days: reminder.daysUntilNext
      })
    : tx("Next {time}", "最近 {time}", {
        time: formatTimestamp(reminder.nextCredit?.expiresAt)
      });

  return `
    <div
      class="mini-reset-credit ${escapeHtml(statusClass)}"
      title="${escapeHtml(miniResetCreditTitle(reminder))}"
    >
      <span class="mini-reset-credit-count">${escapeHtml(countText)}</span>
      <span class="mini-reset-credit-expiry">${escapeHtml(expiryText)}</span>
    </div>
  `;
}

function miniResetCreditTitle(reminder) {
  return tx(
    "{count} Codex reset credits. Next expires {time}.",
    "{count} 个 Codex 重置额度。最近到期：{time}。",
    {
      count: reminder.count,
      time: formatTimestamp(reminder.nextCredit?.expiresAt, { long: true })
    }
  );
}

function renderWindowRow(snapshot) {
  const timing = snapshotTimingDetail(snapshot);
  const timingTitle = snapshotTimingTitle(snapshot);
  const status = snapshotStatus(snapshot);
  const used = status === "stale" ? "" : formatUsedText(snapshot);
  const windowText = windowLabel(snapshot.windowType);
  const heading = isLowQuotaSnapshot(snapshot)
    ? `${windowText} · ${snapshotStatusLabel(snapshot)}`
    : windowText;
  const detailParts = [
    used ? tx("{amount} used", "已用 {amount}", { amount: used }) : "",
    status === "stale" ? compactObservedText(snapshot) : timing
  ].filter(Boolean);

  return `
    <div class="mini-window-row ${escapeHtml(status)}" title="${escapeHtml(timingTitle)}">
      <div class="mini-window-heading">
        <span>${escapeHtml(heading)}</span>
        <strong>${escapeHtml(formatRemainingText(snapshot))}</strong>
      </div>
      ${renderWindowMeter(snapshot)}
      <div class="mini-window-meta">
        <span>${escapeHtml(detailParts.join(" • "))}</span>
      </div>
    </div>
  `;
}

function renderWindowMeter(snapshot) {
  if (!hasMeterValue(snapshot)) {
    return "";
  }

  return `
    <div class="mini-window-meter" aria-hidden="true">
      <div
        class="mini-window-meter-fill ${escapeHtml(snapshotStatus(snapshot))}"
        data-quota-meter="${escapeHtml(snapshot.windowType)}"
        data-meter-value="${meterValue(snapshot)}"
      ></div>
    </div>
  `;
}

function prioritizeSnapshots(snapshots, primary) {
  if (!primary) {
    return snapshots;
  }

  const windowOrder = new Map([
    ["session_5h", 0],
    ["weekly", 1],
    ["daily", 2]
  ]);

  return [
    primary,
    ...snapshots
      .filter((snapshot) => !isSameSnapshot(snapshot, primary))
      .sort(
        (left, right) =>
          Number(isLowQuotaSnapshot(right)) - Number(isLowQuotaSnapshot(left)) ||
          (windowOrder.get(left.windowType) ?? 3) -
          (windowOrder.get(right.windowType) ?? 3)
      )
  ];
}

function hasClaudeWaitingState(agents) {
  return agents.some(
    (agent) =>
      (agent.agent === "claude-code" &&
        agent.emptyState?.reason === "waiting_for_statusline_data") ||
      (agent.agent === "claude-desktop" &&
        agent.emptyState?.reason === "waiting_for_desktop_data")
  );
}

function needsRealDataSetup(agents) {
  return agents.some((agent) => !agent.primarySnapshot);
}

function needsStrictReadinessSetup() {
  return Boolean(
    state.trialReadiness &&
      visibleReadinessChecks().some((check) => check.status === "fail")
  );
}

function strictReadinessProgress() {
  const checks = visibleReadinessChecks();
  const failedChecks = checks.filter((check) => check.status === "fail");
  const firstFailedCheck = failedChecks[0];
  const total = checks.length || filterAgentsByOnboarding(state.agents).length;
  const ready = checks.filter((check) => check.status === "pass").length;
  const missingText =
    failedChecks.map(readinessDisplayName).filter(Boolean).join(", ") ||
    tx("local usage data", "本地用量数据");
  const target = readinessCheckTarget(firstFailedCheck);

  return {
    action: target.action,
    missingText,
    ready,
    target: target.target,
    title: tx(
      "{ready}/{total} ready. Missing: {missing}.",
      "{ready}/{total} 已就绪。缺少：{missing}。",
      {
        missing: missingText,
        ready,
        total
      }
    ),
    total
  };
}

function visibleReadinessChecks() {
  const checks = state.trialReadiness?.checks ?? [];

  return checks.filter((check) => {
    if (check.agent === "codex") {
      return shouldShowAgentFamily("codex");
    }

    if (check.agent === "claude-code") {
      return shouldShowClaudeCliWorkflow();
    }

    if (check.agent === "claude-desktop") {
      return shouldShowClaudeDesktopWorkflow();
    }

    if (check.provider === "anthropic" || String(check.agent).startsWith("claude")) {
      return shouldShowAgentFamily("claude");
    }

    return true;
  });
}

function readinessCheckTarget(check) {
  if (check?.agent === "doctor") {
    return {
      action: "doctor",
      target: "doctor-list"
    };
  }

  if (check?.agent === "codex") {
    return {
      action: "settings",
      target: "codex-snapshot-content"
    };
  }

  if (check?.agent === "claude-code" || check?.agent === "claude-desktop") {
    return {
      action: "settings",
      target: "settings-content"
    };
  }

  return {
    action: "settings",
    target: "real-data-content"
  };
}

function readinessDisplayName(check) {
  return sharedReadinessDisplayName(check, currentLanguage);
}

function setupProgress(agents) {
  const claudeDesktopReady = Boolean(
    agents.find((agent) => agent.agent === "claude-desktop")?.primarySnapshot
  );
  const setupAgents = sortAgents(agents).filter((agent) =>
    ["codex", "claude-code", "claude-desktop"].includes(agent.agent)
  );
  const missing = setupAgents.filter((agent) =>
    agent.agent === "claude-code"
      ? !agent.primarySnapshot && !claudeDesktopReady
      : !agent.primarySnapshot
  );
  const total = setupAgents.length || agents.length;
  const ready = Math.max(total - missing.length, 0);
  const missingNames = missing.map((agent) => setupAgentName(agent)).filter(Boolean);
  const missingText =
    missingNames.length > 0 ? missingNames.join(", ") : tx("local usage data", "本地用量数据");
  const target = missing[0] ? setupAgentTarget(missing[0]) : undefined;

  return {
    missingText,
    ready,
    target,
    title: tx(
      "{ready}/{total} quota sources ready. Missing: {missing}.",
      "{ready}/{total} 个额度来源就绪。缺少：{missing}。",
      {
        missing: missingText,
        ready,
        total
      }
    ),
    total
  };
}

function setupAgentName(agent) {
  if (agent.agent === "codex") {
    return "Codex";
  }

  if (agent.agent === "claude-code") {
    if (agent.emptyState?.reason === "waiting_for_statusline_data") {
      return tx("Claude data", "Claude 数据");
    }

    return "Claude";
  }

  if (agent.agent === "claude-desktop") {
    return "Claude Desktop";
  }

  return agent.shortName ?? agent.displayName ?? agent.agent;
}

function setupAgentTarget(agent) {
  if (agent.agent === "codex") {
    return "codex-snapshot-content";
  }

  if (agent.agent === "claude-code" || agent.agent === "claude-desktop") {
    return "settings-content";
  }

  return "real-data-content";
}

function emptyStateGuidance(agent) {
  if (agent.emptyState?.reason === "waiting_for_statusline_data") {
    return {
      action: "settings",
      actionLabel: tx("Settings", "设置"),
      detail: tx("Open Claude Code once", "打开 Claude Code 一次"),
      label: tx("waiting", "等待中"),
      target: "settings-content",
      title: tx("Claude listening", "正在监听 Claude")
    };
  }

  if (agent.emptyState?.reason === "waiting_for_desktop_data") {
    return {
      action: "settings",
      actionLabel: tx("Settings", "设置"),
      detail: tx("Open Claude Desktop once", "打开 Claude Desktop 一次"),
      label: tx("waiting", "等待中"),
      target: "settings-content",
      title: tx("Claude Desktop listening", "正在监听 Claude Desktop")
    };
  }

  if (agent.emptyState?.reason === "adapter_error") {
    return {
      action: "doctor",
      actionLabel: tx("Connections", "连接状态"),
      detail: tx("Something went wrong - see details", "出了点问题，查看详情"),
      label: tx("check", "检查"),
      target: "doctor-list",
      title: tx("Scan failed", "扫描失败")
    };
  }

  if (agent.agent === "codex") {
    return {
      action: "settings",
      actionLabel: tx("Settings", "设置"),
      detail: tx("Use Codex once, then refresh", "先用一次 Codex，然后刷新"),
      label: tx("setup", "设置"),
      target: "codex-snapshot-content",
      title: tx("Codex needs setup", "Codex 需要设置")
    };
  }

  if (agent.agent === "claude-code") {
    return {
      action: "settings",
      actionLabel: tx("Settings", "设置"),
      detail: tx("Set up Claude Code, or use Claude Desktop instead", "设置 Claude Code，或改用 Claude Desktop"),
      label: tx("setup", "设置"),
      target: "settings-content",
      title: tx("Claude needs setup", "Claude 需要设置")
    };
  }

  if (agent.agent === "claude-desktop") {
    return {
      action: "settings",
      actionLabel: tx("Open Claude Desktop", "打开 Claude Desktop"),
      detail: tx("No install needed, just open it once", "不需要安装，打开一次即可"),
      label: tx("optional", "可选"),
      target: "settings-content",
      title: tx("Claude Desktop data pending", "等待 Claude Desktop 数据")
    };
  }

  return {
    action: "doctor",
    actionLabel: tx("Connections", "连接状态"),
    detail: agent.emptyState?.detail ?? tx("No usage data yet", "还没有使用数据"),
    label: tx("unavailable", "不可用"),
    target: "doctor-list",
    title: agent.emptyState?.title ?? tx("No usage data yet", "还没有使用数据")
  };
}

function sortAgents(agents) {
  const order = new Map([
    ["codex", 0],
    ["claude", 1],
    ["claude-code", 1],
    ["claude-desktop", 2]
  ]);

  return [...agents].sort(
    (left, right) =>
      (order.get(left.agent) ?? 99) - (order.get(right.agent) ?? 99)
  );
}

function formatRemaining(snapshot) {
  if (!snapshot) {
    return "--%";
  }

  if (isStaleSnapshot(snapshot)) {
    return "--";
  }

  if (typeof snapshot.remainingPercent === "number") {
    return `${Math.round(snapshot.remainingPercent)}%`;
  }

  if (typeof snapshot.remaining === "number") {
    return compactNumber(snapshot.remaining);
  }

  return "--";
}

function agentDetail(primary) {
  return isStaleSnapshot(primary)
    ? staleReasonLabel(primary)
    : lastObservedText(primary);
}

function lastObservedText(snapshot) {
  return tx("Last observed {time}", "{time}记录", {
    time: compactAge(snapshot.observedAt)
  });
}

// Short enough for the 340px surfaces; the full time is in the detail line.
function compactAge(value) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60_000));

  if (minutes < 1) {
    return tx("just now", "刚刚");
  }

  if (minutes < 60) {
    return tx("{count}m ago", "{count} 分钟前", { count: minutes });
  }

  if (minutes < 1_440) {
    return tx("{count}h ago", "{count} 小时前", { count: Math.round(minutes / 60) });
  }

  return tx("{count}d ago", "{count} 天前", { count: Math.round(minutes / 1_440) });
}

function compactObservedText(snapshot) {
  return tx("seen {time}", "{time}记录", { time: compactAge(snapshot.observedAt) });
}

function snapshotStatusLabel(snapshot) {
  return isExhaustedSnapshot(snapshot)
    ? tx("used up", "已用完")
    : statusLabel(snapshotStatus(snapshot));
}

function statusLabel(status) {
  const labels = {
    critical: tx("critical", "严重"),
    healthy: tx("healthy", "正常"),
    stale: tx("Needs refresh", "需要更新"),
    unknown: tx("unknown", "未知"),
    warning: tx("warning", "警告")
  };

  return labels[status] ?? labels.unknown;
}

function primaryLabel(snapshot) {
  const windowText = windowLabel(snapshot.windowType);
  const isStale = isStaleSnapshot(snapshot);
  // The clock time needs the room that the full window name would take.
  const shortWindowText =
    snapshot.windowType === "session_5h" && snapshot.resetAt
      ? tx("5h", "5 小时")
      : windowText;
  const quotaText = isStale
    ? windowText
    : tx("{window} left", "{window} 剩余", {
        window: shortWindowText
      });
  const timingText = isStale
    ? compactObservedText(snapshot)
    : snapshotTimingDetail(snapshot);

  if (!timingText) {
    return quotaText;
  }

  return tx("{quota} - {timing}", "{quota} · {timing}", {
    quota: quotaText,
    timing: timingText
  });
}

function snapshotTimingDetail(snapshot, options = {}) {
  if (!snapshot) {
    return "";
  }

  const prefix = options.includeWindow
    ? `${windowLabel(snapshot.windowType)} `
    : "";

  if (snapshot?.resetAt) {
    const time =
      snapshot.windowType === "session_5h"
        ? formatResetClock(snapshot.resetAt)
        : formatResetDistance(snapshot.resetAt);

    return tx("{window}reset {time}", "{window}{time}重置", {
      window: prefix,
      time
    });
  }

  return "";
}

function snapshotTimingTitle(snapshot) {
  if (snapshot?.resetAt) {
    return tx("Reported reset {time}", "报告重置：{time}", {
      time: formatTimestamp(snapshot.resetAt, { long: true })
    });
  }

  if (snapshot?.expiresAt) {
    return tx("Local sample freshness by {time}", "本地样本新鲜度：{time}", {
      time: formatTimestamp(snapshot.expiresAt, { long: true })
    });
  }

  return tx("Reset time not reported", "此来源未提供重置时间");
}

function formatRemainingText(snapshot) {
  if (!snapshot) {
    return "--";
  }

  if (isStaleSnapshot(snapshot)) {
    return "--";
  }

  if (typeof snapshot.remainingPercent === "number") {
    return `${Math.round(snapshot.remainingPercent)}%`;
  }

  if (typeof snapshot.remaining === "number") {
    return `${compactNumber(snapshot.remaining)} ${snapshot.unit}`;
  }

  return "--";
}

function staleReasonLabel(snapshot) {
  return sharedStaleReasonLabel(snapshot, tx);
}

function formatUsedText(snapshot) {
  return sharedFormatUsed(snapshot, compactNumber);
}

function formatResetDistance(value) {
  if (!value) {
    return "--";
  }

  const date = new Date(value);
  const timestamp = date.getTime();

  if (Number.isNaN(timestamp)) {
    return "--";
  }

  const deltaSeconds = Math.round((timestamp - Date.now()) / 1000);
  const absoluteSeconds = Math.abs(deltaSeconds);
  let amount;

  if (absoluteSeconds >= 86400) {
    amount = tx("{count}d", "{count} 天", { count: Math.round(absoluteSeconds / 86400) });
  } else if (absoluteSeconds >= 3600) {
    amount = tx("{count}h", "{count} 小时", { count: Math.round(absoluteSeconds / 3600) });
  } else if (absoluteSeconds >= 60) {
    amount = tx("{count}m", "{count} 分钟", { count: Math.round(absoluteSeconds / 60) });
  } else {
    amount = tx("{count}s", "{count} 秒", { count: absoluteSeconds });
  }

  return deltaSeconds < 0
    ? tx("{amount} ago", "{amount}前", { amount })
    : tx("in {amount}", "{amount}后", { amount });
}

function formatResetClock(value) {
  if (!value) {
    return "--";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "--";
  }

  return new Intl.DateTimeFormat(locale(), {
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function formatTimestamp(value, options = {}) {
  if (!value) {
    return "--";
  }

  const date = new Date(value);
  const formatter = new Intl.DateTimeFormat(locale(), {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZoneName: options.long ? "short" : undefined,
    weekday: options.long ? "short" : undefined,
    year: options.long ? "numeric" : undefined
  });

  return formatter.format(date);
}

function windowLabel(windowType) {
  const labels = {
    billing_cycle: tx("Billing", "计费"),
    credits: tx("Credits", "点数"),
    daily: tx("Daily", "每日"),
    monthly: tx("Monthly", "每月"),
    session_5h: tx("5 hours", "5 小时"),
    weekly: tx("1 week", "1 周")
  };

  return labels[windowType] ?? windowType;
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

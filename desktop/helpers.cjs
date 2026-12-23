const path = require("node:path");

const launchAtStartupName = "AI Agent Quota Dashboard";
const launchAtStartupBackgroundArg = "--background";
const dashboardClosePreferenceModes = new Set(["ask", "tray", "quit"]);

function isDashboardClosePreferenceMode(mode) {
  return dashboardClosePreferenceModes.has(mode);
}

function normalizeDashboardClosePreferenceMode(value) {
  const mode =
    typeof value === "string"
      ? value
      : value && typeof value === "object"
        ? value.mode
        : undefined;

  return isDashboardClosePreferenceMode(mode) ? mode : "ask";
}

function buildDashboardClosePreferenceStatus(state = {}) {
  const mode = normalizeDashboardClosePreferenceMode(
    state.dashboardClosePreference
  );

  return {
    actionWhenNotAsking: mode === "quit" ? "quit" : "tray",
    askBeforeClose: mode === "ask",
    mode,
    supported: true
  };
}

function normalizeUiLanguage(value) {
  return value === "zh" ? "zh" : "en";
}

function pickText(language, en, zh) {
  return normalizeUiLanguage(language) === "zh" ? zh : en;
}

function summarizeAgents(agents, options = {}) {
  if (!Array.isArray(agents) || agents.length === 0) {
    return pickText(options.language, "No agents configured", "尚未设置数据来源");
  }

  return agents
    .map((agent) => summarizeAgent(agent, options))
    .join(" | ");
}

function summarizeDesktopStatus(agents, readiness, options = {}) {
  const readinessSummary = summarizeTrialReadiness(readiness, options.language);

  return readinessSummary ?? summarizeAgents(agents, options);
}

function summarizeTrialReadiness(readiness, language) {
  if (!readiness || readiness.ok) {
    return undefined;
  }

  const checks = readiness.checks ?? [];
  const total = checks.length;
  const ready = checks.filter((check) => check.status === "pass").length;
  const missing = checks
    .filter((check) => check.status === "fail")
    .map((check) => check.displayName)
    .filter(Boolean)
    .join(pickText(language, ", ", "、"));

  if (total === 0) {
    return pickText(language, "Trial: not ready", "数据来源未就绪");
  }

  return pickText(
    language,
    `Trial: ${ready}/${total} ready${missing ? ` - ${missing}` : ""}`,
    `数据来源：${ready}/${total} 已就绪${missing ? `，待处理：${missing}` : ""}`
  );
}

function buildTrayMenuTemplate(input) {
  const actions = input.actions ?? {};
  const shortcuts = input.shortcuts ?? {};
  const text = (en, zh) => pickText(input.language, en, zh);
  const refreshLabel = input.isRefreshing
    ? text("Refreshing", "正在刷新")
    : text("Refresh Now", "立即刷新");

  return [
    { label: input.trayStatus, enabled: false },
    { type: "separator" },
    {
      label: text("Open Mini Panel", "打开小面板"),
      accelerator: shortcuts.panel,
      click: actions.togglePanelWindow
    },
    {
      label: text("Toggle Desktop Widget", "显示或隐藏桌面小组件"),
      accelerator: shortcuts.widget,
      click: actions.toggleWidgetWindow
    },
    {
      label: refreshLabel,
      accelerator: shortcuts.refresh,
      enabled: !input.isRefreshing,
      click: actions.refreshTrayNow
    },
    { type: "separator" },
    {
      label: text("Open Dashboard", "打开主面板"),
      click: actions.openDashboardWindow
    },
    {
      label: text("Connections", "连接状态"),
      click: actions.openDoctorWindow
    },
    {
      label: text("Open Settings", "打开设置"),
      click: actions.openSettingsWindow
    },
    { type: "separator" },
    { label: text("Quit", "退出"), click: actions.quit }
  ];
}

function dashboardPath(view, target) {
  const allowedViews = new Set(["dashboard", "doctor", "settings"]);

  if (!allowedViews.has(view)) {
    return "/";
  }

  const hash = normalizeDashboardTarget(target);

  return `/?view=${encodeURIComponent(view)}${hash ? `#${hash}` : ""}`;
}

function shouldOpenDashboardFromLaunch(commandLine = []) {
  return desktopLaunchMode(commandLine) === "dashboard";
}

function shouldShowPanelFromLaunch(commandLine = []) {
  return desktopLaunchMode(commandLine) === "mini";
}

function isBackgroundLaunch(commandLine = []) {
  return desktopLaunchMode(commandLine) === "background";
}

function desktopLaunchMode(commandLine = []) {
  if (commandLine.includes("--open-dashboard")) {
    return "dashboard";
  }

  if (commandLine.includes("--open-mini")) {
    return "mini";
  }

  if (
    commandLine.includes(launchAtStartupBackgroundArg) ||
    commandLine.includes("--tray")
  ) {
    return "background";
  }

  return "dashboard";
}

function launchAtStartupArgsForPlatform(platform = process.platform) {
  return platform === "win32" ? [launchAtStartupBackgroundArg] : [];
}

function launchAtStartupQueryOptions(executablePath, platform = process.platform) {
  if (platform !== "win32") {
    return {};
  }

  return {
    args: launchAtStartupArgsForPlatform(platform),
    path: executablePath
  };
}

function launchAtStartupSetOptions(
  enabled,
  executablePath,
  platform = process.platform
) {
  if (platform === "win32") {
    return {
      args: launchAtStartupArgsForPlatform(platform),
      enabled,
      name: launchAtStartupName,
      openAtLogin: enabled,
      path: executablePath
    };
  }

  if (platform === "darwin") {
    return {
      openAsHidden: true,
      openAtLogin: enabled
    };
  }

  return {
    openAtLogin: enabled
  };
}

function buildLaunchAtStartupStatus(input = {}) {
  const platform = input.platform ?? process.platform;
  const platformSupported = platform === "win32" || platform === "darwin";

  if (!platformSupported) {
    return {
      canConfigure: false,
      enabled: false,
      platform,
      reason: "unsupported_platform",
      supported: false
    };
  }

  if (input.isPackaged !== true) {
    return {
      canConfigure: false,
      enabled: false,
      platform,
      reason: "packaged_app_required",
      supported: false
    };
  }

  const settings = input.settings ?? {};
  const registryEntry = input.registryEntry ?? {};
  const registryMatches = Boolean(registryEntry.matchesExpected);
  const enabled = Boolean(settings.openAtLogin || registryMatches);
  const executableWillLaunchAtLogin =
    platform === "win32" ? Boolean(settings.executableWillLaunchAtLogin) : undefined;
  const hasDifferentEntry = Boolean(
    platform === "win32" &&
      ((executableWillLaunchAtLogin && !enabled) ||
        (registryEntry.exists && !registryMatches))
  );
  const status =
    typeof settings.status === "string" ? settings.status : undefined;
  const requiresApproval = status === "requires-approval";

  return {
    canConfigure: true,
    enabled,
    executableWillLaunchAtLogin,
    hasDifferentEntry,
    launchBehavior: "background",
    platform,
    reason: requiresApproval
      ? "requires_approval"
      : hasDifferentEntry
        ? "different_entry_detected"
        : enabled
          ? "enabled"
          : "disabled",
    requiresApproval,
    status,
    supported: true
  };
}

function parseLaunchAtStartupCliValue(commandLine = []) {
  const flags = ["--set-launch-at-login", "--set-launch-at-startup"];

  for (const flag of flags) {
    const exactIndex = commandLine.indexOf(flag);

    if (exactIndex !== -1) {
      const nextValue = commandLine[exactIndex + 1];
      return parseLaunchAtStartupBoolean(
        nextValue && !nextValue.startsWith("-") ? nextValue : "true",
        flag
      );
    }

    const inline = commandLine.find((value) => value.startsWith(`${flag}=`));

    if (inline) {
      return parseLaunchAtStartupBoolean(inline.slice(flag.length + 1), flag);
    }
  }

  return undefined;
}

function parseLaunchAtStartupBoolean(value, flag) {
  const normalized = String(value).trim().toLowerCase();

  if (["1", "true", "yes", "on", "enabled", "enable"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off", "disabled", "disable"].includes(normalized)) {
    return false;
  }

  throw new Error(`${flag} must be true or false.`);
}

function firstRunGuideTarget(agents, readiness) {
  const readinessTarget = firstRunGuideTargetFromReadiness(readiness);

  if (readinessTarget) {
    return readinessTarget;
  }

  if (!Array.isArray(agents) || agents.length === 0) {
    return {
      target: "real-data-content",
      view: "settings"
    };
  }

  const setupAgents = sortSetupAgents(agents).filter((agent) =>
    ["codex", "claude-code"].includes(agent.agent)
  );
  const missing = setupAgents.find((agent) => !agent.primarySnapshot);

  if (!missing) {
    return undefined;
  }

  if (missing.emptyState?.reason === "adapter_error") {
    return {
      target: "doctor-list",
      view: "doctor"
    };
  }

  if (missing.agent === "codex") {
    return {
      target: "codex-snapshot-content",
      view: "settings"
    };
  }

  if (missing.agent === "claude-code") {
    return {
      target: "settings-content",
      view: "settings"
    };
  }

  return {
    target: "real-data-content",
    view: "settings"
  };
}

function firstRunGuideTargetFromReadiness(readiness) {
  if (!readiness || readiness.ok) {
    return undefined;
  }

  const failedCheck = (readiness.checks ?? []).find(
    (check) => check.status === "fail"
  );

  if (!failedCheck) {
    return {
      target: "real-data-content",
      view: "settings"
    };
  }

  if (failedCheck.agent === "doctor") {
    return {
      target: "doctor-list",
      view: "doctor"
    };
  }

  if (failedCheck.agent === "codex") {
    return {
      target: "codex-snapshot-content",
      view: "settings"
    };
  }

  if (failedCheck.agent === "claude-code") {
    return {
      target: "settings-content",
      view: "settings"
    };
  }

  return {
    target: "real-data-content",
    view: "settings"
  };
}

function formatStartupError(input = {}) {
  const lines = [
    input.reason ?? "AIQD desktop could not start.",
    "",
    "Try:",
    "- Close any older AIQD desktop process, then launch again.",
    "- Run npm install, then npm run build.",
    "- Run npm run doctor for local diagnostics.",
    "- Run npm run desktop:smoke and share the output if this persists."
  ];

  if (input.portRange) {
    lines.push(`- Ensure localhost ports ${input.portRange} are available.`);
  }

  const details = [
    input.detail ? `Detail: ${input.detail}` : undefined,
    input.backendExit ? `Backend: ${input.backendExit}` : undefined,
    input.backendStderr ? `Backend stderr:\n${trimLogTail(input.backendStderr)}` : undefined
  ].filter(Boolean);

  return details.length > 0 ? [...lines, "", ...details].join("\n") : lines.join("\n");
}

function isIgnorablePipeWriteError(error) {
  return (
    error &&
    (error.code === "EPIPE" || error.code === "ERR_STREAM_DESTROYED")
  );
}

function ignorePipeWriteError(error) {
  if (!isIgnorablePipeWriteError(error)) {
    throw error;
  }
}

function safeWriteProcessStream(stream, chunk) {
  if (!stream || stream.destroyed || stream.writableEnded) {
    return false;
  }

  try {
    return stream.write(chunk);
  } catch (error) {
    ignorePipeWriteError(error);
    return false;
  }
}

function trimLogTail(value, maxLength = 1600) {
  if (typeof value !== "string" || value.length <= maxLength) {
    return value;
  }

  return `...${value.slice(value.length - maxLength)}`;
}

const trayWindowLabels = {
  en: { session_5h: "5-hour", weekly: "weekly" },
  zh: { session_5h: "5 小时", weekly: "每周" }
};

function summarizeAgent(agent, options = {}) {
  const snapshot = agent.primarySnapshot;
  const name = agent.shortName ?? agent.displayName ?? agent.agent;
  const language = normalizeUiLanguage(options.language);
  const text = (en, zh) => pickText(language, en, zh);
  const separator = text(": ", "：");

  if (!snapshot) {
    if (agent.emptyState?.reason === "waiting_for_statusline_data") {
      return `${name}${separator}${text("waiting", "等待数据")}`;
    }

    if (agent.emptyState?.reason === "adapter_error") {
      return `${name}${separator}${text("check", "需检查")}`;
    }

    if (
      agent.emptyState?.reason === "no_readable_paths" ||
      agent.emptyState?.reason === "no_supported_source" ||
      agent.emptyState?.reason === "no_quota_data"
    ) {
      return `${name}${separator}${text("setup", "待设置")}`;
    }

    return `${name}${separator}--`;
  }

  const lowWindows = (agent.snapshots ?? [])
    .filter(
      (item) =>
        item.windowType !== snapshot.windowType &&
        (item.status === "warning" || item.status === "critical") &&
        typeof item.remainingPercent === "number"
    )
    .map(
      (item) =>
        `${text(", ", "，")}${trayWindowLabels[language][item.windowType] ?? item.windowType} ${Math.round(item.remainingPercent)}%`
    )
    .join("");

  if (snapshot.status === "stale") {
    return `${name}${separator}${text("unknown", "未知")}${lowWindows}`;
  }

  const remaining =
    typeof snapshot.remainingPercent === "number"
      ? `${Math.round(snapshot.remainingPercent)}%`
      : typeof snapshot.remaining === "number"
        ? `${snapshot.remaining} ${snapshot.unit}`
        : "--";
  const reset = snapshot.resetAt
    ? ` ${formatResetDistance(snapshot.resetAt, options)}`
    : "";

  // A bare number reads as the 5-hour window, so name any other used-up one.
  const windowName =
    snapshot.remainingPercent === 0 && snapshot.windowType !== "session_5h"
      ? trayWindowLabels[language][snapshot.windowType]
      : undefined;

  return `${name}${separator}${windowName ? `${windowName} ` : ""}${remaining}${reset}${lowWindows}`;
}

function formatResetDistance(value, options = {}) {
  const parsed = Date.parse(value);

  if (Number.isNaN(parsed)) {
    return pickText(options.language, "reset unknown", "重置时间未知");
  }

  const nowMs = options.nowMs ?? Date.now();
  const seconds = Math.round((parsed - nowMs) / 1000);
  const absoluteSeconds = Math.abs(seconds);
  const past = seconds < 0;
  const format = (value, enUnit, zhUnit) =>
    pickText(
      options.language,
      `${value}${enUnit} ${past ? "ago" : "left"}`,
      past ? `${value} ${zhUnit}前已重置` : `${value} ${zhUnit}后重置`
    );

  if (absoluteSeconds >= 86_400) {
    return format(Math.round(absoluteSeconds / 86_400), "d", "天");
  }

  if (absoluteSeconds >= 3_600) {
    return format(Math.round(absoluteSeconds / 3_600), "h", "小时");
  }

  if (absoluteSeconds >= 60) {
    return format(Math.round(absoluteSeconds / 60), "m", "分钟");
  }

  return format(absoluteSeconds, "s", "秒");
}

function hasClaudeWaitingState(agents) {
  return (
    Array.isArray(agents) &&
    agents.some(
      (agent) =>
        agent.agent === "claude-code" &&
        agent.emptyState?.reason === "waiting_for_statusline_data"
    )
  );
}

function shouldRefreshForClaudeStatusline(agents, setupStatus) {
  return Boolean(setupStatus?.latestHasRateLimits && hasClaudeWaitingState(agents));
}

function resolveDesktopShortcuts(env = {}) {
  return {
    panel: resolveShortcutValue(
      env.AIQD_SHORTCUT_PANEL,
      "CommandOrControl+Alt+Q"
    ),
    refresh: resolveShortcutValue(
      env.AIQD_SHORTCUT_REFRESH,
      "CommandOrControl+Alt+R"
    ),
    widget: resolveShortcutValue(
      env.AIQD_SHORTCUT_WIDGET,
      "CommandOrControl+Alt+W"
    )
  };
}

function resolveShortcutValue(value, fallback) {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim();

  if (normalized.length === 0) {
    return fallback;
  }

  if (["0", "false", "off", "none", "disabled"].includes(normalized.toLowerCase())) {
    return undefined;
  }

  return normalized;
}

function normalizeDashboardTarget(target) {
  if (typeof target !== "string") {
    return "";
  }

  const normalized = target.trim().replace(/^#/, "");

  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(normalized)) {
    return "";
  }

  return encodeURIComponent(normalized);
}

function sortSetupAgents(agents) {
  const order = new Map([
    ["codex", 0],
    ["claude-code", 1]
  ]);

  return [...agents].sort(
    (left, right) =>
      (order.get(left.agent) ?? 99) - (order.get(right.agent) ?? 99)
  );
}

function resolveWidgetBounds(input) {
  const { savedBounds, widgetSize, workArea } = input;
  const clampToWorkArea = input.clampToWorkArea ?? true;
  const bounds = isSavedWidgetBounds(savedBounds)
    ? {
        ...widgetSize,
        x: savedBounds.x,
        y: savedBounds.y
      }
    : {
        ...widgetSize,
        x: workArea.x + workArea.width - widgetSize.width - 24,
        y: workArea.y + 72
      };

  return clampToWorkArea ? clampBoundsToWorkArea(bounds, workArea) : bounds;
}

function isSavedWidgetBounds(value) {
  return (
    value &&
    typeof value === "object" &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y)
  );
}

function clampBoundsToWorkArea(bounds, workArea) {
  return {
    ...bounds,
    x: clamp(bounds.x, workArea.x + 8, workArea.x + workArea.width - bounds.width - 8),
    y: clamp(bounds.y, workArea.y + 8, workArea.y + workArea.height - bounds.height - 8)
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function buildSmokeBackendEnv(baseEnv = {}, smokeUserDataDir) {
  const smokeHomeDir = path.join(smokeUserDataDir, "home");
  const aiqdAppDataDir = path.join(smokeUserDataDir, "aiqd-data");
  const claudeConfigDir = path.join(smokeHomeDir, ".claude");

  return {
    ...baseEnv,
    AIQD_APP_DATA_DIR: aiqdAppDataDir,
    AIQD_CLAUDE_SETTINGS_PATH: path.join(claudeConfigDir, "settings.json"),
    AIQD_CLAUDE_STATUSLINE_DIR: path.join(aiqdAppDataDir, "claude-code"),
    AIQD_CLAUDE_STATUSLINE_HISTORY_PATH: path.join(
      aiqdAppDataDir,
      "claude-code",
      "claude-code-statusline-history.jsonl"
    ),
    AIQD_CLAUDE_STATUSLINE_LATEST_PATH: path.join(
      aiqdAppDataDir,
      "claude-code",
      "claude-code-statusline-latest.json"
    ),
    AIQD_CLAUDE_STATUSLINE_SHIM_PATH: path.join(
      aiqdAppDataDir,
      process.platform === "win32" ? "claude-statusline.ps1" : "claude-statusline.sh"
    ),
    AIQD_CODEX_MANUAL_SNAPSHOT_PATH: path.join(
      aiqdAppDataDir,
      "codex",
      "codex-quota-snapshot.json"
    ),
    AIQD_CONFIG_PATH: path.join(aiqdAppDataDir, "config.json"),
    AIQD_DB_PATH: path.join(aiqdAppDataDir, "quota.db"),
    AIQD_DEMO_DATA: "0",
    AIQD_HOST: "127.0.0.1",
    APPDATA: path.join(smokeUserDataDir, "appdata"),
    CLAUDE_CONFIG_DIR: claudeConfigDir,
    CODEX_HOME: path.join(smokeHomeDir, ".codex"),
    HOME: smokeHomeDir,
    LOCALAPPDATA: path.join(smokeUserDataDir, "localappdata"),
    USERPROFILE: smokeHomeDir,
    XDG_CONFIG_HOME: path.join(smokeUserDataDir, "xdg-config")
  };
}

module.exports = {
  buildDashboardClosePreferenceStatus,
  buildSmokeBackendEnv,
  buildLaunchAtStartupStatus,
  buildTrayMenuTemplate,
  clampBoundsToWorkArea,
  dashboardPath,
  desktopLaunchMode,
  formatResetDistance,
  formatStartupError,
  firstRunGuideTarget,
  hasClaudeWaitingState,
  ignorePipeWriteError,
  isIgnorablePipeWriteError,
  isDashboardClosePreferenceMode,
  isSavedWidgetBounds,
  isBackgroundLaunch,
  launchAtStartupArgsForPlatform,
  launchAtStartupQueryOptions,
  launchAtStartupSetOptions,
  normalizeDashboardClosePreferenceMode,
  normalizeUiLanguage,
  parseLaunchAtStartupCliValue,
  resolveWidgetBounds,
  resolveDesktopShortcuts,
  safeWriteProcessStream,
  shouldShowPanelFromLaunch,
  shouldRefreshForClaudeStatusline,
  shouldOpenDashboardFromLaunch,
  summarizeAgent,
  summarizeDesktopStatus,
  summarizeAgents
};

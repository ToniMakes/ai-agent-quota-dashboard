const {
  app,
  BrowserWindow,
  dialog,
  Menu,
  Notification,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  shell
} = require("electron");
const { spawn, spawnSync } = require("node:child_process");
const {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { createUpdateController } = require("./updates.cjs");
let updateController;
const {
  buildDashboardClosePreferenceStatus,
  buildSmokeBackendEnv,
  buildLaunchAtStartupStatus,
  buildTrayMenuTemplate,
  dashboardPath,
  firstRunGuideTarget,
  formatStartupError,
  isBackgroundLaunch,
  isDashboardClosePreferenceMode,
  ignorePipeWriteError,
  launchAtStartupQueryOptions,
  launchAtStartupSetOptions,
  normalizeDashboardClosePreferenceMode,
  normalizeUiLanguage,
  parseLaunchAtStartupCliValue,
  resolveDesktopShortcuts,
  resolveWidgetBounds: resolveSavedWidgetBounds,
  safeWriteProcessStream,
  shouldRefreshForClaudeStatusline,
  shouldShowPanelFromLaunch,
  shouldOpenDashboardFromLaunch,
  summarizeDesktopStatus
} = require("./helpers.cjs");

const projectRoot = path.resolve(__dirname, "..");
const appIconPngPath = path.join(projectRoot, "assets", "icon.png");
const appIconSvgPath = path.join(projectRoot, "assets", "icon.svg");
const trayIconPngPath = path.join(projectRoot, "assets", "tray-icon.png");
const trayIconSvgPath = path.join(projectRoot, "assets", "tray-icon.svg");
const cliPath = path.join(projectRoot, "dist", "index.js");
const preloadPath = path.join(__dirname, "preload.cjs");
const panelSize = { width: 340, height: 272 };
const widgetSize = { width: 340, height: 224 };
const smokeMode = process.argv.includes("--smoke");
const firstRunGuideSmokeMode = process.argv.includes("--smoke-first-run-guide");
const smokeLikeMode = smokeMode || firstRunGuideSmokeMode;
let launchAtStartupCliValue;
let launchAtStartupCliError;

try {
  launchAtStartupCliValue = parseLaunchAtStartupCliValue(process.argv);
} catch (error) {
  launchAtStartupCliError = error;
}

const smokeUserDataDir = smokeLikeMode
  ? path.join(tmpdir(), `aiqd-desktop-smoke-${process.pid}`)
  : undefined;
const trayStatusIntervalMs = 30_000;
const windowsRunKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const windowsRunValueName = "AI Agent Quota Dashboard";

let backend;
let backendFailure;
let backendStderrTail = "";
let baseUrl;
let desktopStatePath;
let tray;
let describeTrayStatus = () => desktopText("Starting", "正在启动");
let currentUiLanguage;
let trayStatusTimer;
let desktopShortcuts = {};
let panelWindow;
let widgetWindow;
let dashboardWindow;
let dashboardClosePromptInFlight = false;
let isQuitting = false;
let isTrayRefreshing = false;
let saveWidgetBoundsTimer;
let showPanelWhenReady = false;
let showDashboardWhenReady = false;

app.setName("AI Agent Quota Dashboard");
app.setAppUserModelId("com.isToniLiu.ai-agent-quota-dashboard");
process.stdout.on("error", ignorePipeWriteError);
process.stderr.on("error", ignorePipeWriteError);

if (smokeUserDataDir) {
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-gpu-compositing");
  app.setPath("userData", smokeUserDataDir);
  app.disableHardwareAcceleration();
}

if (launchAtStartupCliError) {
  console.error(
    launchAtStartupCliError instanceof Error
      ? launchAtStartupCliError.message
      : String(launchAtStartupCliError)
  );
  app.exit(1);
} else if (launchAtStartupCliValue !== undefined) {
  app
    .whenReady()
    .then(() => {
      const status = setLaunchAtStartupEnabled(launchAtStartupCliValue);
      console.log(
        JSON.stringify(
          {
            ok: true,
            status
          },
          null,
          2
        )
      );
      app.exit(0);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      app.exit(1);
    });
} else if (!app.requestSingleInstanceLock()) {
  console.log("AIQD desktop is already running; focusing the existing instance.");
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    if (smokeLikeMode) {
      return;
    }

    if (isBackgroundLaunch(commandLine)) {
      return;
    }

    const wantsDashboard = shouldOpenDashboardFromLaunch(commandLine);
    const wantsPanel = shouldShowPanelFromLaunch(commandLine);

    if (!baseUrl || !tray) {
      if (wantsDashboard) {
        showDashboardWhenReady = true;
      } else if (wantsPanel) {
        showPanelWhenReady = true;
      }
      return;
    }

    if (wantsDashboard) {
      openDashboardWindow();
    } else if (wantsPanel) {
      showPanelWindow();
    }
  });

  app.whenReady().then(startDesktopApp).catch(reportStartupFailure);

  app.on("before-quit", shutdownDesktopRuntime);

  app.on("will-quit", cleanupSmokeUserDataDir);

  app.on("window-all-closed", () => {
    // Keep the tray app alive until the user chooses Quit from the tray menu.
  });
}

async function startDesktopApp() {
  desktopStatePath = path.join(app.getPath("userData"), "desktop-state.json");
  const port = await findFreePort(4317, 4399);
  baseUrl = `http://127.0.0.1:${port}`;
  backend = spawn(backendCommand(), backendArgs(port), {
    cwd: backendWorkingDirectory(),
    env: backendEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });

  backend.stdout.on("data", (chunk) => {
    safeWriteProcessStream(process.stdout, chunk);
  });
  backend.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    backendStderrTail = `${backendStderrTail}${text}`.slice(-4000);
    safeWriteProcessStream(process.stderr, chunk);
  });
  backend.on("error", (error) => {
    backendFailure = `Backend process failed to start: ${error.message}`;
  });
  backend.on("exit", (code, signal) => {
    const status = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;

    if (!isQuitting) {
      backendFailure = `Backend exited with ${status}.`;
      console.error(`AIQD backend exited with ${status}`);
    }
  });

  await waitForHealth(`${baseUrl}/api/health`, {
    getFailure: () => backendFailure
  });

  if (smokeMode) {
    console.log(`AIQD desktop smoke ready at ${baseUrl}`);
    exitDesktopProcess(0);
    return;
  }

  if (firstRunGuideSmokeMode) {
    const ok = await runFirstRunGuideSmoke();
    exitDesktopProcess(ok ? 0 : 1);
    return;
  }

  registerIpc();
  setupUpdates();
  desktopShortcuts = resolveDesktopShortcuts(process.env);
  createTray();
  createPanelWindow();
  registerGlobalShortcuts(desktopShortcuts);
  updateTrayStatus();
  trayStatusTimer = setInterval(() => {
    void updateTrayStatus();
  }, trayStatusIntervalMs);
  checkQuotaResetReminders();

  if (showDashboardWhenReady || shouldOpenDashboardFromLaunch(process.argv)) {
    showDashboardWhenReady = false;
    void openFirstRunGuide({ readyFallback: "dashboard" });
  } else if (showPanelWhenReady || shouldShowPanelFromLaunch(process.argv)) {
    showPanelWhenReady = false;
    showPanelWindow();
  } else if (isBackgroundLaunch(process.argv)) {
    void openFirstRunGuide({ quietWhenReady: true });
  } else {
    void openFirstRunGuide();
  }
}

function reportStartupFailure(error) {
  const detail = error instanceof Error ? error.message : String(error);
  const message = formatStartupError({
    backendExit: backendFailure,
    backendStderr: backendStderrTail,
    detail: detail === backendFailure ? undefined : detail,
    portRange: "4317-4399",
    reason: "AIQD desktop could not start the local backend."
  });

  console.error(message);
  process.exitCode = 1;
  shutdownDesktopRuntime();

  if (!smokeLikeMode) {
    dialog.showErrorBox("AIQD could not start", message);
  }

  cleanupSmokeUserDataDir();
  app.exit(1);
}

function shutdownDesktopRuntime() {
  isQuitting = true;
  updateController?.dispose();

  if (trayStatusTimer) {
    clearInterval(trayStatusTimer);
    trayStatusTimer = undefined;
  }

  if (backend && !backend.killed) {
    backend.kill();
  }

  globalShortcut.unregisterAll();
}

function exitDesktopProcess(exitCode) {
  process.exitCode = exitCode;
  shutdownDesktopRuntime();
  cleanupSmokeUserDataDir();
  app.exit(exitCode);
}

function cleanupSmokeUserDataDir() {
  if (!smokeUserDataDir) {
    return;
  }

  try {
    rmSync(smokeUserDataDir, { force: true, recursive: true });
  } catch {
    // A locked Electron file should not fail smoke validation.
  }
}

function showPanelWindow() {
  if (!panelWindow) {
    createPanelWindow();
  }

  positionPanelWindow();
  panelWindow.show();
  panelWindow.focus();
  updateTrayStatus();
}

function togglePanelWindow() {
  if (panelWindow?.isVisible()) {
    panelWindow.hide();
    return;
  }

  showPanelWindow();
}

function backendArgs(port) {
  const args = [cliPath, "--port", String(port)];

  if (process.argv.includes("--demo")) {
    args.push("--demo");
  }

  return args;
}

function backendCommand() {
  if (process.env.AIQD_NODE_PATH) {
    return process.env.AIQD_NODE_PATH;
  }

  return app.isPackaged ? process.execPath : "node";
}

function backendWorkingDirectory() {
  return app.isPackaged ? process.resourcesPath : projectRoot;
}

function backendEnv() {
  const env = smokeUserDataDir
    ? buildSmokeBackendEnv(process.env, smokeUserDataDir)
    : { ...process.env };

  if (app.isPackaged && !process.env.AIQD_NODE_PATH) {
    env.ELECTRON_RUN_AS_NODE = "1";
  }

  return env;
}

function registerIpc() {
  ipcMain.handle("quota-reset-reminders:get", () => readQuotaResetReminders());
  ipcMain.handle("quota-reset-reminders:set", (_event, reminder, enabled) => {
    const resetAt = reminder?.resetAt;
    const agent = reminder?.agent;
    const windowType = reminder?.windowType;
    const resetMs = Date.parse(resetAt);
    if (
      typeof agent !== "string" || !agent || agent.length > 100 ||
      typeof windowType !== "string" || !windowType || windowType.length > 100 ||
      typeof resetAt !== "string" || !Number.isFinite(resetMs) ||
      (enabled && resetMs <= Date.now())
    ) {
      return { ok: false, reason: "invalid-reminder" };
    }
    const reminders = readQuotaResetReminders().filter(
      (item) => !(item.agent === agent && item.windowType === windowType)
    );
    if (enabled) reminders.push({
      agent, windowType, resetAt,
      language: reminder.language === "zh" ? "zh" : "en"
    });
    writeDesktopState({ ...readDesktopState(), quotaResetReminders: reminders });
    return { ok: true, reminders };
  });
  ipcMain.handle("open-dashboard", (_event, view, target) => {
    openDashboardWindow(view, target);
    panelWindow?.hide();
  });

  ipcMain.handle("launch-at-startup:get", () => getLaunchAtStartupStatus());

  ipcMain.handle("launch-at-startup:set", (_event, enabled) =>
    setLaunchAtStartupEnabled(enabled === true)
  );

  ipcMain.handle("dashboard-close-preference:get", () =>
    getDashboardClosePreferenceStatus()
  );

  ipcMain.handle("dashboard-close-preference:set", (_event, mode) =>
    setDashboardClosePreferenceMode(mode)
  );

  ipcMain.handle("first-run-onboarding:get", () =>
    getFirstRunOnboardingPreferences()
  );

  ipcMain.handle("first-run-onboarding:set", (_event, preferences) =>
    setFirstRunOnboardingPreferences(preferences)
  );

  ipcMain.handle("ui-language:set", (_event, language) =>
    setUiLanguage(language)
  );

  ipcMain.handle("toggle-widget", () => {
    toggleWidgetWindow();
  });

  ipcMain.handle("show-notification", (_event, title, body) => {
    if (!Notification.isSupported()) {
      return { ok: false, reason: "unsupported" };
    }
    new Notification({ title, body }).show();
    return { ok: true };
  });

  ipcMain.handle("hide-current-window", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.hide();
  });
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip("AI Agent Quota");
  updateTrayMenu();
  tray.on("click", togglePanelWindow);
}

async function updateTrayStatus() {
  if (!tray || !baseUrl) {
    return;
  }

  try {
    let payload = await getJson(`${baseUrl}/api/agents`);
    const agents = payload.agents ?? [];

    if (await shouldRefreshFromClaudeStatusline(agents)) {
      await postJson(`${baseUrl}/api/refresh`);
      payload = await getJson(`${baseUrl}/api/agents`);
    }

    const readinessPayload = await getJson(`${baseUrl}/api/trial-readiness`).catch(
      () => undefined
    );
    describeTrayStatus = () =>
      summarizeDesktopStatus(
        payload.agents ?? [],
        readinessPayload?.readiness,
        { language: uiLanguage() }
      );
  } catch {
    describeTrayStatus = () =>
      desktopText("Local service unavailable", "本地服务不可用");
  }

  applyTrayStatus();
  checkQuotaResetReminders();
}

function readQuotaResetReminders() {
  const reminders = readDesktopState().quotaResetReminders;
  return Array.isArray(reminders) ? reminders.filter((item) =>
    item && typeof item.agent === "string" &&
    typeof item.windowType === "string" &&
    typeof item.resetAt === "string" && Number.isFinite(Date.parse(item.resetAt))
  ) : [];
}

function checkQuotaResetReminders() {
  const reminders = readQuotaResetReminders();
  const due = reminders.filter((item) => Date.parse(item.resetAt) <= Date.now());
  if (!due.length) return;
  // Remove before displaying so a restart or later poll cannot notify twice.
  writeDesktopState({
    ...readDesktopState(),
    quotaResetReminders: reminders.filter((item) => Date.parse(item.resetAt) > Date.now())
  });
  if (!Notification.isSupported()) return;
  for (const item of due) {
    new Notification({
      title: item.language === "zh" ? "AIQD · 额度重置提醒" : "AIQD · Quota reset reminder",
      body: item.language === "zh"
        ? `${item.agent} ${item.windowType} 已到来源报告的重置时间。刷新 AIQD 查看新额度。`
        : `${item.agent} ${item.windowType} quota reached its reported reset time. Refresh AIQD to check the new balance.`
    }).show();
  }
}

async function refreshTrayNow() {
  if (!tray || !baseUrl || isTrayRefreshing) {
    return;
  }

  isTrayRefreshing = true;
  describeTrayStatus = () => desktopText("Refreshing", "正在刷新");
  applyTrayStatus();

  try {
    await postJson(`${baseUrl}/api/refresh`);
  } catch {
    describeTrayStatus = () => desktopText("Refresh failed", "刷新失败");
    applyTrayStatus();
  } finally {
    isTrayRefreshing = false;
    await updateTrayStatus();
  }
}

function applyTrayStatus() {
  if (!tray) {
    return;
  }

  tray.setToolTip(`AI Agent Quota\n${describeTrayStatus()}`);
  updateTrayMenu();
}

function updateTrayMenu() {
  tray.setContextMenu(
    Menu.buildFromTemplate(
      [{ label: desktopText("Software updates…", "软件更新…"), click: () => openDashboardWindow("settings") }, ...buildTrayMenuTemplate({
        actions: {
          openDashboardWindow,
          openDoctorWindow: () => openDashboardWindow("doctor"),
          openSettingsWindow: () => openDashboardWindow("settings"),
          quit: () => {
            isQuitting = true;
            app.quit();
          },
          refreshTrayNow,
          togglePanelWindow,
          toggleWidgetWindow
        },
        isRefreshing: isTrayRefreshing,
        language: uiLanguage(),
        shortcuts: desktopShortcuts,
        trayStatus: describeTrayStatus()
      })]
    )
  );
}

function setupUpdates() {
  const supported = app.isPackaged && process.platform === "win32";
  updateController = createUpdateController({
    updater: supported ? require("electron-updater").autoUpdater : undefined,
    version: app.getVersion(),
    supported,
    onAvailable: (version) => {
      if (!Notification.isSupported()) return;
      const notification = new Notification({
        title: desktopText("AIQD update available", "AIQD 有新版本"),
        body: desktopText(`Version ${version} is ready to download. Click to update.`, `版本 ${version} 已发布，点击查看并更新。`)
      });
      notification.on("click", () => openDashboardWindow("settings"));
      notification.show();
    }
  });
  for (const [channel, action] of Object.entries({
    "updates:get": "getState", "updates:check": "check",
    "updates:download": "download", "updates:install": "install"
  })) {
    ipcMain.handle(channel, (event) => {
      if (!event.senderFrame || new URL(event.senderFrame.url).origin !== baseUrl) {
        throw new Error("Untrusted update request");
      }
      return updateController[action]();
    });
  }
  updateController.start();
}

function registerGlobalShortcuts(shortcuts) {
  const registrations = [
    {
      accelerator: shortcuts.panel,
      action: togglePanelWindow,
      label: "mini panel"
    },
    {
      accelerator: shortcuts.refresh,
      action: () => {
        void refreshTrayNow();
      },
      label: "refresh"
    },
    {
      accelerator: shortcuts.widget,
      action: toggleWidgetWindow,
      label: "desktop widget"
    }
  ];

  for (const registration of registrations) {
    if (!registration.accelerator) {
      continue;
    }

    const registered = globalShortcut.register(
      registration.accelerator,
      registration.action
    );

    if (!registered) {
      console.warn(
        `Could not register ${registration.label} shortcut: ${registration.accelerator}`
      );
    }
  }
}

function createPanelWindow() {
  panelWindow = new BrowserWindow({
    ...panelSize,
    alwaysOnTop: true,
    frame: false,
    maximizable: false,
    minimizable: false,
    resizable: false,
    show: false,
    skipTaskbar: true,
    transparent: true,
    webPreferences: secureWebPreferences()
  });

  panelWindow.loadURL(`${baseUrl}/mini.html?mode=panel`);
  panelWindow.on("blur", () => panelWindow?.hide());
  panelWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      panelWindow?.hide();
    }
  });
}

function positionPanelWindow() {
  const trayBounds = tray.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: trayBounds.x,
    y: trayBounds.y
  });
  const workArea = display.workArea;
  const x = clamp(
    Math.round(trayBounds.x + trayBounds.width / 2 - panelSize.width / 2),
    workArea.x + 8,
    workArea.x + workArea.width - panelSize.width - 8
  );
  const preferBelow = trayBounds.y < workArea.y + workArea.height / 2;
  const y = preferBelow
    ? trayBounds.y + trayBounds.height + 8
    : trayBounds.y - panelSize.height - 8;

  panelWindow.setBounds({ x, y, ...panelSize });
}

function toggleWidgetWindow() {
  if (!widgetWindow) {
    widgetWindow = new BrowserWindow({
      ...widgetSize,
      alwaysOnTop: true,
      frame: false,
      resizable: false,
      show: false,
      skipTaskbar: false,
      transparent: true,
      webPreferences: secureWebPreferences()
    });
    widgetWindow.loadURL(`${baseUrl}/mini.html?mode=widget`);
    widgetWindow.on("move", scheduleSaveWidgetBounds);
    widgetWindow.on("closed", () => {
      widgetWindow = undefined;
    });
  }

  if (widgetWindow.isVisible()) {
    widgetWindow.hide();
    return;
  }

  widgetWindow.setBounds(resolveWidgetBounds());
  widgetWindow.show();
  updateTrayStatus();
}

function openDashboardWindow(view, target) {
  if (!dashboardWindow) {
    dashboardWindow = new BrowserWindow({
      width: 1180,
      height: 820,
      icon: createAppIcon(64),
      minWidth: 900,
      minHeight: 620,
      title: "AI Agent Quota",
      webPreferences: secureWebPreferences()
    });
    dashboardWindow.on("close", (event) => {
      handleDashboardWindowClose(event);
    });
    dashboardWindow.on("closed", () => {
      dashboardWindow = undefined;
    });
    dashboardWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: "deny" };
    });
  }

  dashboardWindow.loadURL(dashboardUrl(view, target));
  dashboardWindow.show();
  dashboardWindow.focus();
  updateTrayStatus();
}

function handleDashboardWindowClose(event) {
  if (isQuitting) {
    return;
  }

  const { mode } = getDashboardClosePreferenceStatus();

  if (mode === "tray") {
    event.preventDefault();
    dashboardWindow?.hide();
    return;
  }

  if (mode === "quit") {
    event.preventDefault();
    isQuitting = true;
    app.quit();
    return;
  }

  event.preventDefault();
  void showDashboardClosePrompt();
}

async function showDashboardClosePrompt() {
  if (!dashboardWindow || dashboardClosePromptInFlight) {
    dashboardWindow?.focus();
    return;
  }

  dashboardClosePromptInFlight = true;

  try {
    const result = await dialog.showMessageBox(dashboardWindow, {
      buttons: [
        desktopText("Keep in tray", "留在托盘"),
        desktopText("Quit AIQD", "退出 AIQD"),
        desktopText("Cancel", "取消")
      ],
      cancelId: 2,
      checkboxLabel: desktopText(
        "Remember my choice and do not ask again",
        "记住我的选择，以后不再询问"
      ),
      checkboxChecked: false,
      defaultId: 0,
      detail: desktopText(
        "Keeping AIQD in the tray lets the local backend continue running for quick quota checks. You can quit later from the tray menu.",
        "留在托盘会让本地后端继续运行，方便快速查看额度；之后仍然可以从托盘菜单退出。"
      ),
      message: desktopText(
        "Close the main window or quit AIQD?",
        "关闭主页面，还是退出 AIQD？"
      ),
      noLink: true,
      title: desktopText("Close AIQD", "关闭 AIQD"),
      type: "question"
    });

    if (result.checkboxChecked && result.response === 0) {
      setDashboardClosePreferenceMode("tray");
    } else if (result.checkboxChecked && result.response === 1) {
      setDashboardClosePreferenceMode("quit");
    }

    if (result.response === 0) {
      dashboardWindow?.hide();
    } else if (result.response === 1) {
      isQuitting = true;
      app.quit();
    } else {
      dashboardWindow?.focus();
    }
  } finally {
    dashboardClosePromptInFlight = false;
  }
}

function dashboardUrl(view, target) {
  return `${baseUrl}${dashboardPath(view, target)}`;
}

async function openFirstRunGuide(options = {}) {
  try {
    const result = await resolveFirstRunGuide();

    if (result.skipped) {
      if (options.readyFallback === "dashboard") {
        openDashboardWindow();
      }
      return;
    }

    if (result.guideTarget) {
      openDashboardWindow();
      return;
    }

    if (options.readyFallback === "dashboard") {
      openDashboardWindow();
    } else if (options.quietWhenReady) {
      return;
    } else {
      showPanelWindow();
    }
  } catch {
    // Keep startup quiet if the guide cannot be resolved.
  }
}

async function runFirstRunGuideSmoke() {
  const result = await resolveFirstRunGuide();
  const state = readDesktopState();
  const guidePath = result.skipped ? "skipped" : "dashboard";
  const expectedPath = "dashboard";
  const ok = !result.skipped && guidePath === expectedPath && Boolean(
    state.firstRunGuideShownAt
  );
  const output = {
    expectedPath,
    firstRunGuideShownAt: state.firstRunGuideShownAt ?? null,
    guidePath,
    ok,
    skipped: result.skipped
  };

  console.log(`AIQD desktop first-run guide smoke ${ok ? "passed" : "failed"}`);
  console.log(JSON.stringify(output, null, 2));

  return ok;
}

async function resolveFirstRunGuide() {
  const state = readDesktopState();

  if (state.firstRunGuideShownAt) {
    return {
      guideTarget: undefined,
      skipped: true
    };
  }

  const payload = await getJson(`${baseUrl}/api/agents`);
  const readinessPayload = await getJson(`${baseUrl}/api/trial-readiness`).catch(
    () => undefined
  );
  const guideTarget = firstRunGuideTarget(
    payload.agents ?? [],
    readinessPayload?.readiness
  );

  writeDesktopState({
    ...readDesktopState(),
    firstRunGuideShownAt: new Date().toISOString()
  });

  return {
    guideTarget,
    skipped: false
  };
}

function secureWebPreferences() {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    preload: preloadPath,
    sandbox: true
  };
}

function getLaunchAtStartupStatus() {
  if (!app.isPackaged || !["win32", "darwin"].includes(process.platform)) {
    return buildLaunchAtStartupStatus({
      isPackaged: app.isPackaged,
      platform: process.platform
    });
  }

  const settings = app.getLoginItemSettings(
    launchAtStartupQueryOptions(process.execPath, process.platform)
  );

  return buildLaunchAtStartupStatus({
    isPackaged: true,
    platform: process.platform,
    registryEntry:
      process.platform === "win32"
        ? readWindowsLaunchAtStartupEntry(process.execPath)
        : undefined,
    settings
  });
}

function setLaunchAtStartupEnabled(enabled) {
  const current = getLaunchAtStartupStatus();

  if (!current.canConfigure) {
    throw new Error(
      "Launch at startup is available only in packaged Windows or macOS desktop builds."
    );
  }

  if (process.platform === "win32") {
    setWindowsLaunchAtStartupEntry(enabled, process.execPath);
  } else {
    app.setLoginItemSettings(
      launchAtStartupSetOptions(enabled, process.execPath, process.platform)
    );
  }

  return getLaunchAtStartupStatus();
}

function expectedWindowsStartupCommand(executablePath) {
  return `"${executablePath}" --background`;
}

function readWindowsLaunchAtStartupEntry(executablePath) {
  const result = spawnSync("reg", [
    "query",
    windowsRunKey,
    "/v",
    windowsRunValueName
  ], {
    encoding: "utf8",
    windowsHide: true
  });

  if (result.status !== 0) {
    return {
      command: undefined,
      exists: false,
      matchesExpected: false
    };
  }

  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const line = output
    .split(/\r?\n/)
    .find((candidate) => candidate.includes(windowsRunValueName));
  const command = line?.replace(/^.*REG_\w+\s+/i, "").trim();
  const expected = expectedWindowsStartupCommand(executablePath);

  return {
    command,
    exists: Boolean(command),
    matchesExpected: normalizeWindowsRunCommand(command) === normalizeWindowsRunCommand(expected)
  };
}

function setWindowsLaunchAtStartupEntry(enabled, executablePath) {
  const args = enabled
    ? [
        "add",
        windowsRunKey,
        "/v",
        windowsRunValueName,
        "/t",
        "REG_SZ",
        "/d",
        expectedWindowsStartupCommand(executablePath),
        "/f"
      ]
    : ["delete", windowsRunKey, "/v", windowsRunValueName, "/f"];
  const result = spawnSync("reg", args, {
    encoding: "utf8",
    windowsHide: true
  });

  if (result.status !== 0 && enabled) {
    throw new Error(
      `Could not update Windows startup entry: ${result.stderr || result.stdout}`
    );
  }

  if (result.status !== 0 && !enabled) {
    return;
  }
}

function normalizeWindowsRunCommand(command) {
  return String(command ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function getDashboardClosePreferenceStatus() {
  return buildDashboardClosePreferenceStatus(readDesktopState());
}

function setDashboardClosePreferenceMode(mode) {
  if (!isDashboardClosePreferenceMode(mode)) {
    throw new Error("Unsupported dashboard close preference mode.");
  }

  writeDesktopState({
    ...readDesktopState(),
    dashboardClosePreference: {
      mode: normalizeDashboardClosePreferenceMode(mode)
    }
  });

  return getDashboardClosePreferenceStatus();
}

function getFirstRunOnboardingPreferences() {
  return normalizeFirstRunOnboardingPreferences(
    readDesktopState().firstRunOnboarding
  );
}

function setFirstRunOnboardingPreferences(input) {
  const preferences = normalizeFirstRunOnboardingPreferences(input);

  writeDesktopState({
    ...readDesktopState(),
    firstRunOnboarding: preferences
  });

  return getFirstRunOnboardingPreferences();
}

function normalizeFirstRunOnboardingPreferences(input) {
  const value = input && typeof input === "object" ? input : {};
  const agents = value.agents && typeof value.agents === "object" ? value.agents : {};
  const codex = agents.codex !== false;
  const claude = agents.claude !== false;
  const rawClaudeSources =
    value.claudeSources && typeof value.claudeSources === "object"
      ? value.claudeSources
      : undefined;
  let claudeDesktop =
    rawClaudeSources?.desktop === true ||
    (!rawClaudeSources && value.claudeSource !== "cli");
  let claudeCli =
    rawClaudeSources?.cli === true ||
    (!rawClaudeSources && value.claudeSource === "cli");

  if (!claudeDesktop && !claudeCli) {
    claudeDesktop = true;
  }

  const claudeSource = claudeDesktop ? "desktop" : "cli";

  return {
    agents: {
      claude,
      codex
    },
    claudeSources: {
      cli: claudeCli,
      desktop: claudeDesktop
    },
    claudeSource,
    completed: value.completed === true
  };
}

function desktopText(en, zh) {
  return uiLanguage() === "zh" ? zh : en;
}

// The renderer owns the language choice; the last reported value is kept so the
// tray is already correct before any window has loaded.
function uiLanguage() {
  currentUiLanguage ??= normalizeUiLanguage(readDesktopState().language);
  return currentUiLanguage;
}

function setUiLanguage(value) {
  if ((value !== "en" && value !== "zh") || value === uiLanguage()) {
    return uiLanguage();
  }

  currentUiLanguage = value;
  writeDesktopState({ ...readDesktopState(), language: value });
  applyTrayStatus();
  return currentUiLanguage;
}

function createTrayIcon() {
  return createIconFromPaths(trayIconPngPath, trayIconSvgPath, 32);
}

function createAppIcon(size) {
  return createIconFromPaths(appIconPngPath, appIconSvgPath, size);
}

function createIconFromPaths(pngPath, svgPath, size) {
  try {
    const image = nativeImage.createFromPath(pngPath);

    if (!image.isEmpty()) {
      return size
        ? image.resize({ height: size, quality: "best", width: size })
        : image;
    }
  } catch {
    // Fall through to the inline fallback icon.
  }

  try {
    const svg = readFileSync(svgPath, "utf8");
    const image = nativeImage.createFromDataURL(
      `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`
    );

    if (!image.isEmpty()) {
      return size
        ? image.resize({ height: size, quality: "best", width: size })
        : image;
    }
  } catch {
    // Fall through to the inline fallback icon.
  }

  return createFallbackIcon(size);
}

function createFallbackIcon(size) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
      <rect x="6" y="6" width="244" height="244" rx="56" fill="#151a17"/>
      <circle cx="112" cy="112" r="73" fill="none" stroke="#56d6af" stroke-width="22" stroke-linecap="round"/>
      <path d="M112 39a73 73 0 0 1 70 52" fill="none" stroke="#e7b35c" stroke-width="22" stroke-linecap="round"/>
      <circle cx="112" cy="112" r="35" fill="#f6f5f2"/>
      <circle cx="112" cy="112" r="18" fill="#151a17"/>
      <path d="M157 158l50 50" fill="none" stroke="#f6f5f2" stroke-width="22" stroke-linecap="round"/>
      <path d="M171 172l36 36" fill="none" stroke="#56d6af" stroke-width="10" stroke-linecap="round"/>
    </svg>
  `;

  const image = nativeImage.createFromDataURL(
    `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`
  );

  return size
    ? image.resize({ height: size, quality: "best", width: size })
    : image;
}

function resolveWidgetBounds() {
  const savedBounds = readDesktopState().widgetBounds;
  const workArea = screen.getPrimaryDisplay().workArea;
  const bounds = resolveSavedWidgetBounds({
    clampToWorkArea: false,
    savedBounds,
    widgetSize,
    workArea
  });

  return clampBoundsToNearestDisplay(bounds);
}

function clampBoundsToNearestDisplay(bounds) {
  const display = screen.getDisplayNearestPoint({
    x: bounds.x,
    y: bounds.y
  });
  const workArea = display.workArea;

  return {
    ...bounds,
    x: clamp(bounds.x, workArea.x + 8, workArea.x + workArea.width - bounds.width - 8),
    y: clamp(bounds.y, workArea.y + 8, workArea.y + workArea.height - bounds.height - 8)
  };
}

function scheduleSaveWidgetBounds() {
  if (!widgetWindow || !widgetWindow.isVisible()) {
    return;
  }

  if (saveWidgetBoundsTimer) {
    clearTimeout(saveWidgetBoundsTimer);
  }

  saveWidgetBoundsTimer = setTimeout(saveWidgetBounds, 250);
}

function saveWidgetBounds() {
  if (!widgetWindow) {
    return;
  }

  const state = readDesktopState();
  const bounds = widgetWindow.getBounds();
  writeDesktopState({
    ...state,
    widgetBounds: {
      x: bounds.x,
      y: bounds.y
    }
  });
}

function readDesktopState() {
  try {
    if (!existsSync(desktopStatePath)) {
      return {};
    }

    const parsed = JSON.parse(readFileSync(desktopStatePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDesktopState(state) {
  mkdirSync(path.dirname(desktopStatePath), { recursive: true });
  writeFileSync(desktopStatePath, JSON.stringify(state, null, 2));
}

async function shouldRefreshFromClaudeStatusline(agents) {
  const setupPayload = await getJson(`${baseUrl}/api/setup/claude-statusline`);

  return shouldRefreshForClaudeStatusline(agents, setupPayload.status);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        let body = "";

        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          if (response.statusCode !== 200) {
            reject(new Error(`HTTP ${response.statusCode}`));
            return;
          }

          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });
}

function postJson(url) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method: "POST" }, (response) => {
      response.resume();

      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }

      response.on("end", resolve);
    });

    request.on("error", reject);
    request.end();
  });
}

async function findFreePort(start, end) {
  for (let port = start; port <= end; port += 1) {
    if (await isPortFree(port)) {
      return port;
    }
  }

  throw new Error(`No free localhost port between ${start} and ${end}`);
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();

    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

function waitForHealth(url, options = {}) {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const failure = options.getFailure?.();

      if (failure) {
        reject(new Error(failure));
        return;
      }

      http
        .get(url, (response) => {
          response.resume();

          if (response.statusCode === 200) {
            resolve();
            return;
          }

          retry(check, startedAt, reject, options);
        })
        .on("error", () => retry(check, startedAt, reject, options));
    };

    check();
  });
}

function retry(callback, startedAt, reject, options = {}) {
  const failure = options.getFailure?.();

  if (failure) {
    reject(new Error(failure));
    return;
  }

  if (Date.now() - startedAt > 10_000) {
    reject(new Error("AIQD backend did not become ready within 10 seconds"));
    return;
  }

  setTimeout(callback, 200);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

const bridge = window.aiqdDesktop;
const panel = document.querySelector("#software-updates");
if (bridge?.getUpdateState && panel) {
  let busy = false;
  let lastRender;
  async function render() {
    if (busy) return;
    try {
      const state = await bridge.getUpdateState();
      const zh = document.documentElement.lang.startsWith("zh");
      const renderKey = JSON.stringify([state, zh]);
      if (renderKey === lastRender) return;
      lastRender = renderKey;
      const t = (en, cn) => zh ? cn : en;
      panel.hidden = false;
      const messages = {
        idle: t("Automatically checks on startup and every six hours.", "启动时及每六小时自动检查新版本。"),
        unsupported: t("Updates are available in the installed Windows app.", "请在已安装的 Windows 应用中使用更新功能。"),
        checking: t("Checking for updates…", "正在检查更新…"),
        current: t("You are up to date.", "当前已是最新版本。"),
        available: t(`Version ${state.version} is available.`, `发现新版本 ${state.version}。`),
        downloading: t(`Downloading: ${state.percent}%`, `正在下载：${state.percent}%`),
        downloaded: t("Update downloaded. Restart to install.", "更新已下载，重启即可安装。"),
        installing: t("Restarting to install…", "正在重启安装…"),
        error: t("Update failed. Check your connection and retry.", "更新失败，请检查网络后重试。")
      };
      const title = document.createElement("h2");
      title.textContent = t("Software updates", "软件更新");
      const description = document.createElement("p");
      description.textContent = `AIQD ${state.currentVersion} · ${messages[state.status] ?? ""}`;
      panel.replaceChildren(title, description);
      const actions = {
        idle: ["checkForUpdates", t("Check for updates", "检查更新")],
        current: ["checkForUpdates", t("Check again", "再次检查")],
        error: ["checkForUpdates", t("Retry", "重试")],
        available: ["downloadUpdate", t("Download update", "下载更新")],
        downloaded: ["installUpdate", t("Restart and install", "重启并安装")]
      };
      const action = actions[state.status];
      if (action) {
        const button = document.createElement("button");
        button.className = "button";
        button.textContent = action[1];
        button.addEventListener("click", async () => {
          busy = true;
          button.disabled = true;
          // Keep progress polling active while the download promise is pending.
          const operation = bridge[action[0]]();
          busy = false;
          try { await operation; } catch { /* A later poll can recover after shutdown or a transient IPC failure. */ }
          lastRender = undefined;
          await render();
        });
        panel.append(button);
      }
    } catch { /* Keep the dashboard usable if the desktop bridge is unavailable. */ }
  }
  void render();
  setInterval(() => { if (!document.hidden) void render(); }, 1500);
}

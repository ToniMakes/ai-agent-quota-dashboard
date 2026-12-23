// Keep update lifecycle independent from quota collection and renderer code.
function createUpdateController({ updater, version, supported, onAvailable = () => {}, onInstall = () => {} }) {
  let state = { status: supported ? "idle" : "unsupported", currentVersion: version };
  let pending;
  let timer;
  let initialTimer;
  const listeners = new Set();
  const publish = (changes) => {
    state = { ...state, ...changes };
    for (const listener of listeners) listener({ ...state });
  };
  if (supported) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.on("checking-for-update", () => publish({ status: "checking", error: undefined }));
    updater.on("update-available", (info) => {
      publish({ status: "available", version: info.version, percent: 0 });
      onAvailable(info.version);
    });
    updater.on("update-not-available", () => publish({ status: "current" }));
    updater.on("download-progress", (info) => publish({ status: "downloading", percent: Math.round(info.percent) }));
    updater.on("update-downloaded", (info) => publish({ status: "downloaded", version: info.version, percent: 100 }));
    updater.on("error", () => publish({ status: "error", error: "Update failed. Check your connection and try again." }));
  }
  async function run(operation) {
    if (!supported || pending) return { ...state };
    pending = Promise.resolve().then(operation);
    try { await pending; }
    catch { publish({ status: "error", error: "Update failed. Check your connection and try again." }); }
    finally { pending = undefined; }
    return { ...state };
  }
  return {
    getState: () => ({ ...state }),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    check() {
      if (["available", "downloading", "downloaded", "installing"].includes(state.status)) return Promise.resolve({ ...state });
      return run(() => updater.checkForUpdates());
    },
    download() {
      if (pending || state.status !== "available") return Promise.resolve({ ...state });
      publish({ status: "downloading", percent: 0 });
      return run(() => updater.downloadUpdate());
    },
    install() {
      if (state.status === "downloaded") {
        publish({ status: "installing" });
        onInstall();
        try { updater.quitAndInstall(true, true); }
        catch { publish({ status: "error", error: "Update installation failed. Try again." }); }
      }
      return { ...state };
    },
    start() {
      if (!supported || timer) return;
      initialTimer = setTimeout(() => void this.check(), 15_000);
      timer = setInterval(() => void this.check(), 6 * 60 * 60 * 1000);
      initialTimer.unref?.();
      timer.unref?.();
    },
    dispose() { clearTimeout(initialTimer); clearInterval(timer); listeners.clear(); }
  };
}
module.exports = { createUpdateController };

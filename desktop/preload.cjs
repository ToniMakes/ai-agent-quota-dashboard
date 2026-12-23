const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aiqdDesktop", {
  getUpdateState: () => ipcRenderer.invoke("updates:get"),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  downloadUpdate: () => ipcRenderer.invoke("updates:download"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  getDashboardClosePreference: () =>
    ipcRenderer.invoke("dashboard-close-preference:get"),
  getFirstRunOnboarding: () => ipcRenderer.invoke("first-run-onboarding:get"),
  getLaunchAtStartup: () => ipcRenderer.invoke("launch-at-startup:get"),
  hideCurrentWindow: () => ipcRenderer.invoke("hide-current-window"),
  openDashboard: (view, target) => ipcRenderer.invoke("open-dashboard", view, target),
  setDashboardClosePreference: (mode) =>
    ipcRenderer.invoke("dashboard-close-preference:set", mode),
  setFirstRunOnboarding: (preferences) =>
    ipcRenderer.invoke("first-run-onboarding:set", preferences),
  setLanguage: (language) => ipcRenderer.invoke("ui-language:set", language),
  setLaunchAtStartup: (enabled) =>
    ipcRenderer.invoke("launch-at-startup:set", Boolean(enabled)),
  showNotification: (title, body) =>
    ipcRenderer.invoke("show-notification", String(title), String(body)),
  getQuotaResetReminders: () => ipcRenderer.invoke("quota-reset-reminders:get"),
  setQuotaResetReminder: (reminder, enabled) =>
    ipcRenderer.invoke("quota-reset-reminders:set", reminder, Boolean(enabled)),
  toggleWidget: () => ipcRenderer.invoke("toggle-widget")
});

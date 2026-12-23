const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createUpdateController } = require("./updates.cjs");

function fixture() {
  const updater = new EventEmitter();
  const calls = [];
  updater.checkForUpdates = async () => { calls.push("check"); updater.emit("update-available", { version: "0.2.0" }); };
  updater.downloadUpdate = async () => { calls.push("download"); updater.emit("download-progress", { percent: 48.5 }); updater.emit("update-downloaded", { version: "0.2.0" }); };
  updater.quitAndInstall = (...args) => calls.push(args);
  const controller = createUpdateController({ updater, version: "0.1.0", supported: true, onInstall: () => calls.push("prepare-quit") });
  return { updater, calls, controller };
}
test("requires explicit download and install, preserving a ready update across checks", async () => {
  const { updater, controller, calls } = fixture();
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  controller.install();
  await controller.download();
  assert.deepEqual(calls, []);
  await controller.check();
  assert.equal(controller.getState().status, "available");
  await controller.download();
  await controller.check();
  assert.equal(controller.getState().status, "downloaded");
  controller.install();
  assert.deepEqual(calls, ["check", "download", "prepare-quit", [true, true]]);
});
test("failed download can be checked and downloaded again", async () => {
  const { updater, controller } = fixture();
  await controller.check();
  updater.downloadUpdate = async () => { throw new Error("network"); };
  await controller.download();
  assert.equal(controller.getState().status, "error");
  await controller.check();
  assert.equal(controller.getState().status, "available");
});
test("coalesces concurrent checks and disables updates in source mode", async () => {
  const { controller, calls } = fixture();
  await Promise.all([controller.check(), controller.check()]);
  assert.deepEqual(calls, ["check"]);
  const disabled = createUpdateController({ version: "0.1.0", supported: false });
  await disabled.check();
  await disabled.download();
  disabled.install();
  assert.equal(disabled.getState().status, "unsupported");
});

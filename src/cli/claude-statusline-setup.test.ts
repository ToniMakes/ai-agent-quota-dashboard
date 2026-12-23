import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { setupClaudeStatusline } from "./claude-statusline-setup.js";

describe("claude statusline setup", () => {
  it("writes a shim without changing Claude settings by default", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aiqd-setup-"));

    try {
      const settingsPath = join(directory, ".claude", "settings.json");
      const result = await setupClaudeStatusline({
        shimPath: join(directory, ".aiqd", "claude-statusline.ps1"),
        argv: [],
        entryPointUrl: pathToFileURL(join(directory, "dist", "index.js")).href,
        settingsPath
      });

      assert.equal(result.wroteShim, true);
      assert.equal(result.wroteSettings, false);
      assert.equal(existsSync(result.shimPath), true);
      assert.equal(existsSync(settingsPath), false);
      const shimContent = await readFile(result.shimPath, "utf8");

      if (platform() === "win32") {
        assert.match(shimContent, /ReadToEnd/);
      } else {
        assert.match(shimContent, /claude-statusline-sink/);
      }

      assert.match(result.message, /No Claude settings were changed/);
      assert.match(result.message, /Real-data check/);
      assert.match(result.message, /npm run build/);
      assert.match(result.message, /claude-statusline-sink --self-test/);
      assert.match(result.message, /node dist\/index\.js doctor/);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("writes to the same configured paths that the status check reads", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aiqd-setup-"));
    const names = ["AIQD_CLAUDE_SETTINGS_PATH", "AIQD_CLAUDE_STATUSLINE_SHIM_PATH"];
    const previous = names.map((name) => process.env[name]);
    const settingsPath = join(directory, "settings.json");
    const shimPath = join(directory, "shim", "claude-statusline.ps1");

    try {
      process.env.AIQD_CLAUDE_SETTINGS_PATH = settingsPath;
      process.env.AIQD_CLAUDE_STATUSLINE_SHIM_PATH = shimPath;
      const result = await setupClaudeStatusline({
        // Without --write, a regression here cannot touch real settings.
        argv: [],
        entryPointUrl: pathToFileURL(join(directory, "dist", "index.js")).href
      });

      assert.equal(result.settingsPath, settingsPath);
      assert.equal(result.shimPath, shimPath);
      assert.equal(existsSync(shimPath), true);
    } finally {
      names.forEach((name, index) => {
        const value = previous[index];
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      });
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("writes Claude settings when explicitly requested", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aiqd-setup-"));

    try {
      const settingsPath = join(directory, ".claude", "settings.json");
      const result = await setupClaudeStatusline({
        shimPath: join(directory, ".aiqd", "claude-statusline.ps1"),
        argv: ["--write"],
        entryPointUrl: pathToFileURL(join(directory, "dist", "index.js")).href,
        settingsPath
      });
      const settings = JSON.parse(await readFile(settingsPath, "utf8"));

      assert.equal(result.wroteSettings, true);
      assert.equal(settings.statusLine.type, "command");
      assert.match(settings.statusLine.command, /claude-statusline/);
      assert.match(result.message, /Settings were updated/);
      assert.match(result.message, /Open Claude Code/);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});

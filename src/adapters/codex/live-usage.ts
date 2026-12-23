import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { appVersion } from "../../core/app-version.js";
import { isRecord } from "../parse-utils.js";

async function codexCommand(): Promise<string> {
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const root = join(process.env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
    try {
      const candidates = await Promise.all((await readdir(root)).map(async (name) => {
        const path = join(root, name, "codex.exe");
        try { return { path, modified: (await stat(path)).mtimeMs }; } catch { return undefined; }
      }));
      const latest = candidates.filter((item) => item !== undefined)
        .sort((a, b) => b.modified - a.modified)[0];
      if (latest) return latest.path;
    } catch { /* Fall back to a CLI installed on PATH. */ }
  }
  return "codex";
}

// Only initialize and read account limits: no threads, inference, or credit consumption.
export async function readLiveCodexUsage(
  command?: string,
  args = ["app-server", "--listen", "stdio://"],
  timeoutMs = 10_000
): Promise<Record<string, unknown>> {
  const executable = command ?? await codexCommand();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    const finish = (result?: Record<string, unknown>, error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.kill();
      if (result) resolve(result);
      else reject(error ?? new Error("Codex usage read failed"));
    };
    const timer = setTimeout(() => finish(undefined, new Error("Codex usage read timed out")), timeoutMs);
    child.on("error", () => finish(undefined, new Error("Codex CLI could not be started")));
    child.on("exit", () => finish(undefined, new Error("Codex app-server exited before returning usage")));
    child.stdin.on("error", () => finish(undefined, new Error("Codex app-server input closed")));
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    lines.on("line", (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (!isRecord(message) || (message.id !== 1 && message.id !== 2)) return;
      if (message.error) { finish(undefined, new Error("Codex app-server rejected the usage request")); return; }
      if (message.id === 1) {
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read", params: { excludeResetCreditDetails: false } });
      } else if (isRecord(message.result)) {
        finish(message.result);
      } else {
        finish(undefined, new Error("Codex returned an invalid usage response"));
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "aiqd", title: "AI Agent Quota Dashboard", version: appVersion } } });
  });
}

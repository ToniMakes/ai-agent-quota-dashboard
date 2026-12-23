import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildClaudeStatuslineShim,
  inspectClaudeStatuslineShim
} from "./claude-statusline-shim.js";

async function withDirectory(run: (directory: string) => Promise<void>) {
  // The name covers quotes and non-ASCII characters in user folders.
  const directory = await mkdtemp(join(tmpdir(), "aiqd-shim 用户's-"));

  try {
    await run(directory);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

describe("claude statusline shim", () => {
  for (const hostPlatform of ["win32", "linux"] as const) {
    it(`detects a moved entry file (${hostPlatform})`, async () => {
      await withDirectory(async (directory) => {
        const entryPoint = join(directory, "index.js");
        const shim = buildClaudeStatuslineShim({
          shimPath: join(directory, "claude-statusline.ps1"),
          entryPoint,
          hostPlatform,
          runtimePath: process.execPath
        });
        await writeFile(shim.path, shim.content);

        assert.deepEqual(await inspectClaudeStatuslineShim(shim.path), {
          issue: "target_missing",
          missingPath: entryPoint
        });

        await writeFile(entryPoint, "");
        assert.deepEqual(await inspectClaudeStatuslineShim(shim.path), {});
      });
    });

    it(`runs the packaged executable as Node.js (${hostPlatform})`, async () => {
      await withDirectory(async (directory) => {
        const runtimePath = join(directory, "AIQD.exe");
        const archive = join(directory, "app.asar");
        await writeFile(runtimePath, "");
        await writeFile(archive, "");
        const shim = buildClaudeStatuslineShim({
          shimPath: join(directory, "claude-statusline.ps1"),
          entryPoint: join(archive, "dist", "index.js"),
          hostPlatform,
          runtimePath
        });
        await writeFile(shim.path, shim.content);

        assert.match(shim.content, /ELECTRON_RUN_AS_NODE/);
        assert.deepEqual(await inspectClaudeStatuslineShim(shim.path), {});

        // Shims written by 0.1.0 have no such line.
        await writeFile(
          shim.path,
          shim.content
            .split("\n")
            .filter((line) => !line.includes("ELECTRON_RUN_AS_NODE"))
            .join("\n")
        );
        assert.deepEqual(await inspectClaudeStatuslineShim(shim.path), {
          issue: "runtime_mode_missing"
        });
      });
    });
  }

  it("does not judge a missing or unfamiliar script", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "custom.ps1");
      assert.deepEqual(await inspectClaudeStatuslineShim(path), {});
      await writeFile(path, "Write-Output 'mine'\n");
      assert.deepEqual(await inspectClaudeStatuslineShim(path), {});
    });
  });

  it(
    "passes stdin to the receiver from a non-ASCII folder",
    { skip: platform() !== "win32" },
    async () => {
      await withDirectory(async (directory) => {
        const entryDirectory = join(directory, "程序");
        const entryPoint = join(entryDirectory, "index.cjs");
        await mkdir(entryDirectory);
        // PowerShell adds a BOM to piped input on UTF-8 consoles; the real
        // receiver accepts it, so this stand-in does too.
        await writeFile(
          entryPoint,
          "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>console.log(process.argv[2]+':'+JSON.parse(s.replace(/^\\uFEFF/,'')).ok));"
        );
        const shim = buildClaudeStatuslineShim({
          shimPath: join(directory, "claude-statusline.ps1"),
          entryPoint
        });
        await writeFile(shim.path, shim.content);

        const result = spawnSync(
          "powershell",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", shim.path],
          { encoding: "utf8", input: '{"ok":true}' }
        );

        assert.equal(result.stdout.trim(), "claude-statusline-sink:true");
      });
    }
  );
});

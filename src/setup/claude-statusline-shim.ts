import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { platform } from "node:os";

// The shim is the small script Claude Code calls. It stores absolute paths, so
// it stops working when AIQD or Node.js moves. Building and inspecting it live
// together so that both always agree on the format.

export type ClaudeStatuslineShim = {
  command: string;
  content: string;
  path: string;
};

export type ClaudeStatuslineShimIssue =
  // The Node.js runtime or the AIQD entry file no longer exists.
  | "target_missing"
  // The runtime is the packaged AIQD executable, but the shim does not tell it
  // to run as Node.js, so it opens the app instead of recording quota.
  | "runtime_mode_missing";

export type ClaudeStatuslineShimInspection = {
  issue?: ClaudeStatuslineShimIssue;
  missingPath?: string;
};

export function buildClaudeStatuslineShim(options: {
  entryPoint: string;
  hostPlatform?: NodeJS.Platform;
  runtimePath?: string;
  shimPath: string;
}): ClaudeStatuslineShim {
  const path = options.shimPath;
  const runtimePath = options.runtimePath ?? process.execPath;
  const needsNodeMode = !isNodeExecutable(runtimePath);

  if ((options.hostPlatform ?? platform()) === "win32") {
    const lines = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$inputJson = [Console]::In.ReadToEnd()",
      ...(needsNodeMode ? ["$env:ELECTRON_RUN_AS_NODE = '1'"] : []),
      `$node = ${toPowerShellString(runtimePath)}`,
      `$entry = ${toPowerShellString(options.entryPoint)}`,
      // PowerShell only waits for a windowed executable, such as packaged AIQD,
      // when its output is piped.
      "$inputJson | & $node $entry claude-statusline-sink | Write-Output"
    ];

    return {
      command: `powershell -NoProfile -ExecutionPolicy Bypass -File ${toForwardSlashPath(
        path
      )}`,
      // Windows PowerShell reads a script without a BOM in the system code
      // page, which breaks paths that contain non-ASCII characters.
      content: `\uFEFF${lines.join("\n")}\n`,
      path
    };
  }

  const lines = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    ...(needsNodeMode ? ["export ELECTRON_RUN_AS_NODE=1"] : []),
    `${shellQuote(runtimePath)} ${shellQuote(
      options.entryPoint
    )} claude-statusline-sink`
  ];

  return {
    command: shellQuote(path),
    content: `${lines.join("\n")}\n`,
    path
  };
}

export async function inspectClaudeStatuslineShim(
  path: string
): Promise<ClaudeStatuslineShimInspection> {
  let content: string;

  try {
    content = await readFile(path, "utf8");
  } catch {
    return {};
  }

  const target = readShimTarget(content);

  // An unfamiliar script may be a user's own; do not claim that it is broken.
  if (!target) {
    return {};
  }

  const missingPath = [target.runtimePath, target.entryPoint].find(
    (candidate) => !targetExists(candidate)
  );

  if (missingPath) {
    return { issue: "target_missing", missingPath };
  }

  if (
    !isNodeExecutable(target.runtimePath) &&
    !content.includes("ELECTRON_RUN_AS_NODE")
  ) {
    return { issue: "runtime_mode_missing" };
  }

  return {};
}

function readShimTarget(
  content: string
): { entryPoint: string; runtimePath: string } | undefined {
  const runtime = /^\$node = '((?:[^']|'')*)'\s*$/m.exec(content)?.[1];
  const entry = /^\$entry = '((?:[^']|'')*)'\s*$/m.exec(content)?.[1];

  if (runtime && entry) {
    return {
      entryPoint: entry.replaceAll("''", "'"),
      runtimePath: runtime.replaceAll("''", "'")
    };
  }

  const shell =
    /^'((?:[^']|'\\'')*)' '((?:[^']|'\\'')*)' claude-statusline-sink\s*$/m.exec(
      content
    );

  if (shell?.[1] && shell[2]) {
    return {
      entryPoint: shell[2].replaceAll("'\\''", "'"),
      runtimePath: shell[1].replaceAll("'\\''", "'")
    };
  }

  return undefined;
}

function targetExists(path: string): boolean {
  // Plain Node.js cannot see inside app.asar, so check the archive itself.
  const archive = /^.*?\.asar(?=[\\/])/i.exec(path)?.[0];
  return existsSync(archive ?? path);
}

function isNodeExecutable(path: string): boolean {
  return /(?:^|[\\/])node(?:js)?(?:\.exe)?$/i.test(path);
}

function toPowerShellString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function toForwardSlashPath(value: string): string {
  const normalized = value.replaceAll("\\", "/");
  return normalized.includes(" ") ? `"${normalized}"` : normalized;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

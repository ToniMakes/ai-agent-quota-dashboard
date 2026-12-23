import { createReadStream } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

export type SessionFile = { path: string; updatedAt: Date; size: number };

export type JsonRecord = Record<string, unknown>;

export const sessionIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

export function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function parseJsonLine(line: string): JsonRecord | undefined {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    return undefined;
  }
}

// A missing directory means the tool is not installed, not that reading failed.
export async function listDirectory(path: string, recursive = false): Promise<string[]> {
  try {
    return (await readdir(path, { recursive })).map((name) => join(path, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

export async function newestFiles(
  paths: string[],
  options: { since?: Date; limit: number }
): Promise<SessionFile[]> {
  const files = await Promise.all(
    paths.map(async (path) => {
      try {
        const stats = await stat(path);
        return { path, updatedAt: stats.mtime, size: stats.size };
      } catch {
        return undefined; // Removed since it was listed.
      }
    })
  );

  return files
    .filter((file): file is SessionFile => file !== undefined && file.size > 0)
    .filter((file) => !options.since || file.updatedAt >= options.since)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, options.limit);
}

// Session files reach tens of megabytes, so listing reads only one end.
export async function readFilePart(
  file: SessionFile,
  bytes: number,
  from: "start" | "end"
): Promise<string[]> {
  const length = Math.min(bytes, file.size);
  const handle = await open(file.path, "r");

  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(
      buffer,
      0,
      length,
      from === "start" ? 0 : file.size - length
    );
    return buffer.toString("utf8", 0, bytesRead).split("\n");
  } finally {
    await handle.close();
  }
}

export async function* readLines(path: string): AsyncGenerator<string> {
  yield* createInterface({
    input: createReadStream(path, "utf8"),
    crlfDelay: Infinity
  });
}

export function projectName(cwd: unknown): string | undefined {
  const path = asText(cwd)?.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, "");
  return path ? asText(basename(path.replaceAll("\\", "/"))) : undefined;
}

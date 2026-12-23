import { homedir } from "node:os";
import { basename, join } from "node:path";
import type {
  SessionSummary,
  SessionUsageRecord,
  SessionUsageSource
} from "../../core/workload.js";
import {
  asCount,
  asRecord,
  asText,
  listDirectory,
  newestFiles,
  parseJsonLine,
  projectName,
  readFilePart,
  readLines,
  sessionIdPattern,
  type SessionFile
} from "../session-files.js";

// Claude Code sessions, including those started in the Claude Desktop Code tab.
export function createClaudeSessionSource(
  configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
): SessionUsageSource {
  const listSessionPaths = async () => {
    const projects = await listDirectory(join(configDir, "projects"));
    const entries = await Promise.all(
      projects.map((path) => listDirectory(path).catch(() => []))
    );
    return entries.flat().filter((path) => sessionIdPattern.test(sessionIdOf(path)));
  };

  return {
    async listSessions(options) {
      const files = await newestFiles(
        (await listSessionPaths()).filter((path) => path.endsWith(".jsonl")),
        options
      );
      return Promise.all(files.map(summarize));
    },

    async readUsage({ id }) {
      const path = (await listSessionPaths()).find(
        (item) => item.endsWith(".jsonl") && sessionIdOf(item) === id
      );

      if (!path) {
        return undefined;
      }

      const subagents = (
        await listDirectory(join(path.slice(0, -".jsonl".length), "subagents"), true)
      ).filter((item) => item.endsWith(".jsonl"));
      const records = [];

      for (const file of [path, ...subagents]) {
        records.push(...(await readClaudeUsage(readLines(file), id)));
      }

      return records;
    }
  };
}

export async function readClaudeUsage(
  lines: AsyncIterable<string> | Iterable<string>,
  sessionId: string
): Promise<SessionUsageRecord[]> {
  const records = new Map<string, SessionUsageRecord>();

  for await (const line of lines) {
    if (!line.includes('"usage"')) {
      continue;
    }

    const entry = parseJsonLine(line);
    const message = asRecord(entry?.message);
    const usage = asRecord(message?.usage);
    const messageId = asText(message?.id);
    const observedAt = asText(entry?.timestamp);

    if (entry?.type !== "assistant" || !usage || !messageId || !observedAt) {
      continue;
    }

    // Forked sessions begin with a copy of the original session's messages.
    // This field still names the session that actually made the request.
    const requestedBy = asText(entry.requestSessionId);

    if (requestedBy && requestedBy !== sessionId) {
      continue;
    }

    // One response is written as several lines that repeat its usage.
    const key = `claude:${messageId}`;
    records.set(key, {
      key,
      observedAt: records.get(key)?.observedAt ?? observedAt,
      usage: {
        inputTokens: asCount(usage.input_tokens),
        outputTokens: asCount(usage.output_tokens),
        cacheReadTokens: asCount(usage.cache_read_input_tokens),
        cacheWriteTokens: asCount(usage.cache_creation_input_tokens)
      }
    });
  }

  return [...records.values()];
}

async function summarize(file: SessionFile): Promise<SessionSummary> {
  const head = (await readFilePart(file, 64 * 1024, "start")).map(parseJsonLine);
  const title =
    findTitle(await readFilePart(file, 128 * 1024, "end")) ??
    findTitle(await readFilePart(file, 2 * 1024 * 1024, "end"));
  const project = projectName(head.find((entry) => asText(entry?.cwd))?.cwd);
  const startedAt = asText(head.find((entry) => asText(entry?.timestamp))?.timestamp);

  return {
    agent: "claude-code",
    id: sessionIdOf(file.path),
    updatedAt: file.updatedAt.toISOString(),
    ...(title ? { title } : {}),
    ...(project ? { project } : {}),
    ...(startedAt ? { startedAt } : {})
  };
}

function findTitle(lines: string[]): string | undefined {
  for (const line of lines.reverse()) {
    if (line.includes('-title"')) {
      const entry = parseJsonLine(line);

      if (entry?.type === "custom-title") return asText(entry.customTitle);
      if (entry?.type === "ai-title") return asText(entry.aiTitle);
    }
  }

  return undefined;
}

function sessionIdOf(path: string): string {
  return basename(path, ".jsonl");
}

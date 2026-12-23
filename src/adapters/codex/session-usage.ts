import { homedir } from "node:os";
import { join } from "node:path";
import type {
  SessionSummary,
  SessionUsageRecord,
  SessionUsageSource,
  TokenUsage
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
  type JsonRecord,
  type SessionFile
} from "../session-files.js";

export function createCodexSessionSource(
  codexHome = process.env.CODEX_HOME ?? join(homedir(), ".codex")
): SessionUsageSource {
  const listSessionPaths = async () =>
    (
      await Promise.all([
        listDirectory(join(codexHome, "sessions"), true),
        listDirectory(join(codexHome, "archived_sessions"), true)
      ])
    )
      .flat()
      .filter((path) => path.endsWith(".jsonl") && sessionIdPattern.test(sessionIdOf(path)));

  return {
    async listSessions(options) {
      const files = await newestFiles(await listSessionPaths(), options);
      const titles = files.length > 0 ? await readTitles(codexHome) : new Map();
      return Promise.all(files.map((file) => summarize(file, titles)));
    },

    async readUsage({ id }) {
      const path = (await listSessionPaths()).find((item) => sessionIdOf(item) === id);
      return path ? readCodexUsage(readLines(path), id) : undefined;
    }
  };
}

export async function readCodexUsage(
  lines: AsyncIterable<string> | Iterable<string>,
  sessionId: string
): Promise<SessionUsageRecord[]> {
  const records = new Map<string, SessionUsageRecord>();
  let hasRequestRecords = false;
  let previous: JsonRecord | undefined;

  for await (const line of lines) {
    const isRequestRecord = line.includes('"token_usage_record"');

    if (!isRequestRecord && (hasRequestRecords || !line.includes('"token_count"'))) {
      continue;
    }

    const entry = parseJsonLine(line);
    const payload = asRecord(entry?.payload);
    const observedAt = asText(entry?.timestamp);

    if (!payload || !observedAt) {
      continue;
    }

    if (entry?.type === "token_usage_record") {
      const usage = asRecord(payload.usage);
      const responseId = asText(payload.response_id);

      if (usage && responseId) {
        // Newer versions log every request, followed by the running total.
        hasRequestRecords = true;
        const key = `codex:${responseId}`;
        records.set(key, { key, observedAt, usage: toTokenUsage(usage) });
      }

      continue;
    }

    const info = asRecord(payload.info);
    const total = asRecord(info?.total_token_usage);
    const last = asRecord(info?.last_token_usage);

    if (entry?.type !== "event_msg" || payload.type !== "token_count" || !total || !last) {
      continue;
    }

    // Older versions log only a running total, repeated when nothing changed.
    // In a continued session it starts from the earlier session's total, so
    // only the last request counts for the first entry.
    const totalTokens = asCount(total.total_tokens);
    const previousTotal = previous && asCount(previous.total_tokens);

    if (totalTokens !== previousTotal) {
      const key = `codex:${sessionId}:${observedAt}:${totalTokens}`;
      const usage =
        previous && totalTokens > asCount(previousTotal)
          ? subtract(toTokenUsage(total), toTokenUsage(previous))
          : toTokenUsage(last);
      records.set(key, { key, observedAt, usage });
    }

    previous = total;
  }

  return [...records.values()];
}

// Codex includes cached tokens in input_tokens.
function toTokenUsage(usage: JsonRecord): TokenUsage {
  const cacheReadTokens = asCount(usage.cached_input_tokens);
  const cacheWriteTokens = asCount(usage.cache_write_input_tokens);

  return {
    inputTokens: Math.max(
      0,
      asCount(usage.input_tokens) - cacheReadTokens - cacheWriteTokens
    ),
    outputTokens: asCount(usage.output_tokens),
    cacheReadTokens,
    cacheWriteTokens
  };
}

function subtract(current: TokenUsage, previous: TokenUsage): TokenUsage {
  return {
    inputTokens: Math.max(0, current.inputTokens - previous.inputTokens),
    outputTokens: Math.max(0, current.outputTokens - previous.outputTokens),
    cacheReadTokens: Math.max(0, current.cacheReadTokens - previous.cacheReadTokens),
    cacheWriteTokens: Math.max(0, current.cacheWriteTokens - previous.cacheWriteTokens)
  };
}

async function readTitles(codexHome: string): Promise<Map<string, string>> {
  const titles = new Map<string, string>();

  try {
    for await (const line of readLines(join(codexHome, "session_index.jsonl"))) {
      const entry = parseJsonLine(line);
      const id = asText(entry?.id);
      const title = asText(entry?.thread_name);

      if (id && title) titles.set(id, title);
    }
  } catch {
    // Titles are optional; sessions are still listed by project and time.
  }

  return titles;
}

async function summarize(
  file: SessionFile,
  titles: Map<string, string>
): Promise<SessionSummary> {
  const id = sessionIdOf(file.path);
  const title = titles.get(id);
  // The first line also holds long instructions, so it can exceed 64 KB.
  const [firstLine = ""] = await readFilePart(file, 512 * 1024, "start");
  const meta = asRecord(parseJsonLine(firstLine)?.payload);
  const project = projectName(meta?.cwd);
  const startedAt = asText(meta?.timestamp);

  return {
    agent: "codex",
    id,
    updatedAt: file.updatedAt.toISOString(),
    ...(title ? { title } : {}),
    ...(project ? { project } : {}),
    ...(startedAt ? { startedAt } : {})
  };
}

function sessionIdOf(path: string): string {
  return path.slice(-(36 + ".jsonl".length), -".jsonl".length);
}

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { sumSessionUsage } from "../core/workload.js";
import { createClaudeSessionSource, readClaudeUsage } from "./claude-code/session-usage.js";
import { createCodexSessionSource, readCodexUsage } from "./codex/session-usage.js";
import { createSessionUsageSource } from "./session-usage.js";

const id = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const lines = (...entries: unknown[]) => entries.map((entry) => JSON.stringify(entry));

function claudeMessage(messageId: string, output: number, extra: object = {}) {
  return {
    type: "assistant",
    timestamp: "2026-12-24T01:00:00.000Z",
    message: {
      id: messageId,
      usage: {
        input_tokens: 2,
        output_tokens: output,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 10
      }
    },
    ...extra
  };
}

function codexCount(total: number, last: number, second: number) {
  const usage = (tokens: number) => ({
    input_tokens: tokens - 10,
    cached_input_tokens: 5,
    output_tokens: 10,
    total_tokens: tokens
  });
  return {
    type: "event_msg",
    timestamp: `2026-12-24T01:00:0${second}.000Z`,
    payload: {
      type: "token_count",
      info: { total_token_usage: usage(total), last_token_usage: usage(last) }
    }
  };
}

describe("Claude session usage", () => {
  it("counts a response written as several lines once, with its final usage", async () => {
    const records = await readClaudeUsage(
      [...lines(claudeMessage("a", 5), claudeMessage("a", 40), claudeMessage("b", 1)), '{"usage" broken'],
      id
    );

    assert.deepEqual(sumSessionUsage(records), {
      inputTokens: 4,
      outputTokens: 41,
      cacheReadTokens: 200,
      cacheWriteTokens: 20,
      totalTokens: 265
    });
  });

  it("skips messages a fork copied from the original session", async () => {
    const records = await readClaudeUsage(
      lines(
        claudeMessage("copied", 500, { requestSessionId: otherId }),
        claudeMessage("own", 7)
      ),
      id
    );

    assert.deepEqual(records.map((record) => record.key), ["claude:own"]);
  });

  it("lists sessions with their latest title and includes subagent usage", async () => {
    const root = await mkdtemp(join(tmpdir(), "aiqd-claude-sessions-"));

    try {
      const project = join(root, "projects", "demo");
      await mkdir(join(project, id, "subagents"), { recursive: true });
      await writeFile(
        join(project, `${id}.jsonl`),
        lines(
          { type: "custom-title", customTitle: "Old" },
          claudeMessage("main", 1, { cwd: "C:\\work\\site\\.claude\\worktrees\\x" }),
          { type: "custom-title", customTitle: "New" }
        ).join("\n")
      );
      await writeFile(
        join(project, id, "subagents", "agent-1.jsonl"),
        lines(claudeMessage("sub", 2)).join("\n")
      );
      const source = createClaudeSessionSource(root);
      const [session, ...rest] = await source.listSessions({ limit: 10 });

      assert.equal(rest.length, 0);
      assert.equal(session?.title, "New");
      assert.equal(session?.project, "site");
      const usage = await source.readUsage({ agent: "claude-code", id });
      assert.equal(sumSessionUsage(usage ?? []).outputTokens, 3);
      assert.equal(await source.readUsage({ agent: "claude-code", id: "../../x" }), undefined);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});

describe("combined session list", () => {
  it("keeps an idle tool's sessions when another tool has many recent ones", async () => {
    const source = (agent: "codex" | "claude-code", times: string[]) => ({
      listSessions: async ({ limit }: { limit: number }) =>
        times.slice(0, limit).map((updatedAt) => ({ agent, id: updatedAt, updatedAt })),
      readUsage: async () => []
    });
    const sessions = await createSessionUsageSource({
      codex: source("codex", ["2026-12-01"]),
      "claude-code": source("claude-code", ["2026-12-24", "2026-12-23", "2026-12-22"])
    }).listSessions({ limit: 2 });

    assert.deepEqual(sessions.map((item) => item.id), ["2026-12-24", "2026-12-23", "2026-12-01"]);
  });
});

describe("Codex session usage", () => {
  it("ignores the total inherited from an earlier session and repeated totals", async () => {
    const records = await readCodexUsage(
      lines(codexCount(5000, 100, 1), codexCount(5000, 100, 2), codexCount(5300, 200, 3)),
      id
    );
    const totals = sumSessionUsage(records);

    // 100 for the first request, then the 300 the running total grew by.
    assert.equal(totals.totalTokens, 400);
    assert.equal(totals.cacheReadTokens, 5);
  });

  it("prefers per-request records over running totals", async () => {
    const records = await readCodexUsage(
      lines(
        {
          type: "token_usage_record",
          timestamp: "2026-12-24T01:00:00.000Z",
          payload: {
            response_id: "r1",
            usage: { input_tokens: 90, cached_input_tokens: 60, output_tokens: 10, total_tokens: 100 }
          }
        },
        codexCount(9000, 100, 1)
      ),
      id
    );

    assert.deepEqual(sumSessionUsage(records), {
      inputTokens: 30,
      outputTokens: 10,
      cacheReadTokens: 60,
      cacheWriteTokens: 0,
      totalTokens: 100
    });
  });

  it("returns nothing when Codex is not installed", async () => {
    const source = createCodexSessionSource(join(tmpdir(), "aiqd-missing-codex"));
    assert.deepEqual(await source.listSessions({ limit: 10 }), []);
  });
});

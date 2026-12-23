# Data Sources

AIQD prefers local data and may use an official installed tool or API when a feature needs it. It parses only explicit, structured fields. See [Privacy](privacy.md) for what it never reads.

Every source below depends on a local file or CLI output written by a desktop app or CLI (Codex CLI, Claude Code CLI, Claude Desktop). None of them can see usage for an account that only uses a browser-based product (claude.ai or chatgpt.com in a plain web browser, with no desktop app or CLI installed). There is no local file for AIQD to read in that case.

## Local Path Configuration

Users can add explicit scan roots with:

```bash
node dist/index.js config path add codex "C:\path\to\codex-data"
node dist/index.js config path add claude-code "C:\path\to\claude-data"
node dist/index.js config path add claude-desktop "C:\path\to\plan-usage-history.json"
node dist/index.js config path remove codex "C:\path\to\codex-data"
```

These paths are stored in:

```text
~/.ai-agent-quota-dashboard/config.json
```

Configured paths do not relax parser boundaries. Adapters still scan only narrow candidate filenames and parse only supported structured quota/statusline records.

## Claude Desktop Plan Usage History

Status: implemented. Claude Desktop users do not need to open Claude Code CLI to make AIQD useful; this source is an alternative to Claude Code statusline, not a fallback ranked below it.

On Windows, Claude Desktop maintains:

```text
%APPDATA%\Claude\plan-usage-history.json
```

The file shape is a versioned document with `samples`: `{ "version": 2, "samples": [{ "t": <epoch_ms>, "org": "<org-id>", "u": { "fh": <0-100>, "sd": <0-100> } }] }`. `u.fh` and `u.sd` correspond to five-hour and seven-day (weekly) used percentages shown in Claude's Usage settings. AIQD uses only the most recent sample.

Parser:

```text
src/adapters/claude-desktop/parse-plan-usage-history.ts
```

Fixtures:

```text
src/adapters/claude-desktop/__fixtures__/plan-usage-history-sample.json
src/adapters/claude-desktop/__fixtures__/plan-usage-history-empty.json
```

Mapping:

- `u.fh` -> `session_5h`, `u.sd` -> `weekly`
- `t` (epoch ms) -> `observedAt`
- `resetAt` -> not set, because Claude Desktop does not store a reset timestamp
- source -> `local_quota_snapshot`, confidence -> `high`
- `expiresAt` -> `observedAt` plus a fixed max-age window (a local freshness deadline only; see the boundary notes below)

Implementation boundary:

- Parse only usage percentages and observation timestamps.
- Convert used percentages into remaining percentages for AIQD cards.
- Label the source as local Claude Desktop plan usage history, not as an official API.
- Do not infer a reset time. `expiresAt` is only a local freshness deadline and must not be shown as quota reset timing.
- Do not scrape the desktop UI.
- Do not import cookies, session tokens, or browser storage.
- Do not call hidden Claude endpoints.

(See [Privacy](privacy.md) for the project-wide data boundary.)

## Claude Code

Claude Code statusline input is an official structured source. Anthropic documents a `rate_limits` object with `five_hour` and `seven_day` windows. Each window includes a used percentage and reset timestamp.

Claude Code statusline and Claude Desktop plan usage history are both implemented and are treated as alternatives: AIQD's real-data readiness check for the `anthropic` provider passes when either source has a fresh, non-demo snapshot, so Claude Code CLI is not required if Claude Desktop is available.

Source: https://docs.anthropic.com/en/docs/claude-code/statusline

Parser:

```text
src/adapters/claude-code/parse-statusline.ts
```

Fixtures:

```text
src/adapters/claude-code/__fixtures__/statusline-rate-limits.json
src/adapters/claude-code/__fixtures__/statusline-without-rate-limits.json
```

Mapping:

- `rate_limits.five_hour` -> `session_5h`
- `rate_limits.seven_day` -> `weekly`
- `used_percentage` -> `usedPercent`
- `resets_at` -> `resetAt`
- `expiresAt` -> the earlier of `resets_at` and five hours after `observedAt`
- source -> `official_statusline`
- confidence -> `official`

Subscription tier:

- AIQD can read `claudeAiOauth.subscriptionType` from the local Claude `.credentials.json` file and expose only the normalized tier label, such as `Pro`, for either the Claude Code or Claude Desktop dashboard source.
- Access tokens, refresh tokens, account identifiers, and raw credential JSON are not stored, exported, or shown.

Setup helper:

```bash
node dist/index.js setup claude-statusline
node dist/index.js setup claude-statusline --write
```

The statusline sink stores sanitized records in:

```text
~/.ai-agent-quota-dashboard/claude-code/claude-code-statusline-latest.json
~/.ai-agent-quota-dashboard/claude-code/claude-code-statusline-history.jsonl
```

Only `rate_limits` fields are persisted. Session IDs, transcript paths, workspace paths, prompts, responses, and source code are not copied into these files.

The script that Claude Code calls (`claude-statusline.ps1` or `.sh`) stores absolute paths to the runtime and to AIQD. `src/setup/claude-statusline-shim.ts` builds and checks it. If either path no longer exists, or a script from an older installed version cannot run the packaged app as Node.js, AIQD reports that the connection needs repair. The user starts the repair from Settings; AIQD does not rewrite the script on its own.

The dashboard treats the latest statusline snapshot as fresh for real-time setup checks only when it was observed recently. Older snapshots are still useful diagnostics, but they are labeled as needing attention because the 5-hour Claude Code window may have moved on.

## Codex

OpenAI documents that remaining Codex limits can be checked during an active CLI session with `/status`, and that usage can be monitored through the dashboard/settings surfaces. Public docs do not define a stable machine-readable local schema for this dashboard yet.

Sources:

- https://developers.openai.com/codex/pricing
- https://help.openai.com/en/articles/20001106-codex-rate-card

Parser:

```text
src/adapters/codex/parse-quota-snapshot.ts
```

Fixtures:

```text
src/adapters/codex/__fixtures__/quota-snapshot.jsonl
src/adapters/codex/__fixtures__/session-rate-limits.jsonl
src/adapters/codex/__fixtures__/usage-limits-nested.json
```

Live read (development builds after v0.1.0):

- Each non-demo refresh starts the installed Codex CLI with `app-server --listen stdio://` and calls only `account/rateLimits/read` after initialization.
- Codex uses its existing sign-in and may contact OpenAI. AIQD starts no thread or inference.
- A successful live result replaces local snapshots for that refresh. On failure or after 10 seconds, AIQD uses local records.
- Implementation: `src/adapters/codex/live-usage.ts`

Current boundary:

- Parse explicit `quota_snapshot`, `quotaSnapshot`, `usage_limits`, local Codex CLI `rate_limits`, and Codex app-server `rateLimits` / `rateLimitsByLimitId` structured records.
- Map Codex app-server `primary.windowDurationMins = 300` to `session_5h` and `secondary.windowDurationMins = 10080` to `weekly`, matching the visible Codex Settings usage menu.
- Codex plans can expose different visible usage windows; AIQD displays only the supported windows actually present in local structured data and does not invent a missing 5-hour or weekly window.
- Parse Codex app-server `rateLimitResetCredits` / `rate_limit_reset_credits` structured records, including trusted `codex_app.get_usage_limits` MCP tool results from local Codex session logs, for read-only reset credit display. AIQD stores only currently available Codex reset credits with title, reset type, granted time, expiry time, observed time, source, and confidence; it does not store the raw credit id, account id, raw response, or description text.
- AIQD scans recent local Codex `rollout-*.jsonl` session logs by streaming only relevant structured JSON lines and extracting supported quota/reset-credit fields.
- The Codex adapter exposes only its supported visible windows, currently `session_5h` and `weekly`; unsupported monthly or billing-cycle buckets are hidden from agent summaries, exports, and reset timelines until a reliable user-visible Codex source confirms them.
- Users can write a structured manual fallback from a visible `/status` or Codex Settings > Usage value with `node dist/index.js codex snapshot --remaining-percent <0-100> --reset-at <iso-time>` or the Settings view form.
- The manual fallback snapshot is stored at `~/.ai-agent-quota-dashboard/codex/codex-quota-snapshot.json`.
- Manual fallback snapshots use source -> `manual`, confidence -> `unknown`, and expire at the reported reset time.
- The dashboard exposes fallback setup status at `GET /api/setup/codex-snapshot`.
- `POST /api/setup/codex-snapshot` accepts explicit visible quota fields and writes only this app-owned fallback path.
- Do not parse arbitrary Codex transcript text.
- Do not infer quota from prompts, responses, or unrelated session messages.
- Default source is `local_quota_snapshot` unless the record explicitly identifies a stronger source.

This keeps Codex support automatic where structured local data exists, and honest where it does not.

## Reset Event Detection

Reset events are created when a new `QuotaSnapshot` differs materially from the previous snapshot for the same provider, agent, and window.

Current rules:

- `reset_anchor_changed`: previous and new `resetAt` differ by more than five minutes.
- `quota_replenished`: remaining percentage jumps by at least 20 points and the new remaining percentage is at least 95%.
- `demo` and `unavailable` snapshots do not create reset events.

These events explain what changed. They are not predictions.

## Session Token Usage (Workloads)

Read only when the user opens the session list or measures selected sessions in Workloads.

| Tool | Files | Parser |
|---|---|---|
| Claude Code, including the Claude Desktop Code tab | `~/.claude/projects/*/<session>.jsonl` and `<session>/subagents/**/*.jsonl` (`CLAUDE_CONFIG_DIR` is respected) | `src/adapters/claude-code/session-usage.ts` |
| Codex | `~/.codex/sessions/**/*.jsonl`, `~/.codex/archived_sessions/**/*.jsonl`, and titles from `session_index.jsonl` (`CODEX_HOME` is respected) | `src/adapters/codex/session-usage.ts` |

Counting rules:

- Claude Code writes one response as several lines that repeat its usage. Each message ID counts once.
- A forked Claude Code session starts with copies of earlier messages. A message whose `requestSessionId` names another session is skipped. Older versions did not write this field, so an old forked session measured alone can include copied usage.
- Codex `token_usage_record` entries count once per response. Older logs have only running `token_count` totals, so AIQD adds up the increases and leaves out the total carried over from an earlier session.
- Codex includes cached tokens in its input count. AIQD separates them so both tools use the same breakdown.
- These log formats are not documented as stable. An unrecognized format produces no usage instead of an estimate.

Not covered: conversations on claude.ai or chatgpt.com, Claude Desktop chats outside the Code tab, extra scan paths added in AIQD, and requests a tool does not write to its session log.

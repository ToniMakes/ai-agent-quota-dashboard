# Architecture

Last updated: 2026-12-23

This document describes the current code. Rules marked **Target** are agreed but not implemented; see [TODO](../TODO.md). Product rules live in the [PRD](../PRD.md).

## Overview

```text
Local files / official local CLI
  -> adapters/   discover, read, normalize
  -> core/       refresh, status, freshness, events
  -> storage/    SQLite
  -> server/     loopback HTTP API and static files
  -> web/        dashboard, mini panel, widget

desktop/  starts the backend and owns windows, tray, notifications, and updates
cli/      exposes the same core through commands
```

The backend is TypeScript compiled to `dist/`. The frontend is plain JavaScript modules with no build step. Electron is the desktop shell.

## Directory responsibilities

| Path | Owns | Must not |
|---|---|---|
| `src/adapters/` | One provider per directory: discovery, parsing, normalization | Persist data or contain UI copy |
| `src/adapters/provider-manifest.ts` | The provider list used by the registry and configuration | - |
| `src/core/` | Shared types, refresh orchestration, status, freshness, reset events, export | Read provider files directly |
| `src/storage/` | SQLite schema, migrations, queries | Decide product status |
| `src/server/` | Loopback API, static files, security headers | Contain provider parsing |
| `src/setup/` | Source connection checks and user-started setup | Change external settings without a user action |
| `src/config/` | Paths, user configuration, shared policy | - |
| `src/cli/` | Command-line entry points | Duplicate core rules |
| `web/` | Rendering and interaction, using the API and desktop bridge | Read provider data directly |
| `desktop/` | Electron lifecycle, windows, tray, notifications, startup, updates | Parse provider data |

## Data flow

1. The backend refreshes at startup. After that, a refresh runs when the user, desktop shell, or first-data watcher requests one. Concurrent requests share one scan.
2. Each adapter returns normalized snapshots, reset credits, and source checks. One adapter failing does not stop the others.
3. Storage saves snapshots and records a reset event when a window changes materially.
4. The service exposes only windows listed in the adapter manifest.
5. The mini surfaces re-read stored API data every 15 seconds and the tray every 30 seconds. Re-reading is not the same as scanning sources.

### Codex live read

Development builds after v0.1.0 start the installed Codex CLI in app-server mode on each non-demo refresh and request `account/rateLimits/read`. It starts no thread or inference. The process is stopped after the response or after 10 seconds. Codex uses its own sign-in and may contact OpenAI. If the read fails, AIQD uses local records.

### Workloads

`src/adapters/*/session-usage.ts` lists local sessions and returns one usage record per model request. `src/core/workload.ts` removes duplicates, applies the time range, and calculates the estimate. `src/core/workload-service.ts` owns the run lifecycle: running, stopped, recorded. Session logs are read only when the user opens the session list or measures a selection, never during a refresh. Demo mode uses sample sessions and an in-memory database.

`/api/workloads` also checks the `Host` header, because session titles are more sensitive than quota readings. The page lives in `web/workloads.js` and `web/workloads.css`.

### Data source policy

Local-first is the default, not a hard constraint. New sources follow the order and disclosure rules in the [PRD](../PRD.md).

## Data model

| Table | Content | Lifecycle |
|---|---|---|
| `quota_snapshots` | Remaining or used values, window, reset, observation time, source | Appended; no retention limit |
| `reset_events` | Observed reset or replenishment changes | Appended; no retention limit |
| `refresh_runs` | Result and errors of each scan | Appended; no retention limit |
| `codex_reset_credits` | Currently available Codex reset credits | Replaced on refresh |
| `doctor_checks` | Latest source checks | Replaced on refresh |
| `usage_events` | Reserved; current adapters emit no records | Unused |
| `workloads`, `workload_runs` | Named recurring work, and the time range, session identifiers, token totals, and quota readings of each run | Kept until the user deletes them |
| `schema_migrations` | Applied schema versions | Appended |

Types are defined in `src/core/types.ts`. Adding a field requires checking the type, storage, export sanitization, and tests.

## Status and freshness

`src/core/quota-state.ts` resolves one snapshot in this order:

```text
no snapshot -> unknown
source stale / expired / too old -> stale
no percentage -> unknown
remaining <= 10% -> critical
remaining <= 20% -> warning
otherwise -> healthy
```

Current freshness limits:

| Source | Limit | Defined in |
|---|---|---|
| Codex 5-hour window | 15 minutes | `core/quota-state.ts` |
| Claude Desktop | 40 minutes | its parser |
| Claude Code | 5 hours or reported reset, whichever comes first | `config/policy.ts` |
| Codex weekly window | No general age limit | - |

**Target**

- All freshness limits live in `src/config/policy.ts`.

Each snapshot returned by the API carries its own `status`. The primary window is an exhausted 5-hour or weekly window (the later reset wins if both are exhausted), then 5-hour, then weekly, then the most constrained remaining window. The agent status, headline number, badge, and main meter all describe that window. Other windows in `warning` or `critical` are flagged separately.

`web/shared.js` repeats only this window selection, because the merged Claude card can combine windows from two agents. It also marks a reading stale if it expires after loading.

## Storage locations

| Data | Location |
|---|---|
| SQLite database | `~/.ai-agent-quota-dashboard/quota.db` |
| Scan paths | `~/.ai-agent-quota-dashboard/config.json` |
| Claude Code readings | `~/.ai-agent-quota-dashboard/claude-code/` |
| Codex manual fallback | `~/.ai-agent-quota-dashboard/codex/` |
| Onboarding, close behavior, reset reminders, widget position | `desktop-state.json` in Electron user data |
| Language and reset-credit reminder preferences | Browser `localStorage`; the renderer reports the language to Electron, which keeps a copy in `desktop-state.json` for the tray and native dialogs |
| Launch at sign-in | Windows current-user Run entry |

Onboarding also falls back to `localStorage` outside the desktop app.

**Target:** desktop preferences use `desktop-state.json` through the preload bridge. `localStorage` remains only the browser-mode fallback. Migration must preserve existing choices.

## API and security

- The service binds to `127.0.0.1` by default and uses relative `/api/` routes.
- Public responses omit account identifiers and raw source paths.
- The Content Security Policy blocks inline scripts and styles. Set dynamic styles through the DOM API; do not relax the policy.
- Escape dynamic text before using `innerHTML`.
- The renderer reaches Electron only through named methods in `desktop/preload.cjs`.
- Updates are checked automatically in installed builds, but download and installation require user actions.

## Adapter contract

- Never persist prompts, responses, source code, chat content, or credentials.
- Returning no snapshot is valid when no reliable value exists.
- Preserve the source and its observation time. Do not invent reset times.
- Parser changes require a sanitized fixture and a test.
- Claude Code and Claude Desktop are independent adapters but alternative sources for one Claude card.

## Frontend direction

`web/app.js` currently combines state, requests, rendering, setup, and settings. **Target** boundaries:

```text
web/app.js        startup and event wiring
web/api.js        requests
web/state.js      shared page state
web/i18n.js       English and Chinese strings
web/views/        dashboard, connections, settings, onboarding
web/components/   quota card, meter, badge, settings row
web/shared.js     rules shared by all surfaces
```

Extract one area at a time while working on it. Keep behavior unchanged during extraction, avoid adding a framework, and place new features outside `app.js`.

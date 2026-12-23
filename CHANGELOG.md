# Changelog

All notable changes to this project will be documented in this file.

This project follows semantic versioning loosely while it is pre-1.0: minor versions may still change internal APIs, but privacy and data-source boundaries should remain conservative.

## [Unreleased]

- Added Workloads, which estimates how many tokens a recurring piece of work usually takes. Start and finish a timed run, or select past Codex and Claude Code sessions. AIQD reads their token counts and shows the median and range across runs. It does not store session titles or conversation content.
- AIQD now detects when the Claude Code connection stopped working because AIQD or Node.js moved, and offers a Repair connection button in Settings. Previously it reported the connection as fine.
- Fixed the Claude Code connection in installed Windows builds, which could open AIQD instead of recording quota, and in user folders with non-English characters. If you connected Claude Code with 0.1.0, use Repair connection once.
- Selecting both Claude sources now uses the newer reading. Previously Claude Code was ignored whenever Claude Desktop was selected.
- When the 5-hour or weekly quota is used up, it now becomes the headline and is labeled Used up, instead of showing the other window as healthy.
- The tray menu, tray status, and close prompt now follow the language selected in AIQD, and the tray uses Connections instead of Diagnostics.
- Removed the startup switch from the dashboard header. Launch at startup stays in Settings.
- The mini panel and widget now mark demo data, show full 5-hour reset times in English, and use Chinese time units in Chinese.
- Fixed the last row on the Connections page being cut off and a visible seam in the page background on tall windows.
- Quota badges, headline numbers, and main bars now describe the same usage window. Another window at 20% or less is flagged separately, including in the tray summary.
- Out-of-date readings now say the current quota is unknown and when it was last observed, instead of claiming the quota has not run out.
- Healthy 5-hour quota bars are no longer amber. Amber now means 20% or less remaining, and red means 10% or less.
- Fixed quota bars always appearing full in the dashboard, mini panel, and widget. Their width now matches the displayed percentage.
- Added in-app updates for installed Windows builds. AIQD checks GitHub Releases automatically; downloading and installing require user action.
- Added current Codex limits and reset-credit counts through the installed Codex CLI, with local records as fallback.
- Upgrades now preserve the launch-at-sign-in preference.
- Fixed custom reset-credit reminder days and clarified when the available credit count is unknown.
- Added optional one-time desktop notifications for exhausted quota windows with a future, source-reported reset time. Reminders are saved in desktop state and delivered by the tray app when the reported time arrives.
- Fixed Claude Desktop quota snapshots incorrectly inventing 5-hour and weekly reset times from the observation timestamp. Claude Desktop now shows no reset time unless a supported source reports one.

## [0.1.0] - 2026-09-16

Unsigned Windows preview release containing the release-hardening, product-quality,
and release automation improvements documented below.

### Added

- Added inline subscription-tier metadata in the main agent card header when local data exposes a reliable tier, including Codex `planType` and Claude local credentials `subscriptionType`
- Added read-only Codex reset credit parsing, storage, dashboard details, mini-panel summary, and multi-select in-app expiry reminders
- Added a custom Codex reset-credit reminder interval from 1 to 30 days
- Added security headers for the local dashboard and API responses
- Added compatibility and data-quality notes for supported local provider sources
- Added pinned GitHub Actions, production dependency audit, and CycloneDX SBOM generation in CI
- Added tag-only Windows release automation with package-version validation and SHA256 asset generation
- Added repeatable `audit:production` and `sbom` npm scripts for local supply-chain checks
- Added a Windows-native notification bridge and a Settings action for previewing a realistic Codex reset-credit reminder

### Changed

- Renamed the Doctor tab to Diagnostics and rewrote its checklist and Settings setup copy for non-technical users
- Restructured Settings and Diagnostics: one status row per app (Codex/Claude) instead of several stacked panels repeating the same connection state, with a single collapsed "technical details" layer per app for raw per-source data
- Merged the separate Claude Code CLI and Claude Desktop panels into one Claude status row; deep-linking into a collapsed section now auto-expands it
- Removed the CLI commands and environment-variable reference from Advanced Settings > Local Data Paths/Desktop Shortcuts that a packaged desktop install has no way to run
- Replaced remaining internal jargon shown directly to users ("rate_limits", "statusline", "/status", generic "setup 1/2" labels) with plain language in the main window and the tray mini panel
- Reset history and recent-changes lists now show the unified "Claude" name instead of the raw "Claude Code" source label
- Reworked the Desktop Preferences panel: its two settings rows now sit inside a bordered group visually distinct from the section heading, and wide-window rows no longer stretch labels and controls far apart
- Increased the page's outer margin so content doesn't sit flush against the window edge on typical (non-maximized) window widths
- Replaced the standalone Feedback panel/button with a small footer contact line (hello@tonimakes.com) shown on every tab
- Fixed the packaged Windows exe's publisher metadata (Toni Liu -> ToniMakes), which electron-builder pulls from `package.json`'s `author` field
- Deduplicated onboarding-preference, quota-meter formatting, and Claude-source-selection logic between the main dashboard and the mini panel into `web/shared.js`, so both surfaces render from one implementation instead of two
- Extracted Claude CLI detection and install-command resolution out of the statusline setup-status module into `src/setup/claude-cli-environment.ts`, replacing a string-matched winget detection with an explicit install-method field
- Consolidated the Codex/Claude Code/Claude Desktop adapter list into a single provider manifest shared by adapter registration and the local-paths Settings view
- Trimmed the README's Status section from a long feature-bullet list to a short summary linking to `docs/status.md`, and removed repeated privacy/setup caveats from the README and Claude Desktop docs section
- Reorganized the dashboard refresh controls so the primary actions remain grouped while refresh timing information stays separate on narrow windows
- Coalesced concurrent refresh requests so repeated local refresh triggers share one backend scan
- Hardened bounded local-file discovery against provider logs that grow during a scan and global regular-expression patterns
- Windows packaging now derives the installer path from `package.json` instead of hard-coding the version in the workflow
- Updated dashboard and mini quota surfaces to keep 5-hour windows above weekly windows and align equivalent rows across Codex and Claude
- Removed the Codex manual-entry form from packaged Settings; automatic detection now explains that Codex must be used once before refreshing
- Made the startup control match the measured EN + Refresh button-row width and keep the action rows aligned on narrow windows

### Fixed

- Mini panel now shows the Codex 5-hour reset as the reported local clock time instead of a rounded relative distance
- Codex 5-hour quota snapshots older than 15 minutes are now marked as needing refresh, so stale near-empty readings no longer look like current quota
- Claude Desktop quota snapshots now infer reset timing from the local sample time and quota-window length instead of leaving reset time blank
- Mini panel reset-credit summaries now split the count and nearest expiry onto separate lines so narrow cards do not truncate the important text
- Codex reset credits are now discovered from trusted local `codex_app.get_usage_limits` tool results in recent session logs, and the empty state now says when no local reset-credit source was found instead of implying the account has no credits
- Tray context menu said "Open Doctor" after the tab was renamed to Diagnostics; it now says "Open Diagnostics"
- Mini panel now honors the user's selected Claude source (CLI vs Desktop) when picking which quota card to show, matching the main dashboard instead of always picking by recency
- Fixed a duplicated "window" word in the 5-hour quota window tooltip
- Fixed several Chinese translations that had drifted out of sync between the main dashboard and mini panel for the same English source string (stale-data wording, quota-source terminology, Claude Code labels)
- Fixed a handful of untranslated hardcoded English strings in the Settings view
- Fixed dashboard and mini-panel primary quota selection to prefer the supported 5-hour window, then weekly quota, instead of relying on adapter ordering
- Added Codex-specific guidance when the latest local CLI quota observation is stale
- Prevented unexpected HTTP errors from exposing raw internal exception details to local API clients

## Earlier development notes (2026-08-25)

First installer-first desktop preview. This release is published with an unsigned Windows x64 NSIS installer while SignPath Foundation open-source signing review is pending. The GitHub Release notes must label the artifact as unsigned and include the final SHA256.

### Added

- SignPath Foundation code signing policy and a manual Windows package workflow that can upload unsigned RC artifacts or submit approved release artifacts for signing
- Claude Desktop local `plan-usage-history.json` adapter, an alternative Claude quota source that needs no CLI install
- Claude readiness now passes from either Claude Code statusline or Claude Desktop; the Claude Code CLI is no longer required
- Settings, Doctor, and the first-run setup wizard show Claude Desktop status alongside Claude Code CLI as alternative sources
- Installer-first v0.1.0 desktop-preview distribution target and release notes draft
- Windows NSIS installer build through `electron-builder`
- Packaged desktop runtime starts the local backend through Electron's bundled Node runtime, so users do not need Node.js
- Opt-in launch-at-login for packaged desktop builds, with a default-off installer checkbox, Settings toggle, background tray startup, and uninstall cleanup
- Prominent dashboard startup toggle for launch-at-login setup
- Main-window close confirmation that can remember whether X keeps AIQD in the tray or exits, with Settings controls to restore the prompt
- First-launch onboarding modal for selecting Codex and/or Claude, plus Claude Desktop vs Claude Code CLI source preference
- Agent display and Claude source preferences now hide unselected sources across Dashboard, Settings, Doctor, and the mini panel; Claude Desktop takes priority when selected with Claude Code CLI
- Collapsible first-run setup details controlled by the Codex and Claude setup buttons
- Mini panel now hides duplicate primary quota rows and uses compact secondary-window bars, with Claude Code's 5-hour quota highlighted in yellow
- Main dashboard quota windows were decluttered by moving primary-window used/reset details below the main meter and keeping extra windows, such as Claude Code's 5-hour quota, as separate progress rows
- Beginner Claude setup flow with separate `Install Claude Code CLI` and `Connect Claude data` actions
- Claude setup result copy that distinguishes complete setup from action-needed states
- Collapsed technical details for internal Claude statusline commands and paths during normal setup
- Shared app icon assets for the desktop tray, main window, and Windows shortcut
- Desktop-entry launch mode that opens the main dashboard window instead of only the tray mini panel
- Distribution and startup plan documenting v0.2 opt-in launch-at-login behavior for installer and Settings
- v0.2 roadmap note for Settings-controlled refresh interval presets, distinct from provider-produced observation timestamps
- v0.2 roadmap note for safe Settings reset controls that restore AIQD-owned defaults without deleting quota history or changing external agent configuration
- P0 release-gate documentation for a Claude Desktop local plan usage history adapter, so desktop-only Claude users are covered before broad public release
- English default language for first-run dashboard and mini surfaces, while preserving saved user language choices
- Demo release screenshots for the dashboard, Doctor, Settings setup flow, mini panel, and widget surfaces
- Beginner onboarding copy for real-data trials now includes expected outcomes, PowerShell fallback commands, and Claude Code refresh troubleshooting
- v0.2 roadmap note for Reset Rhythm statistics based on observed reset events
- First public developer-preview work plan in the release documentation
- Project status document summarizing current v0.1 developer-preview progress and next release focus
- Mini dashboard language toggle shared with the main dashboard language preference
- Chinese/English language switching for tray mini panel and always-on-top widget surfaces
- Normalized JSON and CSV export endpoints for dashboard quota data
- Settings view export buttons for local JSON/CSV downloads
- Manual Codex snapshot CLI for visible `/status` or Usage values
- Settings view form to save visible Codex manual snapshots and refresh dashboard data
- Settings view status and copyable commands for Codex manual snapshots
- Settings real-data overview for first-run Codex and Claude Code setup
- Real-data desktop trial guide for Codex and Claude Code setup
- Doctor first-run checklist for real-data readiness
- Setup refresh feedback for Codex saves, Claude Code waiting state, and manual refreshes
- Settings view strict real-data trial readiness from the same checks as `trial:ready`
- Environment overrides for Claude Code setup paths
- Development desktop shell with a tray mini panel and optional always-on-top widget
- One-time desktop first-run guide that uses strict trial readiness to open the exact setup or Doctor section
- Desktop smoke coverage for the first-run guide deep-link and local state write
- Desktop startup diagnostics with recovery guidance for backend failures
- Desktop global shortcuts for AIQD mini panel, refresh, and widget actions
- Local trial scripts for desktop launch, Doctor, and Claude statusline self-test
- Real-data trial preflight command with source-specific next actions
- Strict real-data readiness check before desktop trials
- Settings view status for desktop shortcut bindings and overrides
- Tray tooltip/menu quota summaries for the desktop shell
- Tray tooltip/menu strict readiness status before daily quota summaries
- Tray menu actions for manual refresh, Doctor, Settings, and Dashboard
- Mini footer summary for the latest refresh result and warnings
- Mini strict readiness progress text for first-run Codex and Claude Code onboarding
- Clickable mini footer actions for refresh warnings and setup guidance
- Mini and tray first-run actions that open Settings or Doctor directly
- Mini first-run actions deep-link to the exact Settings or Doctor section
- Compact mini-surface quota rows with manual refresh and reset/observed summaries
- Single-instance desktop shell behavior that focuses the existing mini panel on repeat launch
- Tray status refreshes when the first Claude Code statusline snapshot arrives
- Remembered desktop widget position and `Esc` hiding for mini surfaces
- Desktop smoke command for backend startup checks
- Desktop helper tests for tray summaries and widget bounds
- Mini quota panel page for compact daily use
- Local `config.json` support for user-configured agent data paths
- CLI commands to list, add, and remove local agent data paths
- Settings view status for configured local data paths
- Doctor view grouping by agent
- CLI `doctor` command for one-shot local diagnostics
- Machine-readable `doctor --json` output with private fields excluded or redacted
- CLI export command for normalized JSON/CSV quota data
- Refresh run history API and Doctor view panel
- Claude Code statusline readiness checks for real-data onboarding
- Claude Code real-data setup flow with a local statusline sink self-test
- Dashboard empty-state guidance when an agent has no quota snapshots
- Dashboard reset display with relative and absolute reported reset times
- Dashboard data freshness display with observed timestamps per agent
- Shared freshness reasons for agent API snapshots and `doctor --json`
- Claude Code empty-state guidance for installed statusline setups waiting for first real data
- Clearer Claude Code setup next actions after statusline installation
- Dashboard watches for the first Claude Code statusline snapshot while waiting for real data
- Copy buttons for setup commands, local path commands, and command-backed empty states, with selection fallback when clipboard access is unavailable
- Diagnostics guide and issue template prompts for privacy-safe bug reports

### Changed

- Settings now moves completed first-time setup and connection-status panels to the bottom so persistent desktop preferences stay first
- Desktop startup and close-confirmation settings now render as compact preference rows instead of explanatory status blocks
- First-run guidance now opens the dashboard and lets the modal handle setup choices instead of deep-linking into Settings
- Claude stale-data recovery copy now points desktop users to Claude Desktop local usage history first, with Claude Code CLI kept optional
- Mini panel quota cards now replace visible source labels with reported reset timing when available; local freshness deadlines stay out of visible quota timing

### Fixed

- Claude Desktop freshness deadlines no longer appear as visible quota reset or refresh timing in the mini panel; the merged Claude card only borrows future `resetAt` values from sources that actually report them
- Codex monthly windows are hidden from dashboard, mini panel, exports, and reset timelines unless the Codex adapter explicitly supports them, matching the current official visible usage surfaces
- Packaged desktop launches now tolerate disconnected stdout/stderr pipes, avoiding `EPIPE: broken pipe` main-process crashes when opened from Windows desktop or Start menu entries
- Windows startup toggle now reads and writes AIQD's current-user Run entry directly, avoiding a saved startup entry being shown as off
- Windows uninstall now removes Electron app data left under `%APPDATA%\AI Agent Quota` by earlier RC builds
- Claude Code statusline reset times now also expire quota snapshots, so old 5-hour windows stop looking fresh after their reported reset
- Claude Code statusline labels are clearer in dashboard and mini surfaces to avoid implying Claude desktop app usage-limit support
- Dashboard and mini surfaces no longer show stale primary quota percentages as current remaining quota
- Expired quota cards now explain that AIQD needs a fresh local snapshot instead of implying the quota is used up
- Desktop shortcut launches now open the main dashboard even when AIQD is already running in the tray
- Background startup launches no longer open the mini panel when no setup or recovery guidance is needed
- SQLite refreshes now wait briefly for an existing writer instead of failing immediately on a short-lived database lock
- Desktop first-run smoke now isolates provider data paths and exits non-zero when its deep-link assertion fails
- Dashboard quota cards now clarify remaining quota versus official pages that display used quota
- Codex manual snapshot files saved by the Settings form now refresh into the Dashboard
- Claude Code setup status tolerates UTF-8 BOM in settings and latest snapshot JSON

### Privacy

- Exports exclude account identifiers and raw local source references
- Dashboard quota APIs exclude account identifiers and raw local source references
- Desktop mini surfaces reuse the same local-only sanitized dashboard APIs
- Local real-data mode hides persisted demo snapshots unless demo mode is explicitly enabled
- Local path configuration stores only user-provided scan roots
- Refresh history stores aggregate counts, timestamps, and adapter error summaries
- Public bug-report guidance prefers reviewed `doctor --json` output over local-path-bearing text logs
- CLI exports reuse the same account/source-reference exclusions as dashboard exports

## Pre-release Scaffold - 2026-08-09

Initial public scaffold.

### Added

- Local Node.js dashboard bound to `127.0.0.1`
- SQLite storage using Node's built-in `node:sqlite`
- Dashboard, Doctor, Settings, reported reset, and recent changes views
- Core `QuotaSnapshot`, `UsageEvent`, and `ResetEvent` models
- Claude Code statusline parser for official `rate_limits`
- Claude Code statusline sink and opt-in setup helper
- Conservative Codex parser for explicit structured quota snapshots
- Reset event detection for changed reset anchors and sharp replenishment
- Source confidence labels and stale/low quota state logic
- Sanitized parser fixtures and node:test coverage
- GitHub CI for Windows and Ubuntu on Node 24
- Privacy, data-source, security, contribution, and roadmap documentation

### Privacy

- Does not read browser cookies
- Does not collect passwords
- Does not simulate login
- Does not call hidden/private APIs
- Does not upload prompts, responses, source code, or chat content

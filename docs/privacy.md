# Privacy

AIQD is local-first: it prefers supported quota-related data already on your device and stores its readings there. Some features use the network or an official tool installed on your device; those cases are listed below.

## What AIQD reads

AIQD scans supported local app or CLI data sources for quota percentages, usage windows, reported reset times, and observation times. It does not read browser cookies. It opens conversation logs only for the Workloads feature described below. The app does not ask for provider passwords or simulate a login.

In development builds after v0.1.0, opening the session list in Workloads, or measuring sessions you select, reads the local Codex and Claude Code session logs. Those files also contain conversations. AIQD uses only token counts, request and session identifiers, timestamps, session titles, and the project folder name. Titles and folder names are shown on screen and are not stored.

To show a Claude subscription label such as `Pro`, AIQD opens the local Claude `.credentials.json` file and uses only its subscription type. It does not store, display, export, or send the access tokens in that file.

## What AIQD stores

The desktop app may save the following in its local database or configuration:

- Normalized quota readings, usage events, and reset timestamps
- Source and freshness labels, connection checks, and refresh history
- Workload names you enter, run times, token totals, session identifiers, and the remaining quota at the start and end of a run
- Local paths the user adds for source discovery
- Codex CLI rate-limit fields present in supported local structured events
- Sanitized Claude Code statusline quota fields after the user connects that source
- Claude Desktop usage percentages and observation times from its supported local usage-history file
- A manual Codex fallback value only when a developer explicitly records one

The app does not store raw prompts, responses, source code, browser cookies, passwords, private API responses, Claude Code transcript paths, Claude Code workspace paths, or Claude Desktop conversation content.

## Where data goes

- Development builds after v0.1.0 start your installed Codex CLI when AIQD refreshes and ask it for current account limits and reset credits. Codex uses its existing sign-in and may contact OpenAI. AIQD does not start a conversation or send prompts, files, or its stored readings. If this read fails, AIQD uses local records.
- Installed Windows builds after v0.1.0 check the public GitHub Releases update feed on startup and every six hours. GitHub and its download CDN receive normal network request information such as your IP address; no quota readings or local source data are included. Installers download only after you select Download update, and install only after you select Restart and install.
- The local dashboard service binds to loopback, normally `127.0.0.1`.
- The desktop app stores quota readings and refresh history locally; it does not sync them to an AIQD cloud service.
- User-started Claude Code setup writes the local setting needed to enable the statusline data source. The setup action is shown in AIQD.
- The desktop app's feedback link opens an email draft; nothing is sent until the user chooses to send it.
- The public website is separate from the desktop app. If a visitor submits its feedback form, the feedback and email address they entered are sent to the feedback service. The website does not receive quota data from the desktop app.

## Reliability

Provider apps and CLIs control when local usage data is written. A new AIQD check may find the same reading as before. AIQD labels demo, manual, stale, and unavailable data so they are not mistaken for current provider readings.

For setup, signing, and vulnerability-reporting details, see [Distribution](distribution.md), [Code signing](code-signing.md), and [Security](../SECURITY.md).

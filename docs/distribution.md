# Distribution and Startup

Last updated: 2026-12-23

## Current Release Shape

The v0.1.0 preview target is installer-first. Normal users should download a packaged desktop installer, run it, and open AIQD from the desktop or Start menu entry. Source mode remains a developer fallback, not the primary public path.

## Release automation

### In-app updates

Windows NSIS builds include `electron-updater`, using the public
`ToniMakes/ai-agent-quota-dashboard` GitHub Releases feed. Installed builds check
15 seconds after startup and every six hours. A system notification opens
Settings; the Software updates section also offers manual checks, download
progress, retry, and Restart and install. Downloads and restarts require user
actions. Source mode and smoke tests do not contact the update feed.

Every update release must publish the installer, its `.blockmap`, and `latest.yml`
from the same build. The tag release workflow uploads these together with the
SHA256 sidecar. Never replace the installer after generating `latest.yml`:
signing changes its bytes, so signed releases must regenerate update metadata
from the signed artifact before publishing. No client GitHub token is needed.

Existing v0.1.0 installations do not contain an updater. Users must manually
install the first release containing this feature once. Subsequent versions can
update in-app. Keep the existing app ID and installation identity so preferences
and local data survive upgrades. Validate a real installed older-to-newer build
upgrade before announcing automatic updates; unpacked smoke tests cannot verify
NSIS replacement and relaunch.

Windows releases run only when a maintainer pushes a version tag such as
`v0.1.0`. The workflow checks that the tag matches `package.json`, runs the
release test and desktop smoke gates, builds the x64 NSIS installer, creates a
SHA256 sidecar file, verifies the artifact, and publishes both files to the
GitHub Release. The preview path accepts an unsigned installer; signing remains
the separate SignPath workflow.

The Windows x64 installer artifact is:

```text
release/AI Agent Quota Dashboard-0.1.0-win-x64.exe
```

The v0.1.0 desktop preview artifact is published unsigned while SignPath Foundation approval is pending; see [Code Signing Policy](code-signing.md) for the signing rationale and process.

Build commands:

```bash
npm run package:win:dir
npm run package:win
```

Packaged smoke commands:

```powershell
& ".\release\win-unpacked\AI Agent Quota Dashboard.exe" --disable-gpu --disable-gpu-compositing --disable-gpu-sandbox --single-process --smoke
& ".\release\win-unpacked\AI Agent Quota Dashboard.exe" --disable-gpu --disable-gpu-compositing --disable-gpu-sandbox --single-process --smoke-first-run-guide
```

The packaged app uses Electron's bundled Node runtime for the local backend. Normal users should not need a separate Node.js or npm install.

## Code Signing

AIQD's preferred no-cost signing path is SignPath Foundation open-source signing. See [Code Signing Policy](code-signing.md) for the public policy and verification steps. The first preview is explicitly labeled unsigned while signing approval is pending.

Required GitHub configuration once SignPath approves the project:

- repository secret: `SIGNPATH_API_TOKEN`
- repository variables: `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`

Once approved: configure the secret/variables above, run the `Package Windows` GitHub Actions workflow with `sign_with_signpath` set to `true` from the intended release commit or tag, verify the signed installer's Authenticode signature, and upload only that artifact to a new signed follow-up release. Do not silently replace the unsigned `v0.1.0` asset.

## Startup Decision

Launch at login is part of the packaged desktop story, not a hidden side effect of source mode.

For packaged releases, startup control is provided in two places:

- Installer option: `Start AIQD when I sign in (tray only)`
- App Settings toggle: `Launch at startup` in Desktop Preferences
- Dashboard topbar toggle: `Startup`

The first packaged release defaults startup to off. Startup behavior is explicit and reversible: it only ever starts AIQD's own local backend and tray shell, never a full dashboard window, unless setup or recovery needs attention.

Implementation notes:

- The Windows Settings and topbar toggles read and write AIQD's current-user Run entry directly.
- macOS can use Electron's packaged-app login item APIs: `app.setLoginItemSettings()` and `app.getLoginItemSettings()`.
- Windows startup entries use the packaged executable with `--background`, so sign-in starts only the tray shell and local backend unless setup or recovery guidance needs attention.
- Source mode does not create an official startup entry.
- The NSIS installer checkbox calls the packaged app's short `--set-launch-at-login=1` mode, so AIQD owns the login-item write.
- The uninstaller removes AIQD-owned Windows Run and StartupApproved entries to avoid orphaned startup entries.

The installed desktop shortcut opens the main dashboard window; double-clicking the app entry is not how users reach the tray mini panel, which stays a quick-access surface from the system tray only.

## Main Window Close Behavior

The main dashboard window's close button is explicit for first-time users:

- Default behavior: ask whether to quit AIQD or keep the tray shell and local backend running.
- The dialog can remember either choice and stop asking.
- Settings can restore the prompt or set the default close action to tray or quit.
- Tray Quit remains the direct way to fully exit AIQD.

## Expected Behavior

- User-launched desktop entries open the main dashboard window.
- Startup launches the desktop tray shell and local backend.
- Startup should not open the full dashboard unless first-run setup or recovery guidance needs user attention.
- The Settings toggle should reflect the actual OS startup state when the platform exposes it.
- Disabling the toggle should remove the OS startup entry created by AIQD.
- Startup must not approve global shortcuts, automate other apps, change provider settings, or add extra data sources.
- Backend startup failures should use the same recovery guidance as manual desktop launch.
- Packaged GUI launches should tolerate disconnected stdout/stderr pipes so a desktop or Start menu launch never shows a JavaScript `EPIPE` crash while forwarding backend logs.

## Platform Notes

- Windows and macOS: prefer Electron's packaged-app login item APIs, such as `app.setLoginItemSettings()` and `app.getLoginItemSettings()`.
- Linux: use XDG autostart `.desktop` integration or installer-managed startup support, and document the supported desktop environments.
- Source mode: do not treat a manual Windows Startup folder shortcut or Task Scheduler entry for `npm run desktop:local` as the official product path.
- Source mode: keep `npm` and `node` commands in developer documentation only; normal-user docs should start from the installer and desktop shortcut.

## Acceptance Checks

- Fresh install with the installer option off does not create a startup entry.
- Fresh install with the installer option on starts AIQD after sign-in and shows only the desktop shell/tray behavior.
- Settings can enable and disable startup after installation.
- First main-window close asks whether to quit or keep AIQD in the tray.
- Settings can restore the close prompt or choose tray/quit as the default close action.
- Opening the packaged app from the desktop or Start menu does not crash if no console is attached or the inherited log pipe closes.
- Uninstall or app removal does not leave an orphaned startup entry.
- Startup launch preserves the same [privacy boundary](privacy.md) as manual launch.

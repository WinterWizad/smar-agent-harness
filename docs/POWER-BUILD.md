# Power Build

SMAR ships one codebase as two products:

| | Normal build | Power build |
|---|---|---|
| Where | Expo Go, Play, GitHub release | GitHub release (sideload) |
| Computer / Browser UI | no | yes (under Settings → Advanced) |
| Engine client / browser automation UI | no | yes |
| Power-only native modules | not bundled | bundled in the Power build |
| Application id | `com.smar.harness` | `com.smar.harness` |

The Power build replaces a GitHub-signed SMAR sideload and keeps its data. A
Play-signed install cannot be replaced by it: back up and uninstall first.

## The flag

`EXPO_PUBLIC_SMAR_POWER=1` (also accepts `true`). It is read at build time by:

- `mobile/src/lib/buildFlavor.ts` — `POWER_BUILD`, which gates the Computer
  (`Terminal` stack route under `Settings → Advanced`) and every terminal/browser UI path;
- `mobile/app.config.ts` — adds `REQUEST_INSTALL_PACKAGES` (needed to install the
  Linux engine APK) and `extra.powerBuild` to the Power config only.

Unset or `0` means the normal build, byte-for-byte the old behaviour.

Set it in `.env.local` (gitignored), the shell, an EAS profile, or the CI input:

```bash
EXPO_PUBLIC_SMAR_POWER=1 npx expo start --dev-client
```

## Building

- **CI**: `android-apk` workflow, manual run with `power: true`. The artifact is
  named `smar-power-apk`; without it, `smar-release-apk`.
- **EAS**: `eas build --profile power --platform android`.
- **Local**: set the flag, `npx expo prebuild --platform android`, then Gradle as
  usual.

Verify the config without building:

```bash
npx expo config --type public            # normal: no install permission
EXPO_PUBLIC_SMAR_POWER=1 npx expo config --type public   # Power: permission + extra.powerBuild
```

## Rules

- The normal build must stay unchanged: no Computer/Terminal UI, no engine code, no
  Power-only imports at module scope. `POWER_BUILD` is the only switch.
- Never put provider keys, MCP tokens or the engine signing material in the
  Power config or JS bundle.
- The engine is a separate Android app with its own UID. Power talks to it only
  through the signature-protected AIDL service (see `docs/TERMINAL-PROTOCOL.md`).

## Remaining native isolation work

The JS flavor is in place. Actual dependency isolation still needs Gradle
product flavors (or equivalent) so `react-native-webview` and the engine AIDL
module exist only in the Power variant, plus a device build to verify it. Until
that exists, do not import those packages from code that the normal build
bundles.

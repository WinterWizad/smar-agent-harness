# Rootfs provisioning and bundled PRoot runtime

Status: implemented and built, device verification pending.
Date: 2026-12-21
Related: ADR-0002, `docs/ENGINE-DESIGN.md`, `docs/TERMINAL-PROTOCOL.md`,
`docs/POWER-BUILD.md`, `docs/DEVICE-QA.md` row 53.

## Problem

On the phone, the Linux engine app (`com.smar.harness.linux`) was installed and
its service ran, but the Terminal could not start a shell and the packs list
was empty:

- "Start a shell" -> `No active rootfs. Finish provisioning first. (FAILED)`.
- Packs -> "Signed catalog not installed / No packs are available yet".

Power marked the engine `ready` because `hello` + `session.list` answered. It
never asked whether a root filesystem existed.

## Root cause

Four gaps together:

1. **No rootfs was ever provisioned.** `RootfsProvisioner`, `ProvisioningJournal`
   and `StartupRecovery` existed in the engine, but nothing called `provision()`.
   The app had no button, no download source and no provisioning command.
2. **No PRoot binary shipped.** `ProotPtySpawner` executed
   `filesDir/proot`, a file nothing created.
3. **App-private executables are not runnable.** With `targetSdk >= 29`, SELinux
   blocks exec of files in the app's private data directory. Executables must
   live in the APK native library directory (`lib/<abi>/`, `apk_data_file`), as
   the parity plan already notes.
4. **The archive extractor rejected absolute symlinks.** Debian rootfs archives
   contain links like `/etc/alternatives/awk -> /usr/bin/mawk`. The extractor
   treated every absolute target as an escape and stopped.

The in-app browser is a separate gap: its WebView automation runtime
(`BrowserRuntime` in Power) was never implemented, so the browser tab reports
"Browser runtime not connected". This change does not fix the browser.

## Decision

Bundle a small, pinned runtime inside the engine APK and provision it once:

- **PRoot** (`proot` 5.1.107.105 aarch64 from the Termux package, plus its
  loader, `libtalloc` 2.6.0 and `libandroid-shmem` 0.7).
- **Debian bookworm-slim arm64 rootfs** (the official Docker image layer as a
  gzip tar, ~27 MB compressed).

The build fetches and verifies these inputs; the built APK needs no network.
Rootfs setup goes through the existing provisioning journal and provisioner, so
the previous rootfs (if any) stays intact on failure.

## What changed

### Engine (`engine/`)

- `scripts/fetch-runtime.mjs` (new): downloads the pinned inputs by SHA-256 and
  stages them as build inputs:
  - `app/src/main/jniLibs/arm64-v8a/libproot.so`
  - `app/src/main/jniLibs/arm64-v8a/libproot-loader.so`
  - `app/src/main/jniLibs/arm64-v8a/libtalloc.so`
  - `app/src/main/jniLibs/arm64-v8a/libandroid-shmem.so`
  - `app/src/main/assets/rootfs/rootfs-1.0.bin`

  Staged files are gitignored (`engine/build/runtime-fetch/` holds only the
  cache used while staging). The rootfs asset keeps a `.bin` suffix on purpose:
  aapt2 strips a `.gz` suffix and re-packs the tar, which changes both the
  asset name and the bytes the engine expects.
- PRoot patch: the upstream Termux binary is linked with `RUNPATH`
  `/data/data/com.termux/files/usr/lib` and `NEEDED libtalloc.so.2`. The script
  patches the two strings in place to `$ORIGIN` and `libtalloc.so`, so the
  loader finds the libraries next to `libproot.so` in the APK native library
  directory. The patched binary was checked with `llvm-readelf -d`.
- `rootfs/ArchiveExtractor.kt`: absolute symlink targets are now accepted as
  guest-root paths and must resolve inside the rootfs (relative targets already
  did). `RootfsProvisioningTest` gains coverage for both.
- `rootfs/RootfsWorker.kt` (new): runs the one-time setup on its own worker
  thread. It copies the bundled asset to `data/downloads/`, then calls
  `RootfsProvisioner.provision()` with the pinned SHA-256 and a 512 MB
  extraction limit. Status is read from the journal plus a volatile failure
  message.
- `contract/ProvisioningJournal.kt`: public methods are `@Synchronized`; the
  worker and Binder threads now touch the journal from different threads.
- `rootfs/ProotSupervisor.kt`: `ProotConfig.extraEnv` lets the service pass
  `PROOT_LOADER`, `PROOT_TMP_DIR` and `PROOT_L2S_DIR`.
- `ipc/EngineSupervisor.kt` + AIDL `ISmarEngine.aidl`: two new commands:
  - `rootfs.status` -> `{ state, busy, activeVersion?, activeSchema?, error?, jobId? }`
  - `rootfs.provision` -> starts the worker, returns status (typed `BUSY` if a
    setup is already running or complete).
- `EngineService.kt`: builds the worker and `ProotConfig` with paths from
  `applicationInfo.nativeLibraryDir`; rootfs constants (version 1.0, schema 1,
  layer SHA-256) mirror the fetch script.
- `AndroidManifest.xml`: `android:extractNativeLibs="true"` so the native
  libraries exist as real files (required to execute PRoot).
- `app/build.gradle`: `fetchRuntime` task runs the script; `preBuild` and the
  merge tasks depend on it.

### Power (`mobile/`)

- `services/terminal/rootfs.ts` (new): `RootfsStatus` type, wire validation and
  `hasActiveRootfs()`.
- `rpc.ts`: `rootfs.status` (no params) and `rootfs.provision` added.
- `client.ts`, `nativeClient.ts`, `loopback.ts`: new client methods; the
  loopback engine answers with a ready status so contract tests stay honest.
- Native bridge: `SmarEngineModule.kt` routes the two methods; the plugin's
  AIDL copy is updated with the engine's.
- `runtime.ts` / `engineSetup.ts` / `releaseStatus.ts`: new engine state
  `not-provisioned` with a setup card ("Linux environment not set up" ->
  "Set up Linux environment").
- `terminalBoot.ts`: after the handshake it reads `rootfs.status`. No active
  rootfs -> `not-provisioned` (or `failed` / `provisioning` from the journal)
  instead of `ready`. An engine without the command keeps the old behaviour.
- `screens/TerminalScreen.tsx`: handles the `provision` action, polls
  `rootfs.status` every 1.5 s (up to 6 minutes), moves the engine state to
  `ready` when active, and retries setup from the failed card.
- `scripts/smoke.ts`: checks the new card, RPC methods and no-param rule.

## Supply chain and size

Every downloaded input is pinned by SHA-256 in `engine/scripts/fetch-runtime.mjs`
and re-verified on download. The rootfs layer digest is immutable in the Docker
registry; the script fails if the `bookworm-slim` arm64 manifest no longer
contains that layer.

Cost on device: about 27 MB download-free APK growth, about 75 MB extracted.

## Verification

Done off-device:

- `npm run typecheck`, `npm run smoke`, `npm run terminal:check` pass.
- `fetch-runtime.mjs` staged all files; SHA-256 checked; patched PRoot shows
  `RUNPATH [$ORIGIN]`, `NEEDED [libtalloc.so]`.
- Rootfs archive inspected: only regular files, directories, symlinks and hard
  links.

Not done (phone removed):

- Engine unit tests and both APK builds run on GitHub Actions
  (`android-apk.yml`, `power=true`, `signing=debug`).
- Device run: install the new Power + Engine APKs, open Terminal -> "Set up
  Linux environment", then start a shell, run `cat /etc/os-release` and
  `id`. This is the M0 PRoot gate from `ENGINE-DESIGN.md` §11 and is still
  unproven on Android 14 with targetSdk 36.

## Risks and open items

- **PRoot on modern Android is a stop gate.** If `libproot.so` cannot exec or
  ptrace is blocked, the feature stops as ADR-0002 says; no workaround should
  weaken the boundary.
- **16 KB page devices:** the Termux binaries target 4 KB pages; not an issue on
  the Android 14 test phone, but check before supporting newer devices.
- **PRoot diagnostics need device logs.** `PROOT_LOADER` and `PROOT_TMP_DIR`
  are set; if the loader path is wrong, the shell fails with PRoot's own
  message and we will need one device pass to adjust.
- **Uninstall/reinstall:** the installed apps were signed with the debug key;
  CI must keep using `signing=debug` so updates install in place.
- **Browser** is still not implemented (separate feature, ADR-0003).
- **Packs** still need the signed catalog pushed to the engine state directory;
  provisioning does not create it.

# Terminal device acceptance runbook

The on-device session for the SMAR Terminal / Linux Engine Power feature. It is
the M0 gate and the acceptance pass from the build plan (§14–§15): everything
here needs the physical Android 14 ARM64 phone. Off-device gates
(`npm run typecheck`, `smoke`, `terminal:check`, `compaction:test`, engine
`:app:testDebugUnitTest`) are already green and are not repeated here.

Keep the session short by checking each step's expected evidence before moving
on. If a step fails, stop and record it (see "Recording results") instead of
continuing on a broken foundation.

## Prerequisites

- Physical Android 14 phone, `arm64-v8a`, USB debugging (or wireless adb) on.
- Signed **Power** APK (`com.smar.harness`) and **Engine** APK
  (`com.smar.harness.linux`) from the same GitHub release (same release key).
- Optional for pack steps: the signed `pack-catalog.json` and its pinned
  `pack-catalog.sha256`, pushed to the engine's private state directory.
- A host with `adb` and the repo. The product never uses root, ADB or Shizuku
  inside the Linux environment; adb is only for installing and observing.

Builds, if needed:

```bash
# Engine (Power build not needed for the engine APK)
cd engine && ./gradlew :app:assembleDebug        # Windows: .\gradlew.bat

# Power
EXPO_PUBLIC_SMAR_POWER=1 eas build --profile power --platform android
# or locally: EXPO_PUBLIC_SMAR_POWER=1 npx expo prebuild --platform android
```

## Pre-flight

```bash
adb devices
adb shell getprop ro.build.version.release     # expect 14
adb shell getprop ro.product.cpu.abi           # expect arm64-v8a
adb install -r smar-power.apk
adb install -r smar-engine.apk
adb shell dumpsys package com.smar.harness.linux | grep -E 'versionName|firstInstallTime'
adb logcat -c
adb logcat > terminal-session.log &
```

Expected: both packages installed under their own UIDs, Terminal tab visible in
Power, engine service binds without `BINDER_DEAD`.

## M0 gate

Each item lists the action and the evidence to capture. Check it off only when
the evidence exists.

### A. PRoot boot and userland

- [ ] Open Terminal → provision the rootfs (first run).
- [ ] In a shell: `cat /etc/os-release`, `uname -a`, `id`, `echo $PATH`.
- [ ] `ls /opt/smar`, `df -h /`, `touch /files/home/probe && ls /files/home`.

Evidence: screenshot + the command output in the log. Expected: Debian ARM64
userland, root inside the environment, `/files` and `/opt/smar` present.

### B. PTY sessions and control

- [ ] Start 4 interactive shells; each `tty` prints a distinct device.
- [ ] In one: `sleep 100`, then Ctrl-C; in another: `exit`.
- [ ] Run a command with `yes` for ~5 s, stop it: the viewer stays responsive
      and shows a gap marker (`[output missing: seq …]`) if output was dropped.
- [ ] Scroll up in the terminal: auto-follow pauses; "Jump to latest" resumes.
- [ ] Send input from the extra key row (Ctrl, Esc, arrows, Tab).

Evidence: screenshot of the gap marker and the follow control, log lines for
each session id.

### C. Lifecycle B (jobs survive minimize/lock)

- [ ] `(sleep 900; echo done > /files/home/long.txt) &`
- [ ] Minimize the app and lock the screen for 15+ minutes.
- [ ] Unlock: `/files/home/long.txt` exists (or the job is still running).
- [ ] Force-stop **Power** (`adb shell am force-stop com.smar.harness`): the job
      continues; reopening shows the session as detached.
- [ ] Force-stop **Engine**: the job stops; already-written files persist.
- [ ] Reboot the phone: files and installed packs persist; no processes run.

Evidence: timestamps of the file, session state screenshots before/after.

### D. Renderer surface

- [ ] With the xterm surface connected, colors, cursor movement and clear
      (`printf '\033[2J\033[H'`) render correctly.
- [ ] Without it, the text view renders with the "xterm page view is not
      connected" note (this is the off-device default and must not crash).

### E. Bridge (Workspace ↔ Terminal)

- [ ] Send a Workspace file to the terminal; it appears in `/home/smar/inbox/`.
- [ ] In the shell write `/home/smar/outbox/batch-1/result.csv`; import it in
      Power with approval; the Workspace copy matches.
- [ ] Import a file whose name already exists: the overwrite approval names both
      hashes; approving replaces exactly that file, denying changes nothing.
- [ ] Import a text-on-disk file and open it in the Workspace.

### F. Browser automation

- [ ] Open a normal https page: address, title, snapshot rows.
- [ ] Log into a test site (login form); an OTP/CAPTCHA step offers takeover.
- [ ] Agent attempts a password/card field: refused, takeover required.
- [ ] Private/LAN address: confirmation before loading.
- [ ] Upload a file through the page: approval appears in the browser screen,
      approve it, then send it.
- [ ] Download a file, stage it, import it to the Workspace.
- [ ] Screenshot goes to the vision pipeline.
- [ ] Clear data: cookies/profile cleared, downloads discarded.
- [ ] Cross-origin iframe is disclosed, not silently read.
- [ ] Note the synthetic-vs-native input result for real sites (M0 stop gate).

### G. Packs and catalog

- [ ] With the pinned catalog installed, the pack manager shows the catalog
      source, pack count and pinned hash.
- [ ] Install the Node pack; in the shell `node -e "console.log(1+1)"` prints 2.
- [ ] Remove the pack (approval) and confirm `/opt/smar/node` is gone.
- [ ] Replace the catalog file with different bytes: install reports not
      configured / invalid, never installs.

### H. Storage and quotas

- [ ] Fill the environment toward the budget; new writes fail with an explicit
      `QUOTA_EXCEEDED` (not silent corruption).
- [ ] A failed pack install releases its reservation (storage meter returns).
- [ ] Device nearly full: installs pause with `INSUFFICIENT_SPACE`, no data loss.

### I. Crash matrix (adb)

- [ ] Kill the engine during rootfs download / after verify / mid-extract /
      before activation / during old-tree delete → previous rootfs intact or new
      one ready; no partial active tree.
- [ ] Kill Power during an import (after list, mid-copy, after Workspace commit
      before ack) → no duplicate Workspace file, no orphan `.part`.
- [ ] Kill during a pack install → rollback or retry registration; reservation
      released.
- [ ] Kill during a state-file write → old valid file remains.

### J. Security and compatibility

- [ ] `adb shell dumpsys package com.smar.harness.linux | grep -i permission`:
      no phone data permissions (storage, camera, contacts, clipboard).
- [ ] Engine cannot read Power's private data (different UIDs).
- [ ] Power N with engine N-1: a typed protocol-mismatch error, not a crash.
- [ ] A corrupt rootfs archive / signature mismatch is rejected with a message.

## Measurements

Record on the device and update plan §10/§13 before release:

| Metric | Method | Value |
| --- | --- | --- |
| Cold / warm shell start | stopwatch, logcat timestamps | |
| Input echo p95 | scripted keystrokes | |
| Idle / peak engine RSS | `adb shell dumpsys meminfo com.smar.harness.linux` | |
| Engine APK / rootfs / packs size | `du -sh` in the shell | |
| Provisioning time | first run timestamps | |
| Background survival | 15+ min lock test | |

## Acceptance jobs

Run all five end to end and keep the evidence (log + screenshot each):

1. Download a utility/bank statement through a portal, extract totals, produce a
   summary with a chart.
2. Turn a folder of lecture PDFs/images into notes or flashcards.
3. Batch-convert, resize, rename and zip files sent from the Workspace.
4. Categorise a bank CSV and flag recurring subscriptions.
5. Install the Node pack and run a small Node script against a supplied CSV.

## Stop gates

Stop or descope rather than ship unsafely if:

- PRoot cannot execute under the target SDK on this phone;
- WebView automation is unreliable for the acceptance jobs even with native
  input (fall back to a manual browser with simple form assist);
- PFD/streaming cannot sustain bounded transfers;
- manifest/update/rollback cannot be made tamper-evident;
- the crash matrix shows silent data loss.

## Recording results

- One row per finding in `docs/DEVICE-QA.md`: symptom, cause, fix, and the exact
  evidence that closes it.
- Evidence pack per session: `terminal-session.log`, screenshots named
  `terminal-<step>-<n>.png`, the meminfo output, Power/Engine `versionName`s and
  the final pass/fail table below.

| Step | Power | Engine | Result | Evidence |
| --- | --- | --- | --- | --- |
| A. PRoot boot | | | | |
| B. PTY sessions | | | | |
| C. Lifecycle B | | | | |
| D. Renderer | | | | |
| E. Bridge | | | | |
| F. Browser | | | | |
| G. Packs | | | | |
| H. Storage | | | | |
| I. Crash matrix | | | | |
| J. Security/compat | | | | |
| Measurements | | | | |
| Acceptance jobs | | | | |

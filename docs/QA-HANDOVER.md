# QA handover - on-device verification of SMAR (2026-12-21)

This file is the only document you need. It contains the mission, the
environment, every prompt to send, the constraints, and the format to hand the
results back in. Read it fully before touching the phone.

## Mission

Verify five fixes on the attached Android phone, plus an optional general pass.
Do not change product code. Record evidence (screenshots) and results.

The fixes under test (from `docs/OPEN-ISSUES.md`):

| ID | What was fixed |
| --- | --- |
| R1 | Approving a draft twice must create only one agent. |
| R2 | Retry must stay in the session where the turn failed. |
| R3 | The Jobs screen status must update while the screen stays open. |
| R4 | Old persisted cards missing fields must render with defaults, not crash. |
| R5 | A retried photo turn must still send its photo. |

Already verified on this device (do not redo): the CI APK installs and runs,
the model answers, the grouped tool log (R2 of OPEN-ISSUES), the Stop button
responds (partial: abort mid-stream not yet observed), the open-link card, and
the clipboard approval card.

## Environment

- Phone: Android 14, attached over adb. Check with `adb devices` (one device,
  state `device`). If it is empty, ask the user to reconnect it.
- App under test: `com.smar.harness` (Power build). Engine app:
  `com.smar.harness.linux`.
- Installed build: CI run `50744658426` of branch `power-terminal-bridge`
  (plus later fixes `657fd3c`, `f4f16c3`, `efb5df0`).
- Check the build: `adb shell dumpsys package com.smar.harness | findstr lastUpdateTime`
  should show `2026-12-21 12:53:53` or later. In the app, Settings -> About
  shows `Version 1.0 · native`.
- Model: `nvidia/nemotron-3.5-super-vl-120b-a12b` over NVIDIA NIM, API key
  already saved in the app. A `pong` test passed. Change it only if a case
  fails because of the model: Settings -> Models & providers -> Model.
- The app data is the user's real data: agents, chats, files, keys.

## Hard constraints

1. NEVER reset app data, clear storage, uninstall, or import a backup over it
   without exporting a backup first and restoring it afterwards (R4 requires
   this: back up before, restore after).
2. Do not install a differently-signed APK over the app. The installed build
   uses the debug key; `adb install -r` with another debug-key APK is fine.
3. Write workspace files only as QA files you create (`aaa-qa*.md`), never over
   existing user files.
4. Do not cancel or delete user reminders/jobs. Only cancel jobs you created.
5. Do not leave the phone in airplane mode, and restore any preference you
   toggle.
6. Do not run two adb commands at once. Wait 0.5-2 s between a tap and the
   screenshot that judges it.
7. Long operations: check progress every ~10 minutes instead of waiting
   silently, and never trust a download that ends at 0 bytes (re-download).

## Tooling on this machine (Windows, PowerShell 5.1)

Screenshots (PowerShell `>` corrupts binary output - use cmd):

```powershell
cmd /c "adb exec-out screencap -p > "$env:TEMP\qa-01.png""
```

Typing text: `adb shell input text` splits on literal spaces. Encode every
space as `%s` and never put a real space inside the string:

```powershell
adb shell input text "make%sme%san%sagent%sthat%stracks%smy%shouseplants"
```

Taps: `adb shell input tap X Y`. Key events: `67` backspace, `4` back/close
keyboard, `3` home. Swipe: `adb shell input swipe X1 Y1 X2 Y2 300`.

Reading errors:

```powershell
adb logcat -d -t 300 | Select-String -Pattern "FATAL|AndroidRuntime|ReactNativeJS"
```

Coordinates below are for the 1080x2408 screen (the phone's real size). If you
judge a tap from a screenshot rendered smaller, scale: x * 1080/width,
y * 2408/height.

Useful fixed positions:

- Nav bar: Chats (108,2215) - Build (297,2215) - Workspace (540,2215) -
  Terminal (750,2215) - Settings (944,2215)
- Device-mode home: tap the watch core (540,820) to open the agent wheel; tap
  the hub (539,771) to open the seated agent's chat; tap a seat chip to seat
  another agent; X at (997,285) closes the wheel.
- Chat with keyboard closed: input box (460,2300), send (989,2315).
- Chat with keyboard open: send around (994,1229). The Stop pill sits just
  above the composer - take a screenshot to locate it before tapping.
- Settings is one long scroll: Workspace, Linux Terminal, Storage/Engine,
  Diagnostics/logs, Approvals, Shell access, Models & providers, Agent models,
  MCP, Automation, Preferences, Energy/Device mode, Backup & diagnostics,
  About.

Launch the app: `adb shell am start -n com.smar.harness/.MainActivity`.
Check it is alive: `adb shell pidof com.smar.harness`.

Save screenshots under `qa-data/shots/` (untracked) with names like
`r1-double-approve.png`.

## How to judge a chat reply

Send the prompt, wait 5-12 s, screenshot. The header shows `Replying...` while
a turn runs. ALWAYS confirm the chat header names the agent you meant to talk
to before sending - a nav tap can be swallowed and you may still be in the
previous chat.

If a turn hangs: wait, screenshot, and if it is still running after ~2 minutes
tap Stop and record it as a finding (include the error text under the spinner).

## Test cases

### R1 - double approve creates one agent (HIGH)

1. Get to Senku: from device-mode home tap the core (540,820); on the wheel
   seat the `S` chip (bottom seat, around (539,1094)); tap the hub (539,771).
   Check the header reads Senku.
2. Send, using `%s` for spaces:
   `make me an agent that tracks my houseplants`
3. Wait for a draft/spec card (it may take one or two turns; if Senku only
   replies in text, say "create it" and wait).
4. When the card appears, double-tap `Approve & create` as fast as possible:
   `adb shell input tap X Y; adb shell input tap X Y`
   (read X Y from a screenshot first).
5. Go to Chats (or the agent wheel) and count agents named after the spec.
- PASS: exactly one new agent; the second tap only opens its chat.
- FAIL: two agents from one card. Screenshot both and note their ids/names.

### R2 - retry stays in its session (MEDIUM)

1. Airplane mode on:
   `adb shell cmd connectivity airplane-mode enable`
   (if that command is refused on this ROM, use the Settings toggle via
   `adb shell am start -a android.settings.AIRPLANE_MODE_SETTINGS` and tap it).
2. Open a chat (e.g. Bookkeeper), send `hello`, wait for the failure bubble
   with an error and Retry.
3. Switch to another chat and back. Use the header agent menu (three dots,
   top right) or go home and reopen the first agent.
4. Airplane mode off, wait for network, tap `Retry`.
- PASS: the retried turn belongs to this chat; no message from the other chat
  is repeated or duplicated.
- FAIL: the other session's message is retried, or the wrong bubble changes.
- Restore: airplane mode off.

### R3 - jobs clock ticks while open (MEDIUM)

Note: Bookkeeper has no scheduling tools. Use Senku (verify the header).

1. Compute a time two minutes ahead from the phone clock
   (`adb shell date`), call it HH:MM.
2. In Senku's chat send:
   `Schedule a daily job at HH:MM for Bookkeeper that writes one short line about my day.`
   (`%s` for spaces). Approve if a card asks.
3. Go to Settings -> Automation -> Reminders and daily jobs and stay there.
4. Watch the job row through HH:MM without leaving the screen.
- PASS: the status changes on its own (pending -> running/done/retrying).
- FAIL: it changes only after leaving and coming back.
- Cleanup: cancel the job you created.

### R4 - legacy cards render after restore (MEDIUM, touches data)

1. Settings -> Backup & diagnostics -> `Export backup`. Note where it lands
   (share sheet / Documents).
2. Copy it somewhere safe (`qa-data/backup-original.json`).
3. Edit a copy: find a message with `"type":"memory"` and remove its `rows`
   and `title`; find one with `"type":"draft"` and remove `memoryFiles` and
   `tools` from the draft. Keep the JSON valid.
4. Settings -> Import backup -> pick the edited copy -> confirm replace.
5. Open the affected chat(s).
- PASS: the cards render with defaults (no crash, no empty sheet).
- FAIL: crash, red error, or a blank card.
- ALWAYS restore `qa-data/backup-original.json` afterwards and confirm the
  chats are back. API keys stay on the phone and are not part of the backup.

### R5 - retried photo keeps its image (HIGH)

1. Airplane mode on.
2. In a chat, attach a photo: tap the camera icon in the composer
   (around (60,2300)) -> `Photo from library` -> pick any photo in the Android
   picker (use uiautomator dump / screenshots to navigate it).
3. Send `what is in this photo?`. Wait for the failure (no network).
4. Airplane mode off, wait for network, tap `Retry`.
- PASS: the reply describes the photo.
- FAIL: the reply behaves as if no photo was sent ("I don't see an image").
- Restore: airplane mode off.

### R6 - general user pass (optional)

Only if you have time: launch, open a chat, create a workspace note, edit it,
rename it to an existing name (must be refused), delete it (must confirm), and
check Settings -> About -> Version. Record anything surprising.

## Recording the results

Append one row per finding/case to `docs/DEVICE-QA.md` (the file already has
rows up to 44; continue at 45). Use its existing table style:

```
| 45 | <symptom or case> | <cause if known> | <result: PASS with evidence, or FAIL with repro> |
```

Then update the matching lines in `docs/OPEN-ISSUES.md` (mark fixed and
verified, or leave open with the failure).

Do not commit `qa-data/` or screenshots. Commit only the docs changes:

```powershell
git add docs/DEVICE-QA.md docs/OPEN-ISSUES.md
git commit -m "qa: device results for rows ..."
```

## Hand back

Reply with exactly this shape:

```
R1 double approve: PASS/FAIL - <one line> - shot: qa-data/shots/r1-*.png
R2 retry scope:    PASS/FAIL - <one line> - shot: qa-data/shots/r2-*.png
R3 jobs clock:     PASS/FAIL - <one line> - shot: qa-data/shots/r3-*.png
R4 legacy cards:   PASS/FAIL - <one line> - shot: qa-data/shots/r4-*.png
R5 retried photo:  PASS/FAIL - <one line> - shot: qa-data/shots/r5-*.png
Extra findings:    <anything else you saw, with shot names>
```

If a case is blocked (e.g. no photo on the phone, no draft card after two
tries), say `BLOCKED - <reason>` and what the next person should try instead.

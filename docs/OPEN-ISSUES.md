# Open issues - fix next time (recorded 2026-12-18)

## Output format / UX (user request)
1. **Live intermediate output.** SMAR shows the final paragraph and a tool list below it. OpenCode shows what the agent is doing while it works ("this didn't work, trying that..."), which lets the user guide it mid-task. Fix: stream short progress lines (one per tool round, from the step labels) into the bubble while the turn runs, keep the final answer separate.
2. **Tool-call log noise.** The TOOL ACTIVITY card repeats every call and can be very long. Fix: collapse repeated calls, group by tool, show a count, and keep the full list behind a tap. **Fixed 2026-12-21**: the live card and the persisted Tool activity card group by tool with `×N`; repeated groups expand on tap, and the saved card keeps the full log behind "Show all N steps". Smoke: TOOL-LOG; `ui:test` 16 shots, errors none. Device check 2026-12-21: PASS (DEVICE-QA row 2 run; Scout chat showed "Read scout/places.md ×6 · exa web search" and "Show all 7 steps").

## Harness bugs (from on-device runs, 2026-12-17/18)
3. **Stop button does not respond** to taps while a turn is running (hit twice; the turn had to be force-stopped). **Fixed 2026-12-21**: Stop is now a fixed 44 dp button above the composer (outside the auto-scrolling list), growth scrolls without animation, and Stop aborts a delegated sub-run too. Device check 2026-12-21: PASS while waiting for the first token (DEVICE-QA row 50: logcat "Aborted", bubble "Stopped"); abort mid-stream not yet observed.
4. **Empty reply after a tool round** (5 occurrences: fitness 1 & 5, fashion 1 & 6, Senku 4). Fixed on 2026-12-18 by synthesizing a visible answer from the steps when the model returns nothing, and a delegation timeout; verify on the next build.
5. **Long turns.** Causes found: repeating identical tool calls (now broken after 3 repeats), delegated sub-runs with no timeout (now 3 min), plus the model's slow first token (MiniMax ~15-120 s per call). Verify the first two on the next build.

## Accepted audit findings (from the 2026-12-17 quality audit, not yet fixed)
6. Approve-draft can run twice on a double tap (no once-guard). **Fixed 2026-12-21**: `approveDraftOnce` reuses the existing agent on the second tap; smoke: DOUBLE-APPROVE. Device check 2026-12-21: PASS (DEVICE-QA row 45: double tap on the draft card created one agent).
7. Open-link card is marked opened before `Linking.openURL` resolves. **Fixed 2026-12-21**: marked only after the open resolves. Device-verified on this device 2026-12-21 before the R1-R5 run (see QA-HANDOVER "already verified"); not redone.
8. `retryRef` survives a session switch, so Retry can target the previous session. **Fixed 2026-12-21**: cleared when the failed placeholder is not in the current messages. Device check 2026-12-21: PASS (DEVICE-QA row 46: Retry stayed in Bookkeeper's session; Scout's failed turn stayed failed).
9. Jobs screen clock does not tick while open. **Fixed 2026-12-21**: `now` ticks every 15 s. Device check 2026-12-21: FAIL (DEVICE-QA row 48). The row stayed "Pending" for 10 min while the screen was open (the background worker does not run in the foreground), and stayed "Pending" after a background run when the app returned to the front; it showed "Done today" only after force-stop + relaunch. Still open: reload the snapshot when the app returns to the front and/or run due jobs while the app is open.
10. Old persisted cards can miss fields (`memoryFiles`, `mime`) and crash the sheet. **Fixed 2026-12-21**: `sanitizeMessageCards` on load + render guards; smoke: CARD-SANITIZE. Device check 2026-12-21: PASS (DEVICE-QA row 47: old draft card rendered with defaults, no crash; original backup restored).
11. Clipboard writes have no approval card (documented, but worth routing through one). **Fixed 2026-12-21**: `copy_to_clipboard` now shows a Copy/Dismiss card (immediate mode only for tests/headless; refused with no card sink); smoke: EXTERNAL CHECKS. Device-verified on this device 2026-12-21 before the R1-R5 run (see QA-HANDOVER "already verified"); not redone.
12. A retried photo attachment can be silently dropped by the vision distance check. **Fixed 2026-12-21**: explicit turn images attach even when bubbles follow the user message; the distance guard only applies to legacy inline photos; smoke: VISION-ATTACH. Device check 2026-12-21: BLOCKED by the provider (DEVICE-QA row 49). Retry does reach the provider with the photo, but NVIDIA NIM fails photo turns with "content safety screening is temporarily unavailable" on both VL models, and the other vision candidates are end-of-life or send no first token in 120 s. Re-test on a working vision provider (needs a second API key) or when NVIDIA screening recovers.

## Blocked on the user
13. G0 same-endpoint comparison with OpenCode (needs their OpenCode setup/key).
14. EAS project link (`eas login`, `eas init`) - optional now that runner builds are the path.

## Next iteration - planned feature (do not drop)
15. **Agent-generated visuals in chat** (charts, silhouettes, any HTML/SVG with
    optional controls). Full agreed design, format contract, sandbox/security
    rules, interaction API, storage model and test matrix:
    `docs/CHAT-VISUALS-PLAN.md` (Rev 2, corrected after engineering review).
    **Slices A, B, C implemented and hardened in code** (2026-12-23): standalone `visual/`
    module, ChatScreen ordered parts + host-authoritative gesture-gated runtime bridge,
    theme/reload/viewport gating, real ack/busy controls, shared `parts.ts` helpers,
    `visualReplies` default-on + prompt gating, `runVisualGc` on boot/reset/import/delete
    paths, and expanded smoke tests. Off-device gates (`tsc --noEmit`, `smoke.ts`,
    `terminal-protocol-check.ts`, `browser-integration-check.ts`, `compaction-check.mjs`)
    pass on committed HEAD. Still open: device QA (adversarial WebView suite, watchdog,
    mount gating, expand/reload, backup restore on device).

## Linux terminal / browser (recorded 2026-12-21)

16. **Terminal shell and in-app browser**:
    - **Browser**: VERIFIED on device (DEVICE-QA row 55: WebView page load + snapshot bridge work in Power build).
    - **Shell**: PRoot + Debian bookworm-slim arm64 rootfs verified on device (DEVICE-QA rows 58-59).
      - **P0 (`session.read` output)**: VERIFIED PASS on device (DEVICE-QA row 60, commits `46a97f9`/`21aed38`).
      - **P2 (xterm fallback banner)**: VERIFIED PASS on device (DEVICE-QA row 64, commits `46a97f9`/`21aed38`).
      - **P1 (PTY job-control warnings)**: Accepted known limitation (DEVICE-QA row 61): `bash` inside PRoot has no controlling terminal (`cannot set terminal process group ... Inappropriate ioctl for device` / `no job control in this shell`); `close(master)` in `pty_bridge.c` is kept for hygiene. UI Ctrl-C interrupts a foreground process (row 62) and background jobs + `jobs` work (row 63), so the `session.signal` fallback plan is closed as unnecessary.
      - Packs still need the signed catalog pushed to the engine state directory.

17. **Terminal idle wait label** (`TerminalScreen.tsx`): VERIFIED PASS on device (DEVICE-QA row 65, CI `51339046077`, commit `9070f3e`, evidence `qa-data/terminal-idle-nolabel.png`). Previously, `describeWait` timeout set `waitView.keepWaiting = true` even when output was already visible, leaving `"Waiting for output..."` under an idle/up-to-date session log (DEVICE-QA row 60).

18. **Agent browser automation & live takeover** (`browserStore.ts`, `PersistentBrowserHost.tsx`, `webviewRuntime.tsx`, `BrowserScreen.tsx`, `ChatScreen.tsx`, `tools.ts`, `toolLog.ts`): IMPLEMENTED in code, pending device verification. Single shared `browserStore` + persistent root-level `PersistentBrowserHost` keeps one live WebView mounted across Chat/Browser switches; `ChatScreen` wires `browser` + `confirmPrivateOrigin`, auto-opens `Browser` on `browser_open`, collapses `browser_*` steps to `"Using the Browser"`, and auto-resumes on `"Give control back"`. Remaining limitations: WebView `screenshot()` remains unsupported; background scheduled jobs intentionally do not wire browser tools.

19. **Terminal Reattach on recovered session**: Reattach button on recovered session (`s4`) had no visible effect on two taps during row 65 run - investigate/retest.

20. **Browser snapshot ref mismatch (DEVICE-QA row 68, 2026-12-23 run 51367141941).** `mobile/src/services/browser/webviewRuntime.tsx` SNAPSHOT_SCRIPT returns `nodes:[{ref:"eN",...}]`, but `mobile/src/services/browser/snapshot.ts` expects `links/buttons/inputs` with ref `^e\\d{1,6}:\\d{1,6}$`. As a result `browser_click` and `browser_type` cannot target elements: the agent said the snapshot did not expose element refs and could not click "Learn more" on example.com. Fix: align the runtime snapshot shape with `snapshot.ts` (or parse `nodes` into links/buttons/inputs and emit `eN:M` refs), then re-test A2/A3.
21. **Expanded visual modal body is blank (DEVICE-QA row 72, 2026-12-23).** `VisualCard` expand modal renders the overlay and close affordance but the WebView body stays blank on reopen; only the timeout fallback closes it. Static visual, offscreen gating, and light-theme re-theme work. Investigate the expand WebView mount/reload path in `VisualCard.tsx` / `ChatScreen.tsx`.
22. **Stuck "Thinking" placeholder persisted across force-stop (DEVICE-QA row 77 notes, 2026-12-23).** After a Bookkeeper turn failed/stalled, the chat showed "Thinking" with no Stop button; force-stop and relaunch did not clear it (dump `qa-data/visuals-run-51367141941/ui-80-bookkeeper-reopen.xml`). Investigate placeholder lifecycle in `ChatScreen.tsx` and session restore.
23. **Redacted backup leaks visual titles (DEVICE-QA row 77, 2026-12-23).** `mobile/src/lib/backup.ts` redacts visual titles in `parts`, but titles still appear in `toolMessages` and `trace`, so a redacted export is not actually redacted. Extend redaction to those fields or drop them in redacted mode.

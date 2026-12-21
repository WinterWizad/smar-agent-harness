# Open issues - fix next time (recorded 2026-12-18)

## Output format / UX (user request)
1. **Live intermediate output.** SMAR shows the final paragraph and a tool list below it. OpenCode shows what the agent is doing while it works ("this didn't work, trying that..."), which lets the user guide it mid-task. Fix: stream short progress lines (one per tool round, from the step labels) into the bubble while the turn runs, keep the final answer separate.
2. **Tool-call log noise.** The TOOL ACTIVITY card repeats every call and can be very long. Fix: collapse repeated calls, group by tool, show a count, and keep the full list behind a tap. **Fixed 2026-12-21**: the live card and the persisted Tool activity card group by tool with `×N`; repeated groups expand on tap, and the saved card keeps the full log behind "Show all N steps". Smoke: TOOL-LOG; `ui:test` 16 shots, errors none. Pending device check.

## Harness bugs (from on-device runs, 2026-12-17/18)
3. **Stop button does not respond** to taps while a turn is running (hit twice; the turn had to be force-stopped). **Fixed 2026-12-21**: Stop is now a fixed 44 dp button above the composer (outside the auto-scrolling list), growth scrolls without animation, and Stop aborts a delegated sub-run too. Pending device check.
4. **Empty reply after a tool round** (5 occurrences: fitness 1 & 5, fashion 1 & 6, Senku 4). Fixed on 2026-12-18 by synthesizing a visible answer from the steps when the model returns nothing, and a delegation timeout; verify on the next build.
5. **Long turns.** Causes found: repeating identical tool calls (now broken after 3 repeats), delegated sub-runs with no timeout (now 3 min), plus the model's slow first token (MiniMax ~15-120 s per call). Verify the first two on the next build.

## Accepted audit findings (from the 2026-12-17 quality audit, not yet fixed)
6. Approve-draft can run twice on a double tap (no once-guard). **Fixed 2026-12-21**: `approveDraftOnce` reuses the existing agent on the second tap; smoke: DOUBLE-APPROVE. Pending device check.
7. Open-link card is marked opened before `Linking.openURL` resolves. **Fixed 2026-12-21**: marked only after the open resolves. Pending device check.
8. `retryRef` survives a session switch, so Retry can target the previous session. **Fixed 2026-12-21**: cleared when the failed placeholder is not in the current messages. Pending device check.
9. Jobs screen clock does not tick while open. **Fixed 2026-12-21**: `now` ticks every 15 s. Pending device check.
10. Old persisted cards can miss fields (`memoryFiles`, `mime`) and crash the sheet. **Fixed 2026-12-21**: `sanitizeMessageCards` on load + render guards; smoke: CARD-SANITIZE. Pending device check.
11. Clipboard writes have no approval card (documented, but worth routing through one). **Fixed 2026-12-21**: `copy_to_clipboard` now shows a Copy/Dismiss card (immediate mode only for tests/headless; refused with no card sink); smoke: EXTERNAL CHECKS. Pending device check.
12. A retried photo attachment can be silently dropped by the vision distance check. **Fixed 2026-12-21**: explicit turn images attach even when bubbles follow the user message; the distance guard only applies to legacy inline photos; smoke: VISION-ATTACH. Pending device check.

## Blocked on the user
13. G0 same-endpoint comparison with OpenCode (needs their OpenCode setup/key).
14. EAS project link (`eas login`, `eas init`) - optional now that runner builds are the path.

## Next iteration - planned feature (do not drop)
15. **Agent-generated visuals in chat** (charts, silhouettes, any HTML/SVG with
    optional controls). Full agreed design, format contract, sandbox/security
    rules, interaction API, storage model and test matrix:
    `docs/CHAT-VISUALS-PLAN.md` (Rev 2, corrected after engineering review).
    Key prerequisites: visuals are blob-stored (not in the snapshot), delivered
    in three gated slices (static -> controls -> agent JS), needs
    `react-native-webview` and an APK rebuild; touches `ChatScreen.tsx`,
    `llm.ts`, `sessions.ts`, `AppStore.tsx`, `types.ts` - rebase against
    concurrent work first.

# Device QA log

Native runs on the test phone, driven with `adb` and screenshots. Bugs found here are
fixed together and re-tested on the device; nothing is closed on the strength of a web
build alone.

- Device: `22071219CG` — Android 14, MIUI / HyperOS V816, 1080 × 2408
- Runtime: Expo Go 58.0.6 + Metro over `adb reverse tcp:8081`
- Provider: NVIDIA NIM, `nvidia/nemotron-3.5-super-vl-120b-a12b`

## Fixed

| # | Found on device | Cause | Fix |
| --- | --- | --- | --- |
| 1 | Builder replied with a fixed sentence ("Here is a draft for …") and a keyword-guessed spec even with a key saved. Felt "hardcoded". | The builder chat never streamed: it ran `generateSpec` and printed a canned string; any error silently fell back to `heuristicSpec`. | Builder chat now uses the normal streaming + tool loop with `list_agents` / `update_agent` / `draft_agent`; no canned copy. Offline still drafts, behind the demo banner. |
| 2 | "It only used one tool then stopped" — short turns. | Tool loop was capped at 3 rounds. | `DEFAULT_MAX_ROUNDS = 12`; the loop runs until the model answers without a tool call. |
| 3 | Replies showed literal `**asterisks**` for bold. | Plain `Text` rendered the raw text. | `RichText` renders inline bold / italic / code and strips markdown headings. |
| 4 | Contradictory reply: "Would you like me to save these…? Done. I saved…". | Pre-tool narration and the post-tool answer were concatenated into one bubble (`text += result.text` across rounds). | Narration from a round that ends in tool calls is discarded (`onReset`), tool activity shows in its own card, and the prompts forbid asking then acting. |
| 5 | Chats list preview showed "Tool activity" instead of the reply. | `previewFor` took the last card's label. | Preview skips tool-activity cards and shows the last real message. |
| 6 | Builder could not read files; every workspace tool returned "blocked". | Builder shipped with `memoryMode: 'off'`. | Builder is `workspace` in the seed and migrated on load. |
| 7 | No way to rename a workspace file. | Missing feature. | "Rename file" sheet on the file screen; validates `.md`, rejects duplicate names. |
| 8 | An agent could not choose which files it loads; it read every shared file. | Permission model was owner-only. | `Agent.reads` + "Files it loads" checklist in the agent sheet, and `readFiles` on the builder's `update_agent`. Owned files always load. |
| 9 | The attach menu had no Cancel and could not be dismissed. | `Alert.alert` with four buttons; Android only renders three. | Replaced with the in-app sheet (photo / camera / document / cancel). |
| 10 | Asking an agent "can you use the fetch tool?" got its normal role answer. | The prompt listed role and rules but never told it to answer capability questions from the tool list. | Prompt rule: capability questions are answered from the tool list, not with the role answer. |
| 11 | `fetch_url` re-tested on device: fetched `example.com`, quoted the page correctly, tool card said "Fetched example.com". | Works as designed for text. | Unchanged. |
| 12 | Needed folders and non-text files. | Workspace was a flat list of `.md` rows. | Paths (`photos/test.jpg`), `move_workspace_file`, `delete_workspace_file`, `download_file` with `expo-file-system`. Verified on device: image downloaded, previewed inline, still rendered after a force-stop restart. |
| 13 | Compaction was broken: (a) auto-compaction mid-send dropped the reply placeholder and the streamed reply with it; (b) the summary card never reached the model — `historyToApi` dropped `summary` cards, so the agent saw a gap, not the summary. Trigger thresholds also disagreed between manual/auto (≤4 vs `KEEP_RECENT+2`), and `compactBusy` could stay stuck if summarisation threw. | `compactSession` replaced the session's stored messages with a compaction of a history that never contained the placeholder; `historyToApi` converted draft/memory/info/file cards but had no `summary` case. | Placeholder is now part of the compacted history; summary cards are injected as `[Earlier conversation was compacted. Summary of N earlier messages: …]`; manual and auto guards aligned to `KEEP_RECENT + 2`; `compactBusy` reset moved to `finally`. Verified: `npm run compaction:test`, the `compaction-ui-check` runtime drill (manual compact → new session → switch back → reload persistence), full `ui:test` + `live:test` pass, and the fresh bundle relaunched on device (11:06 screenshot). |

| 14 | Senku + per-agent folders: asked "what folders exist?" he listed `fashion/`, `trip/` and root files but never mentioned his own empty `general/` folder; the new-agent spec card chips showed bare filenames (`budget-log.md`) instead of their folder paths. | The builder prompt described the folder rule but not that `general/` should be named even when empty; spec chips were built from raw draft names. | Prompt now instructs Senku to mention `general/` in folder layouts and lists existing folders explicitly; spec chips render the scoped path (`budget-log.md` → `<slug>/budget-log.md`). Verified live (`scripts/senku-user-test.mjs`): Senku built Budget Tracker (draft → approve), its bare-named file landed in    `budget-tracker/`, a write to `fashion/hacked.md` was refused by the tool layer with an in-folder alternative offered, and Senku moved `budget-tracker/april-budget.md` to `general/april-budget.md`. On phone: Workspace groups files by folder (Shared / fashion · Fashion Helper / language-tutor · Language Tutor / photos) after the load-time migration relocated owned root files into `<slug>/` folders. |

| 15 | Senku mascot never changed on the phone: Chats hero kept showing the old pixel-art "Agent Builder" portrait (dark hair, beige shirt, dark backdrop) even though the name said "Senku", the `-v2` file was verified correct on disk, Metro served the v3 bytes (md5-checked), and the web build showed v2. | Migration gap in `AppStore.normalize`: the portrait swap only ran while `name === 'Agent Builder'`. The first normalize pass renamed the agent to "Senku" but a snapshot whose portrait key wasn't `portrait-builder.png` (or empty) kept that key; once renamed, the name gate never matched again, so the pre-Senku portrait was stuck forever — the image file was never the problem, the persisted key was. | Portrait normalization is now independent of the name: any builder agent with a missing/`portrait-builder.png`/`portrait-builder.jpg` portrait maps to `portrait-senku.jpg`. Verified on device by pixel stats: hero avatar went from white=0.60 / dark=0.35 / green=0.00 to white=0.89 / dark=0.01 / green=0.09 (the leek-hair art), and an enlarged crop shows the white/green Senku with flask. No cache wipe or data loss needed. |

| 16 | No Tier-1 sound effects audible on the phone (user report), though Settings showed the toggle ON and no JS/native errors appeared. | Two compounding gain/load issues in `services/sound.ts`: (a) assets synthesized at 0.35 peak × player volume 0.35 ≈ **0.12 effective peak** — effectively inaudible on a phone speaker at media volume 6/15; (b) first `play()` fired immediately after `createAudioPlayer`, racing ExoPlayer's async load (harmless when loaded, but the first blip could die). Audio mode was also only set lazily on first play. | Assets regenerated louder (`synthesize-sounds.py` peak 0.35 → 0.75) and player volume 0.35 → 0.75 (≈0.56 peak output). `sound.ts` now sets the audio mode + preloads all sources eagerly at module load, plays through the loaded-gate with a `playbackStatusUpdate` listener, and logs player state in `__DEV__`. Verified on device via logcat: `send` and `ting` players loaded (durations 0.22s/0.32s correct), `playing=true`, position advancing (0.146s/0.222s at +300ms), no errors; ringer NORMAL (not silent/vibrate), STREAM_MUSIC unmuted. Final audibility judgement is the user's ears — see docs/SOUND-EFFECTS.md. |

## Open

| # | Symptom | Notes |
| --- | --- | --- |
| A | Expo Go's floating gear bubble covers the top-right header button (`+` on Chats). | Development overlay, not app UI. It disappears in a standalone build. |
| B | Android back from a chat logs `The action 'GO_BACK' was not handled by any navigator` in the dev LogBox. | Dev-only warning; back navigation itself works. Re-check in a release build. |
| C | Created agents fall back to an initials avatar rather than an illustration. | By design: illustrations are per-template. Not a bug unless templates should own art. |
| D | Legacy file `photos/test.jpg` on the test phone still shows owner "Agent Builder" in Workspace. | Cosmetic only: the file predates the Senku rename and migration does not rewrite owner strings. The `general/` desk and all agent files are unaffected. | Open — cosmetic; fix later by normalizing owner labels for legacy files if desired. |
| E | Reminder OS firing unverified on device; Parameters UI (Context 600,000 / Tool rounds 25) and the red-panda image hunt not yet phone-checked. | `schedule_reminder`/`list_reminders`/`cancel_reminder` are built and headless-verified (honest failure recorded, `npm run live:fixprobes` 5/5), but Expo Go cannot prove local-notification firing; the 600k/25-round settings and on-device image hunt need a Metro rebuild to eyeball. | Open — needs an EAS dev build for real firing proof, then a phone pass. Do not claim reminders fire until tested there. |

## Notes

- Clearing Expo Go (`pm clear host.exp.exponent`) wipes SecureStore, so the API key is lost
  and the app drops to demo mode. The banner on Chats says so; re-enter the key in
  Settings. (There is no `pm clear --cache` on this Android version — `Unknown option`.)
- Expo Go's image cache can serve a stale asset by asset id even when Metro serves new
  bytes; renaming the required file (v2 → v3 re-encode) forces a fresh asset id. Row 15's
  root cause turned out to be a persisted portrait *key*, not cache — check `normalize`
  migrations before blaming caches.
- The NVIDIA key used for testing lives in the git-ignored root `.env.testing` and is typed
  into Settings by `scripts/live-test.mjs`. It is shared test infrastructure — rotate it.

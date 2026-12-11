# SMAR — Sound effects map

Where sound belongs in the app, what kind, and where to wire it. **Tier 1 is
implemented** (see Status below); Tier 2 is polish mapped but not yet built.

## Status: Tier 1 implemented

`expo-audio` installed (+ app.json plugin), `src/services/sound.ts` (lazy singleton
players, `playsInSilentMode: false`, `mixWithOthers`, volume 0.75, 1 s per-sound
throttle, web no-op, everything wrapped so audio can never break the confirmed action),
and a `Settings.soundEnabled` toggle (default on, boot-synced in `AppStore`) gating
sounds **and** haptics together. Audio mode + source preloads run eagerly at module
load; playback is load-gated with a `playbackStatusUpdate` listener, and `__DEV__`
logs player state after each play. **Loudness fix (device-verified 2026-12-10, DEVICE-QA
row 16):** the first cut shipped assets at 0.35 peak × player volume 0.35 ≈ 0.12 output —
inaudible on a phone speaker. Assets now synthesize at 0.75 peak with player volume 0.75
(≈0.56 peak). Logcat on the test phone confirmed `send`/`ting` actually playing
(position advancing, no errors) at the new gains; ringer was NORMAL and media volume
healthy, so remaining silence would only be the user's own silent switch. Wired at exactly the Tier-1 points below: send
(`send` + select haptic), reply complete (`ting`, success paths only — never on
error/abort), tool-steps growth (`tick`, throttled), non-abort errors (`error` + error
haptic), agent approval (`created` + light impact, creation branch only), both save
paths (`saved`), spec save (`spec`). Assets are self-synthesized WAVs in
`mobile/assets/sounds/` — regenerate with `py -3 mobile/scripts/synthesize-sounds.py`
(stdlib only; no licensing risk, no attribution). Verified after landing: typecheck,
smoke, compaction, Android export, `ui:test` (web correctly silent). **Device-verified playback (logcat) at the new gains** (DEVICE-QA row 16); the final
30-second human listen (silent switch on = silence; off = quiet, no clipping) is
still owed. Tier 2 below is still mapped-only.

## Principles

- **Sound confirms, it never narrates.** If the screen already shows it clearly, the
  sound is a 60–150 ms punctuation mark, not an alert.
- **One sound per event, never a chord of events.** A send that also triggers a save card
  gets one sound (the more important one), not two.
- **Quiet by default.** Target ~−18 dBFS peak, short decays. All sounds respect the
  hardware silent switch (`playsInSilentMode: false`) — on iOS this is automatic with the
  usual players; on Android keep sounds on the notification/media stream at low gain.
- **Pair with haptics, don't replace them.** Where a haptic makes sense, the sound is the
  softer twin of the same moment. Haptics (instant, private) carry the feedback; sound is
  for moments the phone is not in the user's hand or eyes are elsewhere (reply arrived,
  download finished, compaction done).
- **Gate with one Settings toggle**: `Sound effects` (default **on**, but every sound is
  subtle enough that on-with-no-sound is indistinguishable from off). A second toggle,
  `Vibration`, covers haptics once they are wired. Master-off must silence everything
  instantly, mid-stream included.
- **No sound for navigation.** Tab switches, screen pushes, keyboard, scrolling, typing:
  silence. The system already owns those (keyboard clicks, back gesture).
- **Science-lab flavour where it fits** (this is Senku's app): glass, bubbles and paper
  are the palette — never cartoon boings, never notification-style dings except "reply
  arrived".

## Event map

Wiring points reference the current code (`mobile/src`). All of them funnel through the
existing completion points listed; implement as one tiny `services/sound.ts` module
(`play('send')`, `play('saved')`, …) called from those points, with the settings gate
checked inside the module so call sites stay one-liners.

### Tier 1 — wire these first (core loop)

| Event | Sound | Character / recipe | Length | Wire at |
| --- | --- | --- | --- | --- |
| Message sent | Soft "whoosh-pop" | Filtered noise burst sweeping up + tiny sine blip at the end; like a paper plane leaving | ~120 ms | `ChatScreen.send` where `streamReply` is invoked (also fires for demo replies) |
| Reply finished streaming | Gentle arrival "ting" | Single sine/triangle note (E6-ish) with 200 ms decay, very quiet — signals "done" when eyes are off-screen | ~250 ms | End of the `streamReply` await in `ChatScreen.send`; **only when the reply actually completed** (not on error, not on stop) |
| Tool call completes | Lab tick | Short glassy tick: high sine ping (2–3 kHz) + 30 ms noise click | ~80 ms | Tool-activity card finalised in `createToolRunner` (`services/tools.ts`) — once per tool round, not per tool, to avoid chains of ticks |
| Error (model/network/permission) | Low soft "thunk" | Dampened sine drop 220→140 Hz, no buzz | ~180 ms | The `catch` toast/error paths in `ChatScreen.send` and tool refusals (e.g. folder-rule refusal) — pair with `notificationAsync(Error)` haptic later |
| Draft approved → agent created | Flask fizz / glass clink | Two-note rising "clink + fizz": glass ping then filtered-noise bubble fizz ~400 ms (Senku's signature) | ~500 ms | `createAgentFromDraft` success path, surfaced via `showToast('<name> created')` in `ChatScreen` (approve handler) |
| Memory/card saved | Paper "stamp" | Soft thud + paper swish: low-passed noise burst with fast decay | ~150 ms | `recordMemory` completion points: `showToast('Saved to …')` in `ChatScreen`, `saveMemoryCard`, and File screen "File saved" |
| Spec updated (`update_agent`) | Pencil tick | Tiny filtered click, deliberately drier than "saved" | ~80 ms | `showToast('Spec updated')` in `ChatScreen` |

### Tier 2 — polish (state changes worth confirming)

| Event | Sound | Character / recipe | Length | Wire at |
| --- | --- | --- | --- | --- |
| File created (manual, Workspace +) | Paper pop | Short noise pop + tiny sine blip | ~100 ms | `WorkspaceScreen.createFile` → `showToast('<path> created')` |
| File renamed | Tag flip | Two micro clicks (like a label flipping) | ~120 ms | `FileScreen` rename success → `showToast('Renamed to …')` |
| File / agent deleted | Fade-down "archive" | Noise sweep down + low sine tail — reads as "put away", not alarm | ~250 ms | `FileScreen` delete, `ChatScreen.confirmDelete` → `showToast('File deleted' / 'Agent deleted')`. **Not** on the confirm dialog itself — silence while deciding |
| Memory cleared | Broom/paper sweep | Band-passed noise sweep, one pass | ~300 ms | `ChatScreen` clear-memory handler → `showToast('Deleted N files')` |
| Download finished | Bubble "bloop" | Sine pitch-bend up 300→600 Hz with quick decay (matches the image-preview card appearing) | ~200 ms | `download_file` completion in `createToolRunner` |
| Compaction finished | Soft chime resolve | Two descending sine notes (fifth → tonic), quiet, no shimmer tail | ~400 ms | `compactNow` → `showToast('Earlier turns summarised')` in `ChatScreen` |
| New session started | Page turn | Filtered noise swish, single direction | ~200 ms | `showToast('New session started')` in `ChatScreen` |
| Connection test OK | Double blip | Two short sine blips rising (screen-reader-friendly success) | ~200 ms | `SettingsScreen` → `showToast('Connection works')` |
| Key / endpoint saved | Click-commit | Single dry click + 90 Hz thip | ~90 ms | `SettingsScreen` save handlers (`Saved · ends in …`, `Endpoint updated`) |
| Settings toggles (writes on/off, theme) | Micro click | 40 ms filtered tick — only because a switch flip is tactile; keep near-inaudible | ~50 ms | Switch handlers in `SettingsScreen` (e.g. writes toggle → `Agents may write…`) |

### Tier 3 — deliberate silence (do not add sound)

| Moment | Why silent |
| --- | --- |
| Tab switches, push/pop transitions, sheet open/close | Navigation noise trains users to mute the app. |
| Typing, dictation, keyboard send key | System keyboard sounds already exist; doubling is chaos. |
| Streaming in progress (per-token) | Any loop/stutter sound fights the model's pace; the whole point of the reply-arrival ting is that during streaming there is *nothing*. |
| Stop button, cancel actions | Silent abort; the reply-arrival ting must **not** fire on stop. |
| Demo-mode replies | Same sounds as live (they are the same UI moment), but that is exactly why the Tier-1 set must stay subtle — demo users hear them most. |
| Delete/confirm dialogs appearing | Sound on a destructive-choice dialog pressures the user; sound only *after* the committed outcome. |

## Companion haptics (wire together with sound)

`expo-haptics` is already a dependency. Recommended pairings, same call sites:

| Moment | Haptic |
| --- | --- |
| Send | `selectionAsync()` — the lightest tick |
| Reply arrived | `notificationAsync(Success)` only if app is backgrounded/foreground-idle; skip while actively watching the stream |
| Saved / created / approved | `impactAsync(Light)` |
| Deleted / cleared | `impactAsync(Medium)` |
| Error / refusal | `notificationAsync(Error)` |
| Toggles | `selectionAsync()` |

## Implementation notes (as built)

- Library: `expo-audio` (SDK 58) — one lazy `createAudioPlayer` per named sound,
  `playsInSilentMode: false`, `interruptionMode: 'mixWithOthers'`, volume 0.75.
  Replay is `seekTo(0)` + `play()`; players live for the app's lifetime.
- Assets: `mobile/assets/sounds/*.wav` (short, mono, 44.1 kHz, 16-bit). Synthesized
  by `mobile/scripts/synthesize-sounds.py` — sine/noise recipes with exponential
  decays, seeded RNG so regeneration is bit-identical. Every asset 8–53 KB,
  normalized to 0.75 peak; player volume 0.75 (≈0.56 peak at the speaker).
- Module: `mobile/src/services/sound.ts` exporting `playSound(name)`, `haptic(kind)`
  and `setSoundEnabled`, backed by `Settings.soundEnabled` (next to the write/confirm
  switches; old snapshots default to on via the seed merge in `normalize`). Call
  sites stay one-liners; the gate lives inside the module.
- Throttle: 1 s minimum gap per sound so multi-round tool loops can't machine-gun.
- Web: the module no-ops on web (`Platform.OS === 'web'` guard) — `ui:test` stays
  silent and unaffected.
- Accessibility: sound is never the only channel — every event above already has a
  visual counterpart (toast, card, or state change). Keep it that way.

## Testing

- Manual pass on device with silent switch on (expect silence) and off (expect ≤150 ms
  punctuation, no clipping at max volume). Logcat proves playback at the fixed gains
  (players loaded, `playing=true`, position advancing); the final listen is still the
  user's 30-second check — tap the Settings toggle on/off, or send a chat message.
- `ui:test` unaffected (web no-op guard) — verified, 15 shots, errors none.
- Add a settings row screenshot to the usual captures when the toggle lands.

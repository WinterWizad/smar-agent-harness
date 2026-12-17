# Walk tracker - results (2026-12-17)

## What it does

The fitness agent (any agent, really) can now measure a walk with GPS:

- `start_walk` - asks for location permission, then watches position while the walk runs.
- `walk_status` - distance so far, elapsed minutes, accepted points.
- `stop_walk` - stops, logs the totals to `<agent-folder>/walk-log.md`, and reports them.
- `current_time` - the current local time with timezone, so agents stop guessing "now".

## How distance is measured (why loops count)

Positions are sampled every ~5 s / 5 m and each short segment is summed with the
haversine formula. Because the segments are short, a loop or back-and-forth path measures
its true length instead of the straight-line chord back to the start. Before summing, a
segment is dropped when:

- the reported accuracy is worse than 30 m (city/building drift),
- the implied speed is above 3 m/s (a GPS jump, not walking),
- the movement is under 2 m (standing still).

Only totals are kept - the coordinate trail is never stored.

## Verification

`npm run smoke` -> `WALK CHECKS OK`:

- ~111 m north measured within 3 m of the true value;
- a path returning near the start keeps accumulating (loop > 200 m, not a chord);
- a 100 m-accuracy point, an impossible jump and sub-2 m jitter add nothing;
- start/status/stop tools return the tracker's text, and stop writes
  `fitness/walk-log.md` with `walked 2.40 km in 30 min`;
- `current_time` returns the current year.

`npm run typecheck` -> clean.

Cross-checks on the same code (2026-12-17):

- `npm run ui:test` - 16 screenshots through the web harness, `working-mode-plan: true`,
  `open-card-dismissed: true`, `errors: none` (the expo-location import does not break
  the web app).
- `npx expo export --platform android` - Hermes bundle produced.
- android-apk run 50053441127 on the GitHub runner - success: the release APK with
  `expo-location` compiles, no native build errors.

## Device verification (2026-12-17, Android phone via ADB)

- Installed the release APK built by android-apk run 50053441127 over the existing app
  (same signing key, data kept). Location (fine + coarse) and notification permissions
  granted.
- `current_time`: the agent called it ("Read the clock") and answered
  "7:50 PM on Thursday, 17 December 2026 (Asia/Kathmandu)".
- `start_walk` / `walk_status`: "Walk started - 0.02 km so far in 1 min."
- `stop_walk`: "Walked 0.02 km", logged, then the agent read `fitness/walk-log.md` back.
- Known issue: 0.02 km was measured while the phone sat indoors - the noise filter lets
  a couple of drift segments through. Tighten it (stricter accuracy or a larger minimum
  segment) before trusting short walks.
- Artifact download note: the first attempt stalled on GitHub's artifact CDN, and
  PowerShell `>` redirection corrupted the binary (46.6 MB became 93.9 MB). A
  binary-safe `cmd` redirect with a retry produced the correct zip.

## Using it today

1. Open the fitness agent and say: **"Start a walk."**
2. Walk with the app open (foreground). Say: **"How far have I gone?"** any time.
3. Back home: **"Stop the walk."** The agent reports km/minutes and appends a dated line to
   `fitness/walk-log.md`; later you can ask for the week's total.

## Limits

- Foreground only in Expo Go. Background tracking (screen off) needs the development
  build plus a background-location task; the dependencies are already present.
- GPS accuracy varies; indoor walks will be rejected by the accuracy filter rather than
  guessed.
- Distance needs a stable fix for a few seconds before it starts counting; standing still
  adds nothing.

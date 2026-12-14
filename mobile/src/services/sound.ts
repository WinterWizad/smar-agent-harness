import { Platform } from 'react-native';
import {
  createAudioPlayer,
  preload,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';

/**
 * Tier-1 UI sounds (see docs/SOUND-EFFECTS.md). Assets are synthesized —
 * regenerate with `py -3 scripts/synthesize-sounds.py`. Zero licensing risk.
 *
 * One lazy player per sound, kept for the app's lifetime (the documented
 * createAudioPlayer pattern for non-component call sites). The audio mode
 * and source preloads are kicked off eagerly at module load so the first
 * blip isn't racing ExoPlayer's async load. Every public function is a
 * safe no-op when sound is off, on web, or if audio fails — a sound must
 * never break the action it confirms. In __DEV__ we log the player state
 * after each play so silent failures are visible in Logcat/Metro logs
 * instead of being swallowed invisibly.
 */
const SOURCES = {
  send: require('../../assets/sounds/send.wav'),
  ting: require('../../assets/sounds/ting.wav'),
  tick: require('../../assets/sounds/tick.wav'),
  error: require('../../assets/sounds/error.wav'),
  created: require('../../assets/sounds/created.wav'),
  saved: require('../../assets/sounds/saved.wav'),
  spec: require('../../assets/sounds/spec.wav'),
  // ── Omnitrix SFX pack (MyInstants) ──────────────────────────────────
  // Licensed-by-the-source meme sounds, kept quiet because they carry a
  // voice/loop rather than a 100 ms punctuation mark.
  'core-ready': require('../../assets/sounds/core-ready.mp3'),
  'omnitrix-ativado': require('../../assets/sounds/omnitrix-ativado.mp3'),
  'quick-transform': require('../../assets/sounds/quick-transform.mp3'),
  'alien-scrolling': require('../../assets/sounds/alien-scrolling.mp3'),
  'scanning-new-dna': require('../../assets/sounds/scanning-new-dna.mp3'),
} as const;

export type SoundName = keyof typeof SOURCES;

// Assets peak around -3 dBFS. A 0.35 gain (-9 dB, ~-12 dBFS peak) was
// inaudible on the 2026-12-14 device pass — the blips are only 60-300 ms, so
// the phone speaker barely registers them. 0.85 keeps the peak near -4 dBFS:
// clearly audible over the UI without clipping or feeling harsh.
const VOLUME = 0.85;

// The Omnitrix pack is mixed down: it is the loudest, longest material in
// the app, so it sits well under the UI blips (see docs/SOUND-EFFECTS.md).
// Every asset in the pack is normalised to about -2 dBFS, so these gains are
// what actually set the loudness at the speaker.
const VOLUMES: Partial<Record<SoundName, number>> = {
  'core-ready': 0.33,
  'omnitrix-ativado': 0.38,
  'quick-transform': 0.27,
  'alien-scrolling': 0.33,
  'scanning-new-dna': 0.36,
};

function volumeFor(name: SoundName): number {
  return VOLUMES[name] ?? VOLUME;
}

const THROTTLE_MS = 1000;
const LOAD_WAIT_MS = 600;

let enabled = true;
const players = new Map<SoundName, AudioPlayer>();
const pendingPlay = new Set<SoundName>();
const lastPlayed = new Map<SoundName, number>();

function devLog(message: string, extra?: unknown): void {
  if (!__DEV__) return;
  // eslint-disable-next-line no-console
  console.log(`[sound] ${message}`, extra ?? '');
}

function initAudioMode(): void {
  if (Platform.OS === 'web') return;
  try {
    // playsInSilentMode: false = the hardware silent/vibrate ringer
    // suppresses playback (Android: suppressed when ringer is silent or
    // vibrate). mixWithOthers = never duck/pause the user's other audio
    // for a 100 ms UI blip.
    void setAudioModeAsync({
      playsInSilentMode: false,
      interruptionMode: 'mixWithOthers',
    }).catch((error) => devLog('setAudioModeAsync failed', String(error)));
  } catch (error) {
    devLog('setAudioModeAsync threw', String(error));
  }
}

// Eagerly configure + preload so the very first sound (e.g. the Settings
// toggle confirmation) doesn't race the native load.
initAudioMode();
if (Platform.OS !== 'web') {
  (Object.values(SOURCES) as number[]).forEach((source) => {
    try {
      void preload(source).catch((error) => devLog('preload failed', String(error)));
    } catch (error) {
      devLog('preload threw', String(error));
    }
  });
}

export function setSoundEnabled(value: boolean): void {
  enabled = value;
  if (value) initAudioMode();
  else {
    // Master-off has to silence everything, including anything mid-playback.
    stopAlienScroll();
    players.forEach((player) => {
      try {
        player.pause();
      } catch {
        // diagnostics only
      }
    });
  }
}

function getPlayer(name: SoundName): AudioPlayer {
  let player = players.get(name);
  if (!player) {
    player = createAudioPlayer(SOURCES[name]);
    player.volume = volumeFor(name);
    players.set(name, player);
    devLog(`${name}: player created`, {
      isLoaded: player.isLoaded,
      duration: player.duration,
      volume: player.volume,
    });
  }
  return player;
}

function playNow(name: SoundName, player: AudioPlayer): void {
  try {
    player.volume = volumeFor(name);
    player.seekTo(0).catch(() => {});
    player.play();
    if (__DEV__) {
      devLog(`${name}: play requested`, {
        isLoaded: player.isLoaded,
        playing: player.playing,
        paused: player.paused,
        duration: player.duration,
        statusError: player.currentStatus?.error ?? null,
      });
      setTimeout(() => {
        try {
          devLog(`${name}: state after 300ms`, {
            playing: player.playing,
            currentTime: player.currentTime,
            isLoaded: player.isLoaded,
            isBuffering: player.isBuffering,
            statusError: player.currentStatus?.error ?? null,
          });
        } catch {
          // diagnostics only
        }
      }, 300);
    }
  } catch (error) {
    devLog(`${name}: play threw`, String(error));
  }
}

export function playSound(name: SoundName): void {
  if (!enabled || Platform.OS === 'web') return;
  const now = Date.now();
  if (now - (lastPlayed.get(name) ?? 0) < THROTTLE_MS) return;
  lastPlayed.set(name, now);
  try {
    const player = getPlayer(name);
    // play() before the asset resolves is normally honoured by ExoPlayer, so
    // request it straight away. Only if the load then completes and the
    // player is still parked at zero do we retry once — replaying on the
    // first status update used to cut the blip short, because that update
    // often lands before playback has actually started.
    playNow(name, player);
    if (player.isLoaded || pendingPlay.has(name)) return;
    pendingPlay.add(name);
    const startedAt = Date.now();
    const subscription = player.addListener('playbackStatusUpdate', (status) => {
      if (!status.isLoaded) return;
      subscription.remove();
      pendingPlay.delete(name);
      if (status.error) {
        devLog(`${name}: load error`, status.error);
        return;
      }
      devLog(`${name}: loaded`, { playing: player.playing, duration: status.duration });
      setTimeout(() => {
        try {
          if (
            Date.now() - startedAt < LOAD_WAIT_MS &&
            !player.playing &&
            player.currentTime === 0
          ) {
            playNow(name, player);
          }
        } catch {
          // diagnostics only
        }
      }, 160);
    });
    setTimeout(() => {
      if (pendingPlay.has(name)) {
        pendingPlay.delete(name);
        subscription.remove();
        devLog(`${name}: load wait timed out`, {
          isLoaded: player.isLoaded,
          isBuffering: player.isBuffering,
          duration: player.duration,
        });
      }
    }, LOAD_WAIT_MS + 400);
  } catch (error) {
    // Intentionally swallowed for users; visible in __DEV__ logs.
    devLog(`${name}: playSound threw`, String(error));
  }
}

/**
 * The "scrolling through aliens" bed: a looping, low-volume texture that runs
 * while the Omnitrix wheel is being spun and stops the moment the hand
 * leaves it. Kept on its own player so it never collides with the one-shot
 * punctuation sounds.
 */
let scrollPlayer: AudioPlayer | null = null;

export function startAlienScroll(): void {
  if (!enabled || Platform.OS === 'web') return;
  try {
    if (!scrollPlayer) {
      scrollPlayer = createAudioPlayer(SOURCES['alien-scrolling']);
      scrollPlayer.loop = true;
    }
    scrollPlayer.volume = volumeFor('alien-scrolling');
    void scrollPlayer.seekTo(0).catch(() => {});
    scrollPlayer.play();
    devLog('alien-scrolling: bed started', {
      isLoaded: scrollPlayer.isLoaded,
      duration: scrollPlayer.duration,
      volume: scrollPlayer.volume,
    });
  } catch (error) {
    devLog('alien-scrolling: bed threw', String(error));
  }
}

export function stopAlienScroll(): void {
  if (!scrollPlayer) return;
  try {
    scrollPlayer.pause();
    devLog('alien-scrolling: bed stopped', { currentTime: scrollPlayer.currentTime });
  } catch (error) {
    devLog('alien-scrolling: stop threw', String(error));
  }
}

export type HapticKind = 'select' | 'light' | 'error';

/** Haptics twin of the sound moments; gated by the same toggle. */
export function haptic(kind: HapticKind): void {
  if (!enabled || Platform.OS === 'web') return;
  try {
    if (kind === 'select') void Haptics.selectionAsync().catch(() => {});
    else if (kind === 'light') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    else void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  } catch {
    // Same rule as playSound: never break the confirmed action.
  }
}

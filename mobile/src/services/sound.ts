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
} as const;

export type SoundName = keyof typeof SOURCES;

// Assets are normalized to 0.75 peak; this gain lands ~0.56 peak at the
// speaker. (The first cut at 0.35 x 0.35 ~= 0.12 was effectively inaudible
// on a phone speaker — verified on device 2026-12-09.)
const VOLUME = 0.75;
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
}

function getPlayer(name: SoundName): AudioPlayer {
  let player = players.get(name);
  if (!player) {
    player = createAudioPlayer(SOURCES[name]);
    player.volume = VOLUME;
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
    player.volume = VOLUME;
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
    if (player.isLoaded) {
      playNow(name, player);
      return;
    }
    // Not loaded yet (first play, or the asset is still resolving):
    // play() anyway — ExoPlayer usually honours play-when-ready — and
    // also arm a one-shot listener so we start as soon as it is ready,
    // unless the load takes so long the moment has passed.
    playNow(name, player);
    if (pendingPlay.has(name)) return;
    pendingPlay.add(name);
    const startedAt = Date.now();
    const subscription = player.addListener('playbackStatusUpdate', (status) => {
      if (!status.isLoaded) return;
      pendingPlay.delete(name);
      subscription.remove();
      if (status.error) {
        devLog(`${name}: load error`, status.error);
      } else if (Date.now() - startedAt < LOAD_WAIT_MS && !player.playing) {
        playNow(name, player);
      } else {
        devLog(`${name}: loaded`, { playing: player.playing, duration: status.duration });
      }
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

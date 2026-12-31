import * as Location from 'expo-location';
import { createWalkAccumulator, type WalkAccumulator } from '../lib/walk';

/**
 * Foreground GPS walk tracking. Points are sampled every few seconds/metres
 * and filtered by `lib/walk.ts`, so loops and zigzags measure correctly.
 * Only the totals are returned; the coordinate trail is never stored.
 */
interface ActiveWalk {
  startedAt: number;
  accumulator: WalkAccumulator;
  subscription: Location.LocationSubscription | null;
}

const WALK_GLOBAL_KEY = '__smarActiveWalk';

function getActive(): ActiveWalk | null {
  return ((globalThis as any)[WALK_GLOBAL_KEY] as ActiveWalk | null | undefined) ?? null;
}

function setActive(next: ActiveWalk | null): void {
  (globalThis as any)[WALK_GLOBAL_KEY] = next;
}

function summaryText(): string {
  const active = getActive();
  if (!active) return 'No walk is running.';
  const minutes = Math.max(1, Math.round((Date.now() - active.startedAt) / 60000));
  return `${(active.accumulator.distanceM / 1000).toFixed(2)} km so far in ${minutes} min (${active.accumulator.accepted} points).`;
}

export function isWalkRunning(): boolean {
  return getActive() !== null;
}

export function walkStatus(): string {
  return summaryText();
}

export async function startWalk(): Promise<string> {
  if (getActive()) return `A walk is already running: ${summaryText()}`;
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Location permission was not granted, so the walk cannot be measured.');
  }
  const accumulator = createWalkAccumulator();
  const onPosition = (position: Location.LocationObject) => {
    accumulator.add({
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy ?? undefined,
      at: position.timestamp,
    });
  };
  let subscription: Location.LocationSubscription | null = null;
  try {
    subscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        distanceInterval: 5,
        timeInterval: 5000,
      },
      onPosition,
    );
  } catch {
    // Fallback when high-accuracy location provider is declined or unavailable.
    subscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        distanceInterval: 5,
        timeInterval: 5000,
      },
      onPosition,
    );
  }
  try {
    const last = await Location.getLastKnownPositionAsync();
    if (last) onPosition(last);
  } catch {
    // Optional seed point only.
  }
  setActive({ startedAt: Date.now(), accumulator, subscription });
  return 'Walk tracking started. Keep the app open while you walk; I measure every few seconds and filter GPS noise.';
}

export async function stopWalk(): Promise<{ km: number; minutes: number; points: number } | null> {
  const active = getActive();
  if (!active) return null;
  active.subscription?.remove();
  const km = active.accumulator.distanceM / 1000;
  const minutes = Math.max(1, Math.round((Date.now() - active.startedAt) / 60000));
  const points = active.accumulator.accepted;
  setActive(null);
  return { km, minutes, points };
}

/**
 * Pure walking-distance math: validate GPS points, filter noise, and sum the
 * haversine distance along the path. Loops and zigzags measure correctly
 * because every short segment is treated as a straight line.
 */

export interface WalkPoint {
  latitude: number;
  longitude: number;
  /** Metres of horizontal accuracy, when the device reports it. */
  accuracy?: number;
  /** Epoch ms; defaults to now. */
  at?: number;
}

/** Earth radius in metres. */
const EARTH_RADIUS_M = 6371008.8;

export function haversineM(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLon = toRad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Points worse than this accuracy are ignored (GPS drift in cities/buildings). */
export const MAX_ACCURACY_M = 30;
/** Implied walking speed above this is a jump, not a step. */
export const MAX_WALK_SPEED_MPS = 3;
/** Movement below this is stationary jitter. */
export const MIN_SEGMENT_M = 2;

export interface WalkAccumulator {
  add(point: WalkPoint): number;
  readonly distanceM: number;
  readonly accepted: number;
  readonly rejected: number;
}

/** Stateful filter + distance sum over a stream of points. */
export function createWalkAccumulator(): WalkAccumulator {
  let last: WalkPoint | null = null;
  let distanceM = 0;
  let accepted = 0;
  let rejected = 0;
  return {
    add(point) {
      const at = point.at ?? Date.now();
      if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
        rejected += 1;
        return distanceM;
      }
      if ((point.accuracy ?? 0) > MAX_ACCURACY_M) {
        rejected += 1;
        return distanceM;
      }
      if (last) {
        const segment = haversineM(last, point);
        const seconds = Math.max(0.001, (at - (last.at ?? at)) / 1000);
        const tooFast = segment / seconds > MAX_WALK_SPEED_MPS;
        // A stationary point still updates the anchor time, so a long pause
        // does not make the next real step look impossibly fast.
        if (tooFast) {
          rejected += 1;
          last = { ...last, at };
          return distanceM;
        }
        if (segment < MIN_SEGMENT_M) {
          last = { ...point, at };
          return distanceM;
        }
        distanceM += segment;
      }
      accepted += 1;
      last = { ...point, at };
      return distanceM;
    },
    get distanceM() {
      return distanceM;
    },
    get accepted() {
      return accepted;
    },
    get rejected() {
      return rejected;
    },
  };
}

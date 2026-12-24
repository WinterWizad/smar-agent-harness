/**
 * Lightweight in-memory widget state per visualId so interactive controls
 * (tabs, checklist ticks, filters) survive scroll unmounts and card reloads.
 */

const MAX_VISUAL_STATE_ENTRIES = 200;
const MAX_VISUAL_STATE_BYTES = 16 * 1024;

const stateMap = new Map<string, Record<string, unknown>>();

function jsonByteLength(value: unknown): number {
  try {
    const text = JSON.stringify(value);
    if (!text) return 0;
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length;
  } catch {
    return Infinity;
  }
}

export function getVisualState(visualId: string): Record<string, unknown> | undefined {
  if (!visualId) return undefined;
  const entry = stateMap.get(visualId);
  if (!entry) return undefined;
  // Refresh LRU order.
  stateMap.delete(visualId);
  stateMap.set(visualId, entry);
  return { ...entry };
}

export function setVisualState(visualId: string, next: unknown): boolean {
  if (!visualId || !next || typeof next !== 'object' || Array.isArray(next)) return false;
  if (jsonByteLength(next) > MAX_VISUAL_STATE_BYTES) return false;
  const copy = JSON.parse(JSON.stringify(next)) as Record<string, unknown>;
  if (stateMap.has(visualId)) {
    stateMap.delete(visualId);
  } else if (stateMap.size >= MAX_VISUAL_STATE_ENTRIES) {
    const oldest = stateMap.keys().next().value;
    if (oldest !== undefined) stateMap.delete(oldest);
  }
  stateMap.set(visualId, copy);
  return true;
}

export function clearVisualState(visualId?: string): void {
  if (visualId) {
    stateMap.delete(visualId);
  } else {
    stateMap.clear();
  }
}

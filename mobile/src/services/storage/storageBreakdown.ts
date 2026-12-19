/**
 * Storage breakdown on the Power side.
 *
 * The engine reports the sizes of its own areas plus reserved/budget bytes;
 * Power adds its own browser profile and Workspace separately. Computation is
 * asynchronous and cached (createBreakdownCache), so the Settings screen never
 * walks directories on the UI thread.
 */
import type { Validation } from '../terminal/contract';

export const ENGINE_STORAGE_AREAS = [
  'base',
  'packs',
  'home',
  'caches',
  'logs',
  'audit',
  'inbox',
  'outbox',
  'downloads',
] as const;
export type EngineStorageArea = (typeof ENGINE_STORAGE_AREAS)[number];

export interface StorageAreaUsage {
  area: EngineStorageArea;
  bytes: number;
}

export interface StorageSnapshot {
  areas: StorageAreaUsage[];
  reservedBytes: number;
  budgetBytes: number;
}

export interface PowerStorage {
  workspaceBytes: number;
  browserProfileBytes: number;
}

export interface StorageRow {
  area: string;
  label: string;
  bytes: number;
  sizeLabel: string;
  share: number;
}

export interface StorageView {
  engineRows: StorageRow[];
  powerRows: StorageRow[];
  usedBytes: number;
  reservedBytes: number;
  budgetBytes: number;
  ratio: number;
  level: 'ok' | 'warning' | 'critical';
  label: string;
}

const LABELS: Record<EngineStorageArea, string> = {
  base: 'Linux environment',
  packs: 'Packs',
  home: 'Home files',
  caches: 'Caches',
  logs: 'Logs',
  audit: 'Audit',
  inbox: 'Inbox',
  outbox: 'Outbox',
  downloads: 'Downloads and temp',
};

const MAX_AREAS = ENGINE_STORAGE_AREAS.length;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function byteCount(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || !Number.isSafeInteger(number)) return null;
  return number;
}

/** Validates the engine's storage payload as a whole. */
export function validateStorageSnapshot(raw: unknown): Validation<StorageSnapshot> {
  if (!isObject(raw)) return { ok: false, error: 'The storage report is not an object.' };
  if (!Array.isArray(raw.areas)) return { ok: false, error: 'areas must be an array.' };
  if (raw.areas.length > MAX_AREAS) return { ok: false, error: 'Too many storage areas.' };
  const areas: StorageAreaUsage[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  raw.areas.forEach((item: unknown, index: number) => {
    if (!isObject(item)) {
      errors.push(`Area ${index + 1} is not an object.`);
      return;
    }
    const area = ENGINE_STORAGE_AREAS.find((candidate) => candidate === item.area);
    if (!area) {
      errors.push(`Area ${index + 1} has an unknown name.`);
      return;
    }
    if (seen.has(area)) {
      errors.push(`Area "${area}" is listed twice.`);
      return;
    }
    const bytes = byteCount(item.bytes);
    if (bytes === null) {
      errors.push(`Area "${area}" has an invalid size.`);
      return;
    }
    seen.add(area);
    areas.push({ area, bytes });
  });
  if (errors.length) return { ok: false, error: errors.join(' ') };
  const reservedBytes = byteCount(raw.reservedBytes ?? 0);
  const budgetBytes = byteCount(raw.budgetBytes ?? 0);
  if (reservedBytes === null || budgetBytes === null) {
    return { ok: false, error: 'The storage report has invalid totals.' };
  }
  return { ok: true, value: { areas, reservedBytes, budgetBytes } };
}

export function formatStorageBytes(bytes: number): string {
  const value = Math.max(0, Math.floor(Number(bytes) || 0));
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

export function buildStorageView(snapshot: StorageSnapshot, power: PowerStorage): StorageView {
  const usedBytes = snapshot.areas.reduce((sum, area) => sum + area.bytes, 0) + snapshot.reservedBytes;
  const share = (bytes: number) => (usedBytes > 0 ? bytes / usedBytes : 0);
  const engineRows: StorageRow[] = snapshot.areas.map((area) => ({
    area: area.area,
    label: LABELS[area.area],
    bytes: area.bytes,
    sizeLabel: formatStorageBytes(area.bytes),
    share: share(area.bytes),
  }));
  if (snapshot.reservedBytes > 0) {
    engineRows.push({
      area: 'reservations',
      label: 'Reserved',
      bytes: snapshot.reservedBytes,
      sizeLabel: formatStorageBytes(snapshot.reservedBytes),
      share: share(snapshot.reservedBytes),
    });
  }
  const powerRows: StorageRow[] = [
    { area: 'workspace', label: 'SMAR Workspace', bytes: power.workspaceBytes, sizeLabel: formatStorageBytes(power.workspaceBytes), share: 0 },
    { area: 'browser-profile', label: 'Browser profile', bytes: power.browserProfileBytes, sizeLabel: formatStorageBytes(power.browserProfileBytes), share: 0 },
  ];
  const ratio = snapshot.budgetBytes > 0 ? Math.min(1, usedBytes / snapshot.budgetBytes) : 0;
  const level = ratio >= 0.9 ? 'critical' : ratio >= 0.75 ? 'warning' : 'ok';
  return {
    engineRows,
    powerRows,
    usedBytes,
    reservedBytes: snapshot.reservedBytes,
    budgetBytes: snapshot.budgetBytes,
    ratio,
    level,
    label: `${formatStorageBytes(usedBytes)} of ${formatStorageBytes(snapshot.budgetBytes)}`,
  };
}

export interface BreakdownCache {
  peek(now: number): StorageView | undefined;
  /** Returns cached data, joins an in-flight load, or starts one. */
  load(loader: () => Promise<StorageView>, now: number): Promise<StorageView>;
  invalidate(): void;
}

export function createBreakdownCache(ttlMs = 30_000): BreakdownCache {
  let cached: { view: StorageView; at: number } | undefined;
  let inFlight: Promise<StorageView> | undefined;
  return {
    peek(now) {
      return cached && now - cached.at < ttlMs ? cached.view : undefined;
    },
    load(loader, now) {
      const fresh = cached && now - cached.at < ttlMs ? cached.view : undefined;
      if (fresh) return Promise.resolve(fresh);
      if (inFlight) return inFlight;
      const pending = loader()
        .then((view) => {
          cached = { view, at: now };
          return view;
        })
        .finally(() => {
          inFlight = undefined;
        });
      inFlight = pending;
      return pending;
    },
    invalidate() {
      cached = undefined;
    },
  };
}

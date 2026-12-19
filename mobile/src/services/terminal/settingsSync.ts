/**
 * Settings sync between this app and the engine mirror (state/engine.json).
 *
 * Power owns the user-facing settings; the engine mirrors the subset it needs.
 * This module maps the local settings to the mirror shape, validates what the
 * engine reports, and derives the diff/pending update the Settings screen shows.
 */
import type { Settings } from '../../types';
import type { Validation } from './contract';
import { LIMITS } from './protocol';

export interface EngineSettings {
  terminalEnabled: boolean;
  browserAutomation: boolean;
  maxSessions: number;
  storageBudgetBytes: number;
}

export interface EngineRootfsRef {
  version: string;
  schema: number;
  path: string;
}

export interface SettingsSnapshot {
  epoch: string;
  protocolVersion: number;
  engineVersion?: string;
  rootfs?: EngineRootfsRef;
  settings: EngineSettings;
  updatedAt: number;
}

export type SettingsUpdateArgs = Partial<EngineSettings>;

export type LocalTerminalSettings = Pick<
  Settings,
  'terminalEnabled' | 'terminalBrowserAutomation' | 'terminalMaxSessions' | 'terminalStorageBudgetMB'
>;

// Mirrors the engine mirror's bounds.
export const MIN_STORAGE_BYTES = 256 * 1024 * 1024;
export const MAX_STORAGE_BYTES = 8 * 1024 * 1024 * 1024;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clean(value: unknown, max: number): string | null {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

function integer(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isInteger(number) || !Number.isSafeInteger(number)) return null;
  return number;
}

function bounded(value: unknown, min: number, max: number): number | null {
  const number = integer(value);
  if (number === null || number < min || number > max) return null;
  return number;
}

function engineSettings(raw: unknown): EngineSettings | null {
  if (!isObject(raw)) return null;
  const maxSessions = bounded(raw.maxSessions, 1, LIMITS.maxSessions);
  const storageBudgetBytes = bounded(raw.storageBudgetBytes, MIN_STORAGE_BYTES, MAX_STORAGE_BYTES);
  if (maxSessions === null || storageBudgetBytes === null) return null;
  if (typeof raw.terminalEnabled !== 'boolean' || typeof raw.browserAutomation !== 'boolean') return null;
  return {
    terminalEnabled: raw.terminalEnabled,
    browserAutomation: raw.browserAutomation,
    maxSessions,
    storageBudgetBytes,
  };
}

/** Validates one `settings.get/update` result before it is used. */
export function validateSettingsSnapshot(raw: unknown): Validation<SettingsSnapshot> {
  if (!isObject(raw)) return { ok: false, error: 'The settings snapshot is not an object.' };
  const epoch = clean(raw.epoch, 128);
  if (!epoch) return { ok: false, error: 'The settings snapshot has no valid epoch.' };
  const protocolVersion = integer(raw.protocolVersion);
  if (protocolVersion === null || protocolVersion < 0) {
    return { ok: false, error: 'The settings snapshot has no valid protocol version.' };
  }
  const settings = engineSettings(raw.settings);
  if (!settings) return { ok: false, error: 'The settings snapshot has invalid settings.' };
  const updatedAt = integer(raw.updatedAt);
  if (updatedAt === null || updatedAt <= 0) return { ok: false, error: 'The settings snapshot has no timestamp.' };

  let rootfs: EngineRootfsRef | undefined;
  if (raw.rootfs !== undefined) {
    if (!isObject(raw.rootfs)) return { ok: false, error: 'The rootfs pointer is invalid.' };
    const version = clean(raw.rootfs.version, 64);
    const path = clean(raw.rootfs.path, 1024);
    const schema = integer(raw.rootfs.schema);
    if (!version || !path || schema === null || schema < 0) {
      return { ok: false, error: 'The rootfs pointer is invalid.' };
    }
    rootfs = { version, schema, path };
  }
  const engineVersion = clean(raw.engineVersion, 128) ?? undefined;
  return {
    ok: true,
    value: {
      epoch,
      protocolVersion,
      ...(engineVersion ? { engineVersion } : {}),
      ...(rootfs ? { rootfs } : {}),
      settings,
      updatedAt,
    },
  };
}

/** Validates a partial update before sending it. */
export function validateSettingsUpdate(raw: unknown): Validation<SettingsUpdateArgs> {
  if (!isObject(raw)) return { ok: false, error: 'The update is not an object.' };
  const update: SettingsUpdateArgs = {};
  if (raw.terminalEnabled !== undefined) {
    if (typeof raw.terminalEnabled !== 'boolean') return { ok: false, error: 'terminalEnabled must be a boolean.' };
    update.terminalEnabled = raw.terminalEnabled;
  }
  if (raw.browserAutomation !== undefined) {
    if (typeof raw.browserAutomation !== 'boolean') return { ok: false, error: 'browserAutomation must be a boolean.' };
    update.browserAutomation = raw.browserAutomation;
  }
  if (raw.maxSessions !== undefined) {
    const value = bounded(raw.maxSessions, 1, LIMITS.maxSessions);
    if (value === null) return { ok: false, error: `maxSessions must be 1-${LIMITS.maxSessions}.` };
    update.maxSessions = value;
  }
  if (raw.storageBudgetBytes !== undefined) {
    const value = bounded(raw.storageBudgetBytes, MIN_STORAGE_BYTES, MAX_STORAGE_BYTES);
    if (value === null) return { ok: false, error: 'storageBudgetBytes is out of range.' };
    update.storageBudgetBytes = value;
  }
  return { ok: true, value: update };
}

export function engineSettingsFromLocal(local: LocalTerminalSettings): EngineSettings {
  const mb = Math.max(0, Math.round(Number(local.terminalStorageBudgetMB) || 0));
  return {
    terminalEnabled: local.terminalEnabled === true,
    browserAutomation: local.terminalBrowserAutomation === true,
    maxSessions: Math.min(LIMITS.maxSessions, Math.max(1, Math.round(Number(local.terminalMaxSessions) || 1))),
    storageBudgetBytes: Math.min(MAX_STORAGE_BYTES, Math.max(MIN_STORAGE_BYTES, mb * 1024 * 1024)),
  };
}

function formatBytes(bytes: number): string {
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

const ROW_META: Array<{ key: keyof EngineSettings; label: string }> = [
  { key: 'terminalEnabled', label: 'Terminal enabled' },
  { key: 'browserAutomation', label: 'Browser automation' },
  { key: 'maxSessions', label: 'Max sessions' },
  { key: 'storageBudgetBytes', label: 'Storage budget' },
];

function formatValue(key: keyof EngineSettings, value: EngineSettings[keyof EngineSettings]): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (key === 'storageBudgetBytes') return formatBytes(Number(value));
  return String(value);
}

export interface SettingsDiffRow {
  key: keyof EngineSettings;
  label: string;
  local: string;
  engine: string;
  same: boolean;
}

export interface SettingsSyncView {
  rows: SettingsDiffRow[];
  pending: boolean;
  changes: SettingsUpdateArgs;
  level: 'ok' | 'warning';
  summary: string;
}

/** What the Settings screen shows: local vs mirrored values and the update. */
export function buildSettingsSync(local: EngineSettings, engine: EngineSettings): SettingsSyncView {
  const changes: SettingsUpdateArgs = {};
  const rows = ROW_META.map(({ key, label }) => {
    const same = local[key] === engine[key];
    if (!same) (changes as Record<string, unknown>)[key] = local[key];
    return {
      key,
      label,
      local: formatValue(key, local[key]),
      engine: formatValue(key, engine[key]),
      same,
    };
  });
  const pending = rows.some((row) => !row.same);
  return {
    rows,
    pending,
    changes,
    level: pending ? 'warning' : 'ok',
    summary: pending ? `${rows.filter((row) => !row.same).length} setting(s) differ from the engine.` : 'The engine matches this app.',
  };
}

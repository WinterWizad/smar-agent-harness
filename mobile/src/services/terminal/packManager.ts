/**
 * Pack manager on the Power side: the wire shapes the engine returns, their
 * validation, and the pure view-model the settings screen renders.
 *
 * States mirror the engine's PackInstallState plus `not-installed` for a pack
 * that the catalog knows but the journal has no record of.
 */
import type { Validation } from './contract';

export const PACK_STATES = [
  'not-installed',
  'planned',
  'reserved',
  'downloading',
  'verifying',
  'extracting',
  'registering',
  'installed',
  'broken',
  'removing',
  'removed',
  'failed',
] as const;
export type PackState = (typeof PACK_STATES)[number];

export interface PackSummary {
  packId: string;
  version?: string;
  state: PackState;
  downloadBytes: number;
  installedBytes: number;
  available: boolean;
  error?: string;
}

export const PACK_JOB_STATES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const;
export type PackJobState = (typeof PACK_JOB_STATES)[number];
export type PackJobKind = 'install' | 'remove';

/** A queued/finished pack operation. Install returns one immediately. */
export interface PackJobResult {
  jobId: string;
  packId: string;
  kind?: PackJobKind;
  state: PackJobState;
  message?: string;
  packState?: PackState;
}

export interface PackCancelArgs {
  jobId: string;
}

export interface PackCancelResult {
  jobId: string;
  cancelled: boolean;
}

export interface PackCatalogStatus {
  configured: boolean;
  /** Catalog file name or feed the engine loaded it from. */
  source: string;
  /** Pinned SHA-256 from verified release metadata. */
  pinnedSha256?: string;
  packCount: number;
  error?: string;
}

export interface PackListResult {
  packs: PackSummary[];
  installedBytes: number;
  reservedBytes: number;
  budgetBytes: number;
  jobs?: PackJobResult[];
  catalog?: PackCatalogStatus;
}

export interface PackActionArgs {
  packId: string;
  /** Approval the engine consumes before a removal. */
  approvalId?: string;
}

const PACK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_PACKS = 64;
const MAX_ERROR = 200;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function byteCount(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || !Number.isSafeInteger(number)) return null;
  return number;
}

function packState(value: unknown): PackState | null {
  return PACK_STATES.find((candidate) => candidate === value) ?? null;
}

/** Validates one `pack.list` result. */
export function validatePackList(raw: unknown): Validation<PackListResult> {
  if (!isObject(raw)) return { ok: false, error: 'The pack list is not an object.' };
  if (!Array.isArray(raw.packs)) return { ok: false, error: 'packs must be an array.' };
  if (raw.packs.length > MAX_PACKS) return { ok: false, error: `Too many packs (max ${MAX_PACKS}).` };

  const errors: string[] = [];
  const packs: PackSummary[] = [];
  const seen = new Set<string>();
  raw.packs.forEach((item: unknown, index: number) => {
    if (!isObject(item)) {
      errors.push(`Pack ${index + 1} is not an object.`);
      return;
    }
    const packId = String(item.packId ?? '').trim();
    if (!PACK_ID.test(packId)) errors.push(`Pack ${index + 1} has an invalid id.`);
    else if (seen.has(packId)) errors.push(`Pack "${packId}" is listed twice.`);
    seen.add(packId);
    const state = packState(item.state);
    if (!state) errors.push(`Pack "${packId}" has an invalid state.`);
    const downloadBytes = byteCount(item.downloadBytes ?? 0);
    const installedBytes = byteCount(item.installedBytes ?? 0);
    if (downloadBytes === null || installedBytes === null) errors.push(`Pack "${packId}" has invalid sizes.`);
    const version = String(item.version ?? '').trim();
    const error = String(item.error ?? '').trim().slice(0, MAX_ERROR);
    if (PACK_ID.test(packId) && state && downloadBytes !== null && installedBytes !== null) {
      packs.push({
        packId,
        state,
        downloadBytes,
        installedBytes,
        available: item.available === true,
        ...(version ? { version } : {}),
        ...(error ? { error } : {}),
      });
    }
  });
  if (errors.length) return { ok: false, error: errors.join(' ') };

  const installedBytes = byteCount(raw.installedBytes ?? 0);
  const reservedBytes = byteCount(raw.reservedBytes ?? 0);
  const budgetBytes = byteCount(raw.budgetBytes ?? 0);
  if (installedBytes === null || reservedBytes === null || budgetBytes === null) {
    return { ok: false, error: 'The pack list has invalid storage totals.' };
  }
  const jobs: PackJobResult[] = [];
  if (raw.jobs !== undefined) {
    if (!Array.isArray(raw.jobs)) return { ok: false, error: 'jobs must be an array.' };
    for (const item of raw.jobs) {
      const job = validatePackJob(item);
      if (!job.ok) return job;
      jobs.push(job.value);
    }
  }
  let catalog: PackCatalogStatus | undefined;
  if (raw.catalog !== undefined) {
    if (!isObject(raw.catalog)) return { ok: false, error: 'catalog must be an object.' };
    const source = String(raw.catalog.source ?? '').trim();
    if (!source || source.length > 128 || /[\u0000-\u001f\u007f]/.test(source)) {
      return { ok: false, error: 'The catalog source is invalid.' };
    }
    const packCount = byteCount(raw.catalog.packCount ?? 0);
    if (packCount === null || packCount > MAX_PACKS) {
      return { ok: false, error: 'The catalog pack count is invalid.' };
    }
    let pinnedSha256: string | undefined;
    if (raw.catalog.pinnedSha256 !== undefined) {
      pinnedSha256 = String(raw.catalog.pinnedSha256).trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(pinnedSha256)) {
        return { ok: false, error: 'The catalog pinned hash is invalid.' };
      }
    }
    const catalogError = String(raw.catalog.error ?? '').trim().slice(0, MAX_ERROR);
    catalog = {
      configured: raw.catalog.configured === true,
      source,
      packCount,
      ...(pinnedSha256 ? { pinnedSha256 } : {}),
      ...(catalogError ? { error: catalogError } : {}),
    };
  }
  return {
    ok: true,
    value: {
      packs,
      installedBytes,
      reservedBytes,
      budgetBytes,
      ...(raw.jobs !== undefined ? { jobs } : {}),
      ...(catalog ? { catalog } : {}),
    },
  };
}

/** Validates one pack job returned by install/remove/list. */
export function validatePackJob(raw: unknown): Validation<PackJobResult> {
  if (!isObject(raw)) return { ok: false, error: 'The pack job is not an object.' };
  const jobId = String(raw.jobId ?? '').trim();
  if (!jobId || jobId.length > 128 || /[\u0000-\u001f\u007f]/.test(jobId)) {
    return { ok: false, error: 'The pack job has no valid jobId.' };
  }
  const packId = String(raw.packId ?? '').trim();
  if (!PACK_ID.test(packId)) return { ok: false, error: 'The pack job has an invalid packId.' };
  const state = PACK_JOB_STATES.find((candidate) => candidate === raw.state);
  if (!state) return { ok: false, error: 'The pack job has an invalid state.' };
  const kind = raw.kind === 'install' || raw.kind === 'remove' ? raw.kind : undefined;
  const jobPackState = raw.packState === undefined ? undefined : packState(raw.packState);
  if (raw.packState !== undefined && !jobPackState) return { ok: false, error: 'The pack job has an invalid packState.' };
  const message = String(raw.message ?? '').trim().slice(0, MAX_ERROR);
  return {
    ok: true,
    value: {
      jobId,
      packId,
      state,
      ...(kind ? { kind } : {}),
      ...(jobPackState ? { packState: jobPackState } : {}),
      ...(message ? { message } : {}),
    },
  };
}



export type PackTone = 'ok' | 'info' | 'warning' | 'error';

export interface PackRow {
  packId: string;
  version?: string;
  state: PackState;
  tone: PackTone;
  stateLabel: string;
  sizeLabel: string;
  canInstall: boolean;
  canRemove: boolean;
  busy: boolean;
  detail?: string;
}

export interface PackCatalogView {
  configured: boolean;
  source: string;
  packCount: number;
  hashShort?: string;
  tone: PackTone;
  label: string;
  detail?: string;
}

export interface PackManagerView {
  rows: PackRow[];
  storage: {
    usedBytes: number;
    budgetBytes: number;
    ratio: number;
    level: 'ok' | 'warning' | 'critical';
    label: string;
  };
  /** Null when the engine did not report catalog status. */
  catalog: PackCatalogView | null;
  installable: string[];
  removable: string[];
  busy: boolean;
  activeJobs: PackJobResult[];
}

const LABELS: Record<PackState, string> = {
  'not-installed': 'Not installed',
  planned: 'Planned',
  reserved: 'Reserved',
  downloading: 'Downloading',
  verifying: 'Verifying',
  extracting: 'Extracting',
  registering: 'Registering',
  installed: 'Installed',
  broken: 'Broken',
  removing: 'Removing',
  removed: 'Removed',
  failed: 'Failed',
};

const TONES: Record<PackState, PackTone> = {
  'not-installed': 'info',
  planned: 'info',
  reserved: 'info',
  downloading: 'info',
  verifying: 'info',
  extracting: 'info',
  registering: 'info',
  installed: 'ok',
  broken: 'error',
  removing: 'warning',
  removed: 'info',
  failed: 'error',
};

const BUSY = new Set<PackState>(['planned', 'reserved', 'downloading', 'verifying', 'extracting', 'registering', 'removing']);
const INSTALLABLE = new Set<PackState>(['not-installed', 'failed', 'removed']);
const REMOVABLE = new Set<PackState>(['installed', 'broken']);

export function formatPackBytes(bytes: number): string {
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

/** Turns a validated list into rows, storage level and the allowed actions. */
export function derivePackManager(list: PackListResult): PackManagerView {
  const rows: PackRow[] = list.packs.map((pack) => ({
    packId: pack.packId,
    ...(pack.version ? { version: pack.version } : {}),
    state: pack.state,
    tone: TONES[pack.state],
    stateLabel: LABELS[pack.state],
    sizeLabel: formatPackBytes(pack.installedBytes),
    canInstall: pack.available && INSTALLABLE.has(pack.state),
    canRemove: REMOVABLE.has(pack.state),
    busy: BUSY.has(pack.state),
    ...(pack.error ? { detail: pack.error } : {}),
  }));
  const ratio = list.budgetBytes > 0 ? Math.min(1, list.installedBytes / list.budgetBytes) : 0;
  const level = ratio >= 0.9 ? 'critical' : ratio >= 0.75 ? 'warning' : 'ok';
  const catalogInfo = list.catalog;
  const catalog: PackCatalogView | null = catalogInfo
    ? {
        configured: catalogInfo.configured,
        source: catalogInfo.source,
        packCount: catalogInfo.packCount,
        ...(catalogInfo.pinnedSha256 ? { hashShort: catalogInfo.pinnedSha256.slice(0, 12) } : {}),
        tone: catalogInfo.configured ? 'ok' : catalogInfo.error ? 'error' : 'warning',
        label: catalogInfo.configured
          ? `${catalogInfo.packCount} pack${catalogInfo.packCount === 1 ? '' : 's'} in the signed catalog`
          : 'Signed catalog not installed',
        ...(catalogInfo.error ? { detail: catalogInfo.error } : {}),
      }
    : null;
  return {
    rows,
    storage: {
      usedBytes: list.installedBytes,
      budgetBytes: list.budgetBytes,
      ratio,
      level,
      label: `${formatPackBytes(list.installedBytes)} of ${formatPackBytes(list.budgetBytes)}`,
    },
    catalog,
    installable: rows.filter((row) => row.canInstall).map((row) => row.packId),
    removable: rows.filter((row) => row.canRemove).map((row) => row.packId),
    busy: rows.some((row) => row.busy),
    activeJobs: (list.jobs ?? []).filter((job) => job.state === 'queued' || job.state === 'running'),
  };
}

/** Engine job list plus the last action's job, without duplicating it. */
export function mergePackJobs(jobs: PackJobResult[], last: PackJobResult | null): PackJobResult[] {
  if (!last) return jobs;
  return jobs.some((job) => job.jobId === last.jobId) ? jobs : [...jobs, last];
}

/** What to show for a pack job (queued, running, done, failed, cancelled). */
export function describePackJob(job: PackJobResult): { tone: PackTone; message: string; terminal: boolean } {
  const terminal = job.state === 'done' || job.state === 'failed' || job.state === 'cancelled';
  switch (job.state) {
    case 'done':
      return { tone: 'ok', message: `${job.packId}: ${job.packState ?? 'done'}.`, terminal };
    case 'failed':
      return { tone: 'error', message: `${job.packId}: ${job.message ?? 'failed'}.`, terminal };
    case 'cancelled':
      return { tone: 'warning', message: `${job.packId}: cancelled.`, terminal };
    case 'running':
      return { tone: 'info', message: `${job.packId}: working…`, terminal };
    default:
      return { tone: 'info', message: `${job.packId}: queued.`, terminal };
  }
}

/** Removal needs explicit confirmation: it deletes the pack's files. */
export function removalPrompt(packId: string): string {
  return `Remove ${packId}? Its files under /opt/smar/${packId} will be deleted.`;
}

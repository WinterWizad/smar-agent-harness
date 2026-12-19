/**
 * Browser download staging.
 *
 * The WebView runtime stages downloads; only a verified, hashed completion may
 * be imported. This module is the UI side of that rule:
 *
 *  - the staging view lists every record with what can be imported/discarded;
 *  - a selection is only ever made of completed downloads;
 *  - prepareDownloadSend re-reads and hashes the selected bytes, prepares the
 *    exact file set, and returns the hash-bound approval target. Nothing is
 *    written until the user approves and the caller imports the batch.
 */
import type { Validation } from '../terminal/contract';
import type { DownloadRecord } from './controller';
import type { DownloadEntry, DownloadMode } from './browserDownloads';
import {
  downloadApprovalTarget,
  prepareDownloads,
  verifyDownloads,
} from './browserDownloads';
import { formatStorageBytes } from '../storage/storageBreakdown';

export type DownloadStageTone = 'ok' | 'info' | 'warning' | 'error';

export interface StagedDownloadRow {
  id: string;
  name: string;
  status: DownloadRecord['status'];
  statusLabel: string;
  sizeLabel: string;
  tone: DownloadStageTone;
  canImport: boolean;
  canDiscard: boolean;
  selected: boolean;
  reason?: string;
}

export interface DownloadStagingView {
  rows: StagedDownloadRow[];
  selectedIds: string[];
  importable: string[];
  stagedBytes: number;
  completedBytes: number;
  level: 'ok' | 'warning';
  summary: string;
  canSend: boolean;
  sendLabel: string;
  inboxLabel: string;
  empty?: string;
}

const LABELS: Record<DownloadRecord['status'], string> = {
  downloading: 'Downloading',
  completed: 'Ready to import',
  failed: 'Failed',
  imported: 'Imported',
  discarded: 'Discarded',
};

const TONES: Record<DownloadRecord['status'], DownloadStageTone> = {
  downloading: 'info',
  completed: 'ok',
  failed: 'error',
  imported: 'ok',
  discarded: 'info',
};

/** Button label for a send mode; the count is the selected file set. */
export function sendLabel(mode: DownloadMode, count: number): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return mode === 'inbox' ? 'Send to terminal' : 'Import';
  const files = `${n} file${n === 1 ? '' : 's'}`;
  return mode === 'inbox' ? `Send ${files} to terminal` : `Import ${files}`;
}

export function deriveDownloadStaging(
  records: DownloadRecord[],
  selected: Iterable<string> = [],
): DownloadStagingView {
  const chosen = new Set(selected);
  const rows: StagedDownloadRow[] = records.map((record) => {
    const canImport = record.status === 'completed';
    return {
      id: record.id,
      name: record.finalName ?? record.name,
      status: record.status,
      statusLabel: LABELS[record.status],
      sizeLabel: formatStorageBytes(record.bytes),
      tone: TONES[record.status],
      canImport,
      canDiscard: record.status !== 'imported' && record.status !== 'discarded',
      selected: canImport && chosen.has(record.id),
      ...(record.reason ? { reason: record.reason } : {}),
    };
  });
  const selectedIds = rows.filter((row) => row.selected).map((row) => row.id);
  const importable = rows.filter((row) => row.canImport).map((row) => row.id);
  const stagedBytes = records
    .filter((record) => record.status === 'downloading' || record.status === 'completed')
    .reduce((sum, record) => sum + Math.max(0, record.bytes), 0);
  const completedBytes = records
    .filter((record) => record.status === 'completed')
    .reduce((sum, record) => sum + Math.max(0, record.bytes), 0);
  return {
    rows,
    selectedIds,
    importable,
    stagedBytes,
    completedBytes,
    level: records.some((record) => record.status === 'failed') ? 'warning' : 'ok',
    summary: records.length
      ? `${records.length} download${records.length === 1 ? '' : 's'} · ${formatStorageBytes(stagedBytes)} staged · ${
          importable.length
        } ready`
      : 'No downloads yet.',
    canSend: selectedIds.length > 0,
    sendLabel: sendLabel('import', selectedIds.length),
    inboxLabel: sendLabel('inbox', selectedIds.length),
    ...(records.length ? {} : { empty: 'Files you download in the browser are staged here.' }),
  };
}

export interface DownloadSendPlan {
  batchId: string;
  mode: DownloadMode;
  entries: DownloadEntry[];
  totalBytes: number;
  skipped: string[];
  /** Hash-bound approval target for exactly these files. */
  targetHash: string;
}

const BATCH_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Verifies, prepares and binds the selection. Returns the approval target; the
 * caller requests/decides the approval and then builds the batch with
 * buildDownloadBatch.
 */
export async function prepareDownloadSend(input: {
  records: DownloadRecord[];
  selected: string[];
  batchId: string;
  mode?: DownloadMode;
  read(id: string): Promise<Uint8Array | null>;
  sha256(bytes: Uint8Array): Promise<string> | string;
}): Promise<Validation<DownloadSendPlan>> {
  const batchId = String(input.batchId ?? '').trim();
  if (!BATCH_ID.test(batchId)) return { ok: false, error: 'The download batch id is unsafe.' };
  const wanted = new Set(input.selected);
  const records = input.records.filter((record) => wanted.has(record.id));
  if (!records.length) return { ok: false, error: 'Select at least one completed download.' };
  const checks = await verifyDownloads(records, input.read, input.sha256);
  const prepared = prepareDownloads(checks);
  if (!prepared.ok) return { ok: false, error: prepared.error };
  const mode = input.mode ?? 'import';
  return {
    ok: true,
    value: {
      batchId,
      mode,
      entries: prepared.entries,
      totalBytes: prepared.totalBytes,
      skipped: prepared.skipped,
      targetHash: downloadApprovalTarget(mode, batchId, prepared.entries),
    },
  };
}

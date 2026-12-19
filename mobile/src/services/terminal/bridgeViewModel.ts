/**
 * Bridge view-model: what the Workspace <-> Terminal UI shows.
 *
 * Pure helpers over the bridge manifest, the outbox listing and the import
 * result. The screens render these rows; they do not re-implement the rules.
 */
import { LIMITS } from './protocol';
import { safeEntryName, validateManifest, type ManifestFile } from './bridgeManifest';
import type { ImportBatchResult, ImportStatus } from './importFlow';
import type { InboxFile, OutboxBatch } from './client';

export type Tone = 'ok' | 'info' | 'warning' | 'error';

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

export interface SendFileSummary {
  name: string;
  mime: string;
  bytes: number;
  source: 'text' | 'binary';
}

export interface SendSummary {
  ok: boolean;
  files: SendFileSummary[];
  totalBytes: number;
  errors: string[];
}

/** Validate and size a selection before it is staged into the inbox. */
export function describeSend(files: InboxFile[]): SendSummary {
  const errors: string[] = [];
  const summary: SendFileSummary[] = [];
  let totalBytes = 0;
  if (!files.length) errors.push('Pick at least one file.');
  if (files.length > LIMITS.batchMaxFiles) errors.push(`At most ${LIMITS.batchMaxFiles} files per batch.`);
  for (const file of files) {
    const name = safeEntryName(file.name);
    if (!name) {
      errors.push(`"${String(file.name ?? '')}" is not a safe file name.`);
      continue;
    }
    const hasText = file.text !== undefined;
    const hasBytes = file.bytes !== undefined;
    if (hasText === hasBytes) {
      errors.push(`"${name}" must have exactly one of text or bytes.`);
      continue;
    }
    const bytes = hasBytes ? (file.bytes as Uint8Array).length : utf8Length(file.text ?? '');
    const mime = String(file.mime ?? '').trim() || (hasBytes ? 'application/octet-stream' : 'text/plain');
    totalBytes += bytes;
    summary.push({ name, mime, bytes, source: hasBytes ? 'binary' : 'text' });
  }
  if (totalBytes > LIMITS.batchMaxBytes) {
    errors.push(`Selection is too large (${Math.round(totalBytes / (1024 * 1024))} MB; max ${Math.round(LIMITS.batchMaxBytes / (1024 * 1024))} MB).`);
  }
  return { ok: errors.length === 0, files: summary, totalBytes, errors };
}

export interface OutboxRow {
  batchId: string;
  ok: boolean;
  files: ManifestFile[];
  totalBytes: number;
  errors: string[];
}

/** Validate each outbox batch's manifest and total its size. */
export function describeOutbox(batches: OutboxBatch[], now = Date.now()): OutboxRow[] {
  return batches.map((batch) => {
    const validated = validateManifest({
      batchId: batch.batchId,
      direction: 'outbox',
      createdAt: batch.createdAt ?? now,
      files: batch.files,
    });
    return {
      batchId: batch.batchId,
      ok: validated.ok,
      files: batch.files,
      totalBytes: batch.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0),
      errors: validated.ok ? [] : validated.errors,
    };
  });
}

export interface ImportReviewRow {
  name: string;
  path: string;
  status: ImportStatus;
  tone: Tone;
  detail?: string;
}

export interface ImportReview {
  rows: ImportReviewRow[];
  summary: string;
  tone: Tone;
  retryable: boolean;
}

const STATUS_TONE: Record<ImportStatus, Tone> = {
  imported: 'ok',
  reconciled: 'info',
  skipped: 'info',
  conflict: 'warning',
  missing: 'error',
  'hash-mismatch': 'error',
  'no-space': 'error',
  failed: 'error',
};

/** Turn a batch result into review rows and a one-line summary. */
export function reviewImport(result: ImportBatchResult): ImportReview {
  const rows = result.outcomes.map((outcome) => ({
    name: outcome.name,
    path: outcome.path,
    status: outcome.status,
    tone: STATUS_TONE[outcome.status],
    ...(outcome.reason ? { detail: outcome.reason } : {}),
  }));
  if (result.error) {
    return { rows, summary: result.error, tone: 'error', retryable: true };
  }
  const tone: Tone =
    result.failed > 0 ? (result.imported + result.skipped > 0 ? 'warning' : 'error') : 'ok';
  return {
    rows,
    tone,
    retryable: result.failed > 0,
    summary: `${result.imported} imported · ${result.skipped} already there · ${result.failed} need attention`,
  };
}

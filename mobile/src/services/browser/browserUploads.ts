/**
 * Browser uploads -> engine inbox ("Send to Terminal").
 *
 * The user picks files in Power; their bytes never pass through the model.
 * This module sanitises names/MIME, suffixes collisions, hashes every file,
 * enforces the batch caps, and binds the exact selection to an approval before
 * producing the InboxFile list the service streams over the bridge.
 */
import { safeEntryName } from '../terminal/bridgeManifest';
import { uploadTarget } from '../terminal/approvalTargets';
import type { InboxFile } from '../terminal/client';
import { LIMITS } from '../terminal/protocol';
import { sha256Hex } from '../../lib/sha256';

export interface UploadInput {
  name: string;
  mime?: string;
  bytes: Uint8Array;
}

export interface UploadEntry {
  name: string;
  mime: string;
  bytes: Uint8Array;
  sha256: string;
}

export interface UploadApproval {
  approvalId: string;
  targetHash: string;
}

export type UploadPreparation =
  | { ok: true; entries: UploadEntry[]; totalBytes: number; skipped: string[] }
  | { ok: false; error: string; skipped: string[] };

export interface UploadBatch {
  batchId: string;
  approvalId: string;
  targetHash: string;
  entries: UploadEntry[];
  files: InboxFile[];
  totalBytes: number;
}

export type UploadResult = { ok: true; batch: UploadBatch } | { ok: false; error: string; skipped: string[] };

const MAX_NAME = 200;

const MIME_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip',
};

function mimeFor(name: string, provided: unknown): string {
  const text = String(provided ?? '').trim().toLowerCase();
  if (text && text.length <= 100 && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(text)) return text;
  const ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase();
  return MIME_BY_EXTENSION[ext] ?? 'application/octet-stream';
}

function uniqueName(base: string, used: Set<string>): string {
  let candidate = base;
  let number = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${number})`;
    const dot = base.lastIndexOf('.');
    const hasExt = dot > 0 && base.length - dot <= 16;
    const stem = hasExt ? base.slice(0, dot) : base;
    const ext = hasExt ? base.slice(dot) : '';
    const room = Math.max(1, MAX_NAME - suffix.length - ext.length);
    candidate = `${stem.slice(0, room)}${suffix}${ext}`;
    number += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** Sanitises, hashes and caps the selected files. */
export function prepareUploads(
  files: UploadInput[],
  limits: { maxFiles: number; maxBytes: number } = { maxFiles: LIMITS.batchMaxFiles, maxBytes: LIMITS.batchMaxBytes },
): UploadPreparation {
  const skipped: string[] = [];
  const used = new Set<string>();
  const entries: UploadEntry[] = [];
  for (const file of files) {
    const name = safeEntryName(file?.name);
    if (!name || !(file.bytes instanceof Uint8Array)) {
      skipped.push(String(file?.name ?? ''));
      continue;
    }
    entries.push({
      name: uniqueName(name, used),
      mime: mimeFor(name, file.mime),
      bytes: file.bytes,
      sha256: sha256Hex(file.bytes),
    });
  }
  if (!entries.length) return { ok: false, error: 'No file is ready to send.', skipped };
  if (entries.length > limits.maxFiles) {
    return { ok: false, error: `At most ${limits.maxFiles} files per upload.`, skipped };
  }
  const totalBytes = entries.reduce((sum, entry) => sum + entry.bytes.length, 0);
  if (totalBytes > limits.maxBytes) {
    return { ok: false, error: 'The upload is too large for one batch.', skipped };
  }
  return { ok: true, entries, totalBytes, skipped };
}

export function uploadApprovalTarget(batchId: string, entries: UploadEntry[]): string {
  return uploadTarget(batchId, entries);
}

/** Builds the inbox payload after checking the approval against this selection. */
export function buildUploadBatch(input: {
  batchId: string;
  entries: UploadEntry[];
  approval?: UploadApproval;
}): UploadResult {
  const batchId = String(input.batchId ?? '').trim();
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(batchId)) return { ok: false, error: 'The batch id is unsafe.', skipped: [] };
  if (!input.entries.length) return { ok: false, error: 'Nothing was selected.', skipped: [] };
  const target = uploadTarget(batchId, input.entries);
  if (!input.approval?.approvalId) return { ok: false, error: 'The user must approve this upload first.', skipped: [] };
  if (input.approval.targetHash !== target) return { ok: false, error: 'The approval does not match these files.', skipped: [] };
  const files: InboxFile[] = input.entries.map((entry) => ({ name: entry.name, mime: entry.mime, bytes: entry.bytes }));
  return {
    ok: true,
    batch: {
      batchId,
      approvalId: input.approval.approvalId,
      targetHash: target,
      entries: input.entries,
      files,
      totalBytes: input.entries.reduce((sum, entry) => sum + entry.bytes.length, 0),
    },
  };
}

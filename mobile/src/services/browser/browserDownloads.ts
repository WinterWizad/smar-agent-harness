/**
 * Browser downloads -> outbox/Workspace or "Send to Terminal".
 *
 * The WebView runtime stages downloads and reports a completed record only
 * after rename + hash. This module is the Power-side send path:
 *
 *  - verify: only completed records, bytes present, size and SHA-256 matching;
 *  - prepare: sanitise names, suffix collisions, dedupe, enforce batch caps;
 *  - authority: the exact file set is bound to an approval target, so an
 *    approval for one selection cannot authorise another;
 *  - build: produce the manifest for a Workspace import or the inbox files
 *    for a terminal send. Bytes never travel as base64 strings.
 *
 * Pure except for the injected byte reader and hash function.
 */
import type { DownloadRecord } from './controller';
import { safeEntryName, type ManifestFile } from '../terminal/bridgeManifest';
import { downloadImportTarget, downloadInboxTarget } from '../terminal/approvalTargets';
import type { InboxFile } from '../terminal/client';
import { LIMITS } from '../terminal/protocol';

export type DownloadMode = 'import' | 'inbox';

export type DownloadFailure =
  | 'not-completed'
  | 'unsafe-name'
  | 'unreadable'
  | 'size-mismatch'
  | 'hash-mismatch'
  | 'duplicate';

export type DownloadCheck =
  | { ok: true; id: string; name: string; bytes: Uint8Array; sha256: string }
  | { ok: false; id: string; name: string; reason: DownloadFailure };

export interface DownloadEntry {
  name: string;
  mime: string;
  bytes: Uint8Array;
  sha256: string;
  sourceId: string;
}

export type DownloadPreparation =
  | { ok: true; entries: DownloadEntry[]; totalBytes: number; skipped: string[] }
  | { ok: false; error: string; skipped: string[] };

export interface DownloadApproval {
  approvalId: string;
  targetHash: string;
}

export interface DownloadSendBatch {
  batchId: string;
  mode: DownloadMode;
  approvalId: string;
  targetHash: string;
  entries: DownloadEntry[];
  manifest: ManifestFile[];
  totalBytes: number;
}

export type DownloadSendResult =
  | { ok: true; batch: DownloadSendBatch }
  | { ok: false; error: string; skipped: string[] };

const MAX_NAME = 200;

/** Reads and hash-checks every completed download record. */
export async function verifyDownloads(
  records: DownloadRecord[],
  read: (id: string) => Promise<Uint8Array | null>,
  sha256: (bytes: Uint8Array) => Promise<string> | string,
): Promise<DownloadCheck[]> {
  const checks: DownloadCheck[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    const id = String(record.id ?? '').trim();
    const raw = String(record.finalName ?? record.name ?? '');
    const name = safeEntryName(raw);
    if (record.status !== 'completed') {
      checks.push({ ok: false, id, name: raw, reason: 'not-completed' });
      continue;
    }
    if (!name) {
      checks.push({ ok: false, id, name: raw, reason: 'unsafe-name' });
      continue;
    }
    let bytes: Uint8Array | null = null;
    try {
      bytes = await read(id);
    } catch {
      bytes = null;
    }
    if (!bytes) {
      checks.push({ ok: false, id, name, reason: 'unreadable' });
      continue;
    }
    if (bytes.length !== record.bytes) {
      checks.push({ ok: false, id, name, reason: 'size-mismatch' });
      continue;
    }
    const declared = String(record.sha256 ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(declared)) {
      checks.push({ ok: false, id, name, reason: 'hash-mismatch' });
      continue;
    }
    const computed = String(await sha256(bytes)).trim().toLowerCase();
    if (computed !== declared) {
      checks.push({ ok: false, id, name, reason: 'hash-mismatch' });
      continue;
    }
    const key = `${name.toLowerCase()}:${declared}`;
    if (seen.has(key)) {
      checks.push({ ok: false, id, name, reason: 'duplicate' });
      continue;
    }
    seen.add(key);
    checks.push({ ok: true, id, name, bytes, sha256: declared });
  }
  return checks;
}

function mimeFor(name: string): string {
  const ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase();
  const known: Record<string, string> = {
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
  return known[ext] ?? 'application/octet-stream';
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

/** Turns verified checks into the exact file set that will be sent. */
export function prepareDownloads(
  checks: DownloadCheck[],
  limits: { maxFiles: number; maxBytes: number } = { maxFiles: LIMITS.batchMaxFiles, maxBytes: LIMITS.batchMaxBytes },
): DownloadPreparation {
  const skipped = checks.filter((check) => !check.ok).map((check) => check.name || check.id);
  const accepted = checks.filter((check): check is Extract<DownloadCheck, { ok: true }> => check.ok);
  if (!accepted.length) return { ok: false, error: 'No completed download is ready to send.', skipped };
  if (accepted.length > limits.maxFiles) {
    return { ok: false, error: `At most ${limits.maxFiles} files per batch.`, skipped };
  }
  const total = accepted.reduce((sum, check) => sum + check.bytes.length, 0);
  if (total > limits.maxBytes) {
    return { ok: false, error: 'The selection is too large for one batch.', skipped };
  }
  const used = new Set<string>();
  const entries: DownloadEntry[] = accepted.map((check) => {
    const name = uniqueName(check.name, used);
    return { name, mime: mimeFor(name), bytes: check.bytes, sha256: check.sha256, sourceId: check.id };
  });
  return { ok: true, entries, totalBytes: total, skipped };
}

/** The hash-bound approval the user must grant for this exact selection. */
export function downloadApprovalTarget(mode: DownloadMode, batchId: string, entries: DownloadEntry[]): string {
  return mode === 'import' ? downloadImportTarget(batchId, entries) : downloadInboxTarget(batchId, entries);
}

/** Builds the send payload after checking the approval against the selection. */
export function buildDownloadBatch(input: {
  batchId: string;
  mode?: DownloadMode;
  entries: DownloadEntry[];
  approval?: DownloadApproval;
}): DownloadSendResult {
  const mode = input.mode ?? 'import';
  const batchId = String(input.batchId ?? '').trim();
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(batchId)) {
    return { ok: false, error: 'The batch id is unsafe.', skipped: [] };
  }
  if (!input.entries.length) return { ok: false, error: 'Nothing was selected.', skipped: [] };
  const target = downloadApprovalTarget(mode, batchId, input.entries);
  if (!input.approval?.approvalId) {
    return { ok: false, error: 'The user must approve this send first.', skipped: [] };
  }
  if (input.approval.targetHash !== target) {
    return { ok: false, error: 'The approval does not match these files.', skipped: [] };
  }
  const manifest: ManifestFile[] = input.entries.map((entry) => ({
    name: entry.name,
    size: entry.bytes.length,
    sha256: entry.sha256,
    mime: entry.mime,
  }));
  return {
    ok: true,
    batch: {
      batchId,
      mode,
      approvalId: input.approval.approvalId,
      targetHash: target,
      entries: input.entries,
      manifest,
      totalBytes: manifest.reduce((sum, file) => sum + file.size, 0),
    },
  };
}

/** Inbox files for "Send to Terminal" (the service streams the bytes). */
export function downloadsToInbox(batch: DownloadSendBatch): InboxFile[] {
  return batch.entries.map((entry) => ({ name: entry.name, mime: entry.mime, bytes: entry.bytes }));
}

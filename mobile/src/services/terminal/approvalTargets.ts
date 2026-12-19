/**
 * Canonical approval target hashes. MUST match
 * engine/.../approval/ApprovalGate.kt ApprovalTargets exactly.
 */
import { sha256HexText } from '../../lib/sha256';

export function packRemovalTarget(packId: string, version: string): string {
  return sha256HexText(`pack-removal|${packId}|${version}`);
}

export function outboxImportTarget(batchId: string, importIds: string[]): string {
  return sha256HexText(`outbox-import|${batchId}|${[...importIds].sort().join(',')}`);
}

function downloadKey(files: Array<{ name: string; sha256: string }>): string {
  return files
    .map((file) => `${file.sha256}:${file.name}`)
    .sort()
    .join(',');
}

export function downloadImportTarget(batchId: string, files: Array<{ name: string; sha256: string }>): string {
  return sha256HexText(`download-import|${batchId}|${downloadKey(files)}`);
}

export function downloadInboxTarget(batchId: string, files: Array<{ name: string; sha256: string }>): string {
  return sha256HexText(`download-inbox|${batchId}|${downloadKey(files)}`);
}

export function uploadTarget(batchId: string, files: Array<{ name: string; sha256: string }>): string {
  return sha256HexText(`upload|${batchId}|${downloadKey(files)}`);
}

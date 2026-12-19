/**
 * File adapter for the audit log: rotated text segments in one directory.
 * The directory must exist (Power keeps it in its private documents folder).
 */
import { File } from 'expo-file-system';
import type { AuditStore } from './auditLog';

export function auditFileStore(directoryUri: string, baseName = 'audit'): AuditStore {
  const file = (segment: number) => new File(directoryUri, `${baseName}.${segment}.log`);
  return {
    async read(segment) {
      const target = file(segment);
      return target.exists ? await target.text() : null;
    },
    async write(segment, text) {
      await file(segment).write(text);
    },
    async remove(segment) {
      const target = file(segment);
      if (target.exists) target.delete();
    },
  };
}

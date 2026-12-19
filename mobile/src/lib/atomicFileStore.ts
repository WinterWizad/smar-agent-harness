/**
 * Crash-safe JSON file store.
 *
 * Writes go to `<uri>.tmp` and are moved into place, so a crash mid-write
 * leaves the previous file intact instead of a half-written record. Used by
 * the import ledger, the storage ledger and the provisioning journal. The
 * parent directory must exist.
 */
import { File } from 'expo-file-system';

export interface AtomicStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export function atomicFileStore(uri: string): AtomicStore {
  return {
    async read() {
      const file = new File(uri);
      return file.exists ? await file.text() : null;
    },
    async write(text) {
      const temp = new File(`${uri}.tmp`);
      await temp.write(text);
      await temp.move(new File(uri), { overwrite: true });
    },
  };
}

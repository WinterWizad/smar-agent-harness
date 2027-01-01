import { Directory, File, Paths } from 'expo-file-system';
import { sha256HexText } from '../lib/sha256';
import { VISUAL_QUOTA_BYTES } from './contract';

export interface VisualPutResult {
  id: string;
  bytes: number;
  sha256: string;
}

export interface VisualStore {
  put(html: string): Promise<VisualPutResult>;
  update(id: string, html: string): Promise<VisualPutResult>;
  get(id: string): Promise<string | null>;
  delete(ids: string[]): Promise<void>;
  gc(referencedIds: Set<string> | string[]): Promise<void>;
  usage(): Promise<number>;
  listIds(): Promise<string[]>;
}

function dir(): Directory {
  const d = new Directory(Paths.document, 'chat-visuals');
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

function fileName(id: string): string {
  return `${id}.html`;
}

function newId(): string {
  return `vis-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function utf8ByteLength(s: string): number {
  try {
    return new TextEncoder().encode(s).length;
  } catch {
    return unescape(encodeURIComponent(s)).length;
  }
}

export function createNativeVisualStore(): VisualStore {
  return {
    async put(html: string): Promise<VisualPutResult> {
      const bytes = utf8ByteLength(html);
      const current = await this.usage();
      if (current + bytes > VISUAL_QUOTA_BYTES) {
        throw new Error('quota');
      }
      const id = newId();
      const targetDir = dir();
      const tmp = new File(targetDir, `${id}.tmp`);
      const file = new File(targetDir, fileName(id));
      tmp.writeSync(html, { encoding: 'utf8' });
      tmp.move(file);
      const sha256 = sha256HexText(html);
      return { id, bytes, sha256 };
    },
    async update(id: string, html: string): Promise<VisualPutResult> {
      if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
        throw new Error('not-found');
      }
      const targetDir = dir();
      const file = new File(targetDir, fileName(id));
      if (!file.exists) {
        throw new Error('not-found');
      }
      const oldBytes = typeof file.size === 'number' ? file.size : 0;
      const bytes = utf8ByteLength(html);
      const current = await this.usage();
      if (current - oldBytes + bytes > VISUAL_QUOTA_BYTES) {
        throw new Error('quota');
      }
      const tmp = new File(targetDir, `${id}.tmp`);
      tmp.writeSync(html, { encoding: 'utf8' });
      tmp.move(file);
      const sha256 = sha256HexText(html);
      return { id, bytes, sha256 };
    },
    async get(id: string): Promise<string | null> {
      try {
        const file = new File(dir(), fileName(id));
        if (!file.exists) return null;
        return file.textSync();
      } catch {
        return null;
      }
    },
    async delete(ids: string[]): Promise<void> {
      for (const id of ids) {
        try {
          const file = new File(dir(), fileName(id));
          if (file.exists) file.delete();
        } catch {
          // ignore missing
        }
      }
    },
    async gc(referencedIds: Set<string> | string[]): Promise<void> {
      const refSet = referencedIds instanceof Set ? referencedIds : new Set(referencedIds);
      let entries: any[] = [];
      try {
        entries = dir().list();
      } catch {
        return;
      }
      for (const entry of entries) {
        const name = (entry as { name?: string }).name ?? '';
        const id = name.replace(/\.html$/, '');
        if (!refSet.has(id)) {
          try {
            (entry as { delete?: () => void }).delete?.();
          } catch {
            // ignore
          }
        }
      }
    },
    async usage(): Promise<number> {
      let total = 0;
      let entries: any[] = [];
      try {
        entries = dir().list();
      } catch {
        return 0;
      }
      for (const entry of entries) {
        try {
          const size = (entry as { size?: number }).size;
          if (typeof size === 'number') total += size;
        } catch {
          // ignore
        }
      }
      return total;
    },
    async listIds(): Promise<string[]> {
      try {
        return dir()
          .list()
          .map((entry: any) => String(entry.name ?? '').replace(/\.html$/, ''))
          .filter(Boolean);
      } catch {
        return [];
      }
    },
  };
}

// default singleton for convenience
export const visualStore = createNativeVisualStore();


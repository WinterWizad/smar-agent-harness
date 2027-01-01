import { VISUAL_QUOTA_BYTES } from './contract';
import { sha256HexText } from '../lib/sha256';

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

function newId(): string {
  return `vis-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// In-memory fallback (used when IndexedDB is unavailable, e.g. SSR/node).
export function createMemoryVisualStore(maxBytes = VISUAL_QUOTA_BYTES): VisualStore {
  const blobs = new Map<string, string>();
  return {
    async put(html: string) {
      const bytes = new TextEncoder().encode(html).length;
      let total = 0;
      for (const v of blobs.values()) total += new TextEncoder().encode(v).length;
      if (total + bytes > maxBytes) throw new Error('quota');
      const id = newId();
      blobs.set(id, html);
      return { id, bytes, sha256: sha256HexText(html) };
    },
    async update(id: string, html: string) {
      if (!id || !blobs.has(id)) throw new Error('not-found');
      const oldBytes = new TextEncoder().encode(blobs.get(id) as string).length;
      const bytes = new TextEncoder().encode(html).length;
      let total = 0;
      for (const v of blobs.values()) total += new TextEncoder().encode(v).length;
      if (total - oldBytes + bytes > maxBytes) throw new Error('quota');
      blobs.set(id, html);
      return { id, bytes, sha256: sha256HexText(html) };
    },
    async get(id) {
      return blobs.has(id) ? (blobs.get(id) as string) : null;
    },
    async delete(ids) {
      for (const id of ids) blobs.delete(id);
    },
    async gc(referencedIds) {
      const refSet = referencedIds instanceof Set ? referencedIds : new Set(referencedIds);
      for (const id of [...blobs.keys()]) {
        if (!refSet.has(id)) blobs.delete(id);
      }
    },
    async usage() {
      let total = 0;
      for (const v of blobs.values()) total += new TextEncoder().encode(v).length;
      return total;
    },
    async listIds() {
      return [...blobs.keys()];
    },
  };
}

export function createWebVisualStore(): VisualStore {
  // IndexedDB may not exist (node/SSR). Fall back to memory.
  if (typeof indexedDB === 'undefined') return createMemoryVisualStore();
  // Lightweight IndexedDB wrapper
  const DB_NAME = 'smar-chat-visuals';
  const STORE = 'blobs';
  function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return {
    async put(html) {
      const bytes = new TextEncoder().encode(html).length;
      const db = await openDb();
      const total = await this.usage();
      if (total + bytes > VISUAL_QUOTA_BYTES) throw new Error('quota');
      const id = newId();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(html, id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return { id, bytes, sha256: sha256HexText(html) };
    },
    async update(id, html) {
      if (!id) throw new Error('not-found');
      const existing = await this.get(id);
      if (existing === null) throw new Error('not-found');
      const oldBytes = new TextEncoder().encode(existing).length;
      const bytes = new TextEncoder().encode(html).length;
      const db = await openDb();
      const total = await this.usage();
      if (total - oldBytes + bytes > VISUAL_QUOTA_BYTES) throw new Error('quota');
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(html, id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return { id, bytes, sha256: sha256HexText(html) };
    },
    async get(id) {
      const db = await openDb();
      return new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
        req.onerror = () => resolve(null);
      });
    },
    async delete(ids) {
      const db = await openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        for (const id of ids) tx.objectStore(STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
    async gc(referencedIds) {
      const refSet = referencedIds instanceof Set ? referencedIds : new Set(referencedIds);
      const db = await openDb();
      const ids = await this.listIds();
      const toDelete = ids.filter((id) => !refSet.has(id));
      await this.delete(toDelete);
    },
    async usage() {
      const db = await openDb();
      return new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const store = tx.objectStore(STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          const vals = (req.result as string[]) ?? [];
          let total = 0;
          for (const v of vals) total += new TextEncoder().encode(v).length;
          resolve(total);
        };
        req.onerror = () => resolve(0);
      });
    },
    async listIds() {
      const db = await openDb();
      return new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).getAllKeys();
        req.onsuccess = () => resolve((req.result as string[]) ?? []);
        req.onerror = () => resolve([]);
      });
    },
  };
}

export const visualStore = createWebVisualStore();


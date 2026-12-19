/**
 * App-side bridge: where inbox/outbox files and the import ledger live.
 *
 * The Workspace import deliberately does not reserve from the engine storage
 * ledger: those bytes land in Power's Workspace storage, not in the engine's
 * budgeted environment. The engine accounts for its own rootfs, packs and
 * staging. The applied-import ledger IS used, so a retry can never duplicate a
 * file that already reached the Workspace.
 */
import { Directory, File, Paths } from 'expo-file-system';
import type { AppState, WorkspaceFile } from '../../types';
import { GENERAL_FOLDER, fileAtPath, pathName } from '../../lib/actions';
import { uid } from '../../lib/id';
import { ImportLedger } from '../../lib/importLedger';
import { atomicFileStore } from '../../lib/atomicFileStore';
import { sha256Hex, sha256HexText } from '../../lib/sha256';
import { validateManifest, type ManifestFile } from './bridgeManifest';
import { runOutboxImport, type ImportBatchResult, type ImportTarget, type ImportWrite } from './importFlow';

const IMPORT_LEDGER_FILE = 'imports.json';

function terminalDirectory(): Directory {
  const directory = new Directory(Paths.document, 'terminal');
  if (!directory.exists) directory.create({ intermediates: true });
  return directory;
}

let ledgerPromise: Promise<ImportLedger> | null = null;

/** The applied-import ledger, loaded once per app process. */
export function importLedger(): Promise<ImportLedger> {
  if (!ledgerPromise) {
    ledgerPromise = ImportLedger.load(atomicFileStore(new File(terminalDirectory(), IMPORT_LEDGER_FILE).uri));
  }
  return ledgerPromise;
}

/** Test hook: forget the cached ledger, as a fresh process would. */
export function resetImportLedger(): void {
  ledgerPromise = null;
}

/** A user decision to replace one exact existing file with one exact new one. */
export interface OverwriteApproval {
  path: string;
  existingFileId: string;
  /** Hash of the existing content the user saw and approved replacing. */
  existingSha256: string;
  /** Hash of the incoming content the user approved. */
  newSha256: string;
}

/**
 * Content hash used for import reconciliation: stored for disk-backed entries,
 * derived from rows+notes for text entries (so an edit changes it).
 */
export function workspaceContentHash(file: WorkspaceFile): string | undefined {
  if (file.sha256) return file.sha256;
  if (file.binary) return undefined;
  return sha256HexText(
    [...file.rows.map(([key, value]) => `${key}: ${value}`), file.notes].filter(Boolean).join('\n'),
  );
}

/**
 * Workspace writes for imports. Notes become ordinary text entries; larger
 * text and binaries become on-disk entries (`textOnDisk` for text so the
 * bounded read tool can page them). Imports land under the import folder
 * unless the manifest path is already inside it.
 *
 * With `overwrite`, exactly one approved file is replaced in place (same id)
 * after re-checking that it is still the file the user approved.
 */
export function workspaceImportTarget(input: {
  state: AppState;
  update: (recipe: (draft: AppState) => void) => void;
  folder?: string;
  overwrite?: OverwriteApproval;
}): ImportTarget {
  const folder = (input.folder ?? `${GENERAL_FOLDER}/imports`).replace(/^\/+|\/+$/g, '');
  return {
    async find(path) {
      const existing = fileAtPath(input.state, path);
      if (!existing) return null;
      const sha = workspaceContentHash(existing);
      return { fileId: existing.id, ...(sha ? { sha256: sha } : {}) };
    },
    async write(entry: ImportWrite) {
      const path = entry.path.startsWith(`${folder}/`) ? entry.path : `${folder}/${pathName(entry.path)}`;

      if (input.overwrite) {
        const approval = input.overwrite;
        if (path !== approval.path) throw new Error('The overwrite approval is for a different path.');
        if (entry.sha256 !== approval.newSha256) throw new Error('The overwrite approval is for different content.');
        const existing = fileAtPath(input.state, path);
        if (!existing || existing.id !== approval.existingFileId) {
          throw new Error('The file to replace is gone or changed. Review it again.');
        }
        if (workspaceContentHash(existing) !== approval.existingSha256) {
          throw new Error('The file changed after you approved replacing it.');
        }
        const oldUri = existing.binary ? existing.uri : undefined;
        let newUri: string | undefined;
        let fileId = '';
        if (entry.representation === 'note') {
          input.update((draft) => {
            const target = draft.files.find((item) => item.id === approval.existingFileId);
            if (!target) return;
            target.name = entry.name;
            target.path = path;
            target.rows = [];
            target.notes = entry.text ?? '';
            target.binary = undefined;
            target.mime = undefined;
            target.uri = undefined;
            target.size = undefined;
            target.textOnDisk = undefined;
            target.sha256 = undefined;
            target.updatedAt = Date.now();
            fileId = target.id;
          });
        } else {
          const saved = new File(terminalDirectory(), `${uid('imp')}-${entry.name}`);
          await saved.write(entry.bytes);
          newUri = saved.uri;
          input.update((draft) => {
            const target = draft.files.find((item) => item.id === approval.existingFileId);
            if (!target) return;
            target.name = entry.name;
            target.path = path;
            target.rows = [];
            target.notes = '';
            target.binary = true;
            target.mime = entry.mime;
            target.uri = saved.uri;
            target.size = entry.size;
            target.textOnDisk = entry.representation === 'textOnDisk' ? true : undefined;
            target.sha256 = entry.sha256;
            target.updatedAt = Date.now();
            fileId = target.id;
          });
        }
        if (!fileId) throw new Error('The file to replace disappeared during the import.');
        if (oldUri && oldUri !== newUri) {
          try {
            new File(oldUri).delete();
          } catch {
            // Orphaned bytes are harmless; the Workspace entry is already updated.
          }
        }
        return { fileId, path };
      }

      let fileId = '';
      if (entry.representation === 'note') {
        input.update((draft) => {
          const file: WorkspaceFile = {
            id: uid('import'),
            name: entry.name,
            path,
            owner: 'You',
            agent: null,
            cover: 'doc',
            rows: [],
            notes: entry.text ?? '',
            updatedAt: Date.now(),
          };
          draft.files.push(file);
          fileId = file.id;
        });
      } else {
        const saved = new File(terminalDirectory(), `${uid('imp')}-${entry.name}`);
        await saved.write(entry.bytes);
        input.update((draft) => {
          const file: WorkspaceFile = {
            id: uid('import'),
            name: entry.name,
            path,
            owner: 'You',
            agent: null,
            cover: 'doc',
            rows: [],
            notes: '',
            updatedAt: Date.now(),
            binary: true,
            mime: entry.mime,
            uri: saved.uri,
            size: entry.size,
            sha256: entry.sha256,
            ...(entry.representation === 'textOnDisk' ? { textOnDisk: true } : {}),
          };
          draft.files.push(file);
          fileId = file.id;
        });
      }
      return { fileId, path };
    },
  };
}

/** Import one outbox batch into the Workspace, obeying the write rules. */
export async function importOutboxBatch(input: {
  batchId: string;
  files: ManifestFile[];
  state: AppState;
  update: (recipe: (draft: AppState) => void) => void;
  read: (name: string) => Promise<Uint8Array | null>;
  sha256: (bytes: Uint8Array) => Promise<string>;
  folder?: string;
  /** Explicit user approval to replace one exact existing file. */
  overwrite?: OverwriteApproval;
  /** Suffix for a replacement run, so it never reuses an applied import id. */
  attempt?: string;
}): Promise<ImportBatchResult> {
  const nothing: ImportBatchResult = { outcomes: [], imported: 0, skipped: 0, failed: 0 };
  if (!input.state.settings.writes) {
    return { ...nothing, error: 'Workspace writes are disabled. Enable "Agents can write" in Settings first.' };
  }
  const validated = validateManifest({
    batchId: input.batchId,
    direction: 'outbox',
    createdAt: Date.now(),
    files: input.files,
  });
  if (!validated.ok) return { ...nothing, error: validated.errors.join(' ') };
  const folder = (input.folder ?? `${GENERAL_FOLDER}/imports`).replace(/^\/+|\/+$/g, '');
  if (input.overwrite) {
    const approved = validated.manifest.files.find((file) => `${folder}/${file.name}` === input.overwrite?.path);
    if (!approved || approved.sha256 !== input.overwrite.newSha256) {
      return { ...nothing, error: 'The overwrite approval does not match this batch.' };
    }
  }
  // A replacement run gets a fresh batch id, so its import id can never be
  // the already-applied id of the original import.
  const attemptId = input.attempt
    ? `${validated.manifest.batchId.slice(0, 100)}-${input.attempt.replace(/[^A-Za-z0-9._-]/g, '-')}`
    : validated.manifest.batchId;
  return runOutboxImport({
    manifest: { ...validated.manifest, batchId: attemptId },
    ledger: await importLedger(),
    target: workspaceImportTarget({ state: input.state, update: input.update, folder, overwrite: input.overwrite }),
    // Keep the flow's path identical to where the target writes, so a pending
    // import is reconciled against the right file.
    destination: (name) => `${folder}/${name}`,
    read: input.read,
    sha256: input.sha256,
  });
}

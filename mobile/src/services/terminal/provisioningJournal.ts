/**
 * Provisioning journal.
 *
 * Persists the rootfs lifecycle so a crash at any step is recoverable:
 *
 *   idle -> downloading -> verifying -> extracting -> activating -> ready
 *   any  -> failed | resetting; ready/failed -> repairing
 *
 * Rules:
 *  - every transition is persisted atomically before it is reported;
 *  - activation is refused while terminal sessions are running;
 *  - the swap to the new rootfs is one atomic write (active + ready + no job),
 *    so a crash cannot leave a half-activated environment;
 *  - `recover()` resolves every non-terminal state at startup: resume a
 *    download, discard a partial extraction, finish or block an activation,
 *    finish a reset, or offer repair/retry;
 *  - a new engine epoch keeps the committed rootfs but the interrupted job is
 *    still recovered (its processes are gone, its files are not);
 *  - committed state is never silently discarded: a corrupt journal throws.
 */
import { PROVISIONING_MACHINE, assertTransition, type ProvisioningState } from './protocol';

export const JOURNAL_VERSION = 1;

export interface RootfsRef {
  version: string;
  schema: number;
  path: string;
}

export interface ProvisioningJob {
  id: string;
  target: RootfsRef;
  downloadPath?: string;
  extractPath?: string;
  error?: string;
  updatedAt: number;
}

export interface JournalState {
  version: number;
  epoch: string;
  state: ProvisioningState;
  active?: RootfsRef;
  previous?: RootfsRef | null;
  job?: ProvisioningJob | null;
}

export interface JournalStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export interface JournalOptions {
  epoch: string;
  now?: () => number;
}

export type JournalActionResult =
  | { ok: true; state: ProvisioningState }
  | { ok: false; code: 'ILLEGAL_TRANSITION' | 'SESSIONS_RUNNING' | 'NO_JOB' | 'INVALID'; message: string };

export type ResetResult =
  | { ok: true; gcPaths: string[] }
  | { ok: false; code: 'ILLEGAL_TRANSITION'; message: string };

export type RecoveryAction =
  | 'none'
  | 'resume-download'
  | 'restart-verification'
  | 'discard-extract'
  | 'finalize-activation'
  | 'blocked-activation'
  | 'finalize-reset'
  | 'repair'
  | 'offer-retry';

export interface RecoveryPlan {
  action: RecoveryAction;
  state: ProvisioningState;
  /** Paths safe to delete now. */
  gcPaths: string[];
  /** Path to keep for the retry (resumable download). */
  keepPath?: string;
  note: string;
}

export class ProvisioningJournalCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProvisioningJournalCorruptError';
  }
}

function cleanString(value: unknown, max: number): string | null {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

function cleanPath(value: unknown): string | null {
  const path = cleanString(value, 512);
  if (!path || !path.startsWith('/') || path.split('/').includes('..')) return null;
  return path;
}

function parseRootfs(raw: unknown): RootfsRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const version = cleanString(item.version, 64);
  const schema = Number(item.schema);
  const path = cleanPath(item.path);
  if (!version || !Number.isInteger(schema) || schema <= 0 || !path) return null;
  return { version, schema, path };
}

function parseJob(raw: unknown): ProvisioningJob | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const id = cleanString(item.id, 128);
  const target = parseRootfs(item.target);
  const updatedAt = Number(item.updatedAt);
  if (!id || !target || !Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  const downloadPath = cleanPath(item.downloadPath);
  const extractPath = cleanPath(item.extractPath);
  const error = cleanString(item.error, 200);
  return {
    id,
    target,
    ...(downloadPath ? { downloadPath } : {}),
    ...(extractPath ? { extractPath } : {}),
    ...(error ? { error } : {}),
    updatedAt,
  };
}

export function serializeJournal(state: JournalState): string {
  return JSON.stringify(state);
}

/** Strict: a single record with no partial recovery is either valid or corrupt. */
export function parseJournal(text: string): JournalState {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProvisioningJournalCorruptError('The provisioning journal is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ProvisioningJournalCorruptError('The provisioning journal has an unsupported shape.');
  }
  const item = raw as Record<string, unknown>;
  if (item.version !== JOURNAL_VERSION) {
    throw new ProvisioningJournalCorruptError('The provisioning journal has an unsupported version.');
  }
  const epoch = cleanString(item.epoch, 128);
  const state = PROVISIONING_MACHINE.states.find((candidate) => candidate === item.state);
  if (!epoch || !state) throw new ProvisioningJournalCorruptError('The provisioning journal has no valid epoch or state.');
  const active = item.active === undefined || item.active === null ? undefined : parseRootfs(item.active);
  if (item.active !== undefined && item.active !== null && !active) {
    throw new ProvisioningJournalCorruptError('The provisioning journal has an invalid active rootfs.');
  }
  const previous = item.previous === undefined || item.previous === null ? null : parseRootfs(item.previous);
  if (item.previous !== undefined && item.previous !== null && !previous) {
    throw new ProvisioningJournalCorruptError('The provisioning journal has an invalid previous rootfs.');
  }
  const job = item.job === undefined || item.job === null ? null : parseJob(item.job);
  if (item.job !== undefined && item.job !== null && !job) {
    throw new ProvisioningJournalCorruptError('The provisioning journal has an invalid job.');
  }
  const needsJob = state === 'downloading' || state === 'verifying' || state === 'extracting' || state === 'activating';
  if (needsJob && !job) {
    throw new ProvisioningJournalCorruptError(`The provisioning journal is "${state}" without a job.`);
  }
  return {
    version: JOURNAL_VERSION,
    epoch,
    state,
    ...(active ? { active } : {}),
    previous,
    job,
  };
}

export class ProvisioningJournal {
  private state: JournalState;
  private readonly store: JournalStore;
  private readonly now: () => number;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(store: JournalStore, now: () => number, state: JournalState) {
    this.store = store;
    this.now = now;
    this.state = state;
  }

  static async load(store: JournalStore, options: JournalOptions): Promise<ProvisioningJournal> {
    const epoch = cleanString(options.epoch, 128) ?? 'unknown';
    const text = await store.read();
    const state: JournalState = text !== null && text.trim()
      ? { ...parseJournal(text), epoch }
      : { version: JOURNAL_VERSION, epoch, state: 'idle', previous: null, job: null };
    return new ProvisioningJournal(store, options.now ?? Date.now, state);
  }

  snapshot(): JournalState {
    return JSON.parse(serializeJournal(this.state)) as JournalState;
  }

  stateName(): ProvisioningState {
    return this.state.state;
  }

  activeRootfs(): RootfsRef | undefined {
    return this.state.active ? { ...this.state.active } : undefined;
  }

  previousRootfs(): RootfsRef | null {
    return this.state.previous ? { ...this.state.previous } : null;
  }

  /** Every rootfs/archive/extraction path the journal still references. */
  garbagePaths(): string[] {
    const paths = [
      this.state.active?.path,
      this.state.previous?.path,
      this.state.job?.downloadPath,
      this.state.job?.extractPath,
    ].filter((path): path is string => Boolean(path));
    return [...new Set(paths)];
  }

  start(input: { id: unknown; target: unknown; downloadPath?: unknown }): Promise<JournalActionResult> {
    const id = cleanString(input.id, 128);
    const target = parseRootfs(input.target);
    if (!id || !target) return Promise.resolve({ ok: false, code: 'INVALID', message: 'A job needs an id and a valid target rootfs.' });
    const downloadPath = cleanPath(input.downloadPath);
    return this.run(async () => {
      const blocked = this.check('downloading');
      if (blocked) return blocked;
      const job: ProvisioningJob = {
        id,
        target,
        ...(downloadPath ? { downloadPath } : {}),
        updatedAt: this.now(),
      };
      return this.apply({ ...this.state, state: 'downloading', job });
    });
  }

  markVerifying(): Promise<JournalActionResult> {
    return this.run(async () => {
      const job = this.state.job;
      if (!job) return { ok: false, code: 'NO_JOB', message: 'No provisioning job.' } as const;
      const blocked = this.check('verifying');
      if (blocked) return blocked;
      return this.apply({ ...this.state, state: 'verifying', job: { ...job, updatedAt: this.now() } });
    });
  }

  markExtracting(extractPath: string): Promise<JournalActionResult> {
    const path = cleanPath(extractPath);
    if (!path) return Promise.resolve({ ok: false, code: 'INVALID', message: 'extractPath must be an absolute environment path.' });
    return this.run(async () => {
      const job = this.state.job;
      if (!job) return { ok: false, code: 'NO_JOB', message: 'No provisioning job.' } as const;
      const blocked = this.check('extracting');
      if (blocked) return blocked;
      return this.apply({ ...this.state, state: 'extracting', job: { ...job, extractPath: path, updatedAt: this.now() } });
    });
  }

  /** Activation is refused while any terminal session is running. */
  markActivating(runningSessions: number): Promise<JournalActionResult> {
    return this.run(async () => {
      if (Math.max(0, Math.floor(Number(runningSessions) || 0)) > 0) {
        return { ok: false, code: 'SESSIONS_RUNNING', message: 'Stop running sessions before activating a new rootfs.' } as const;
      }
      const job = this.state.job;
      if (!job) return { ok: false, code: 'NO_JOB', message: 'No provisioning job.' } as const;
      const blocked = this.check('activating');
      if (blocked) return blocked;
      return this.apply({ ...this.state, state: 'activating', job: { ...job, updatedAt: this.now() } });
    });
  }

  /**
   * The swap. One atomic write: active becomes the job target, the old rootfs
   * is remembered for rollback, the job is cleared and the state is ready.
   */
  finalize(): Promise<JournalActionResult> {
    return this.run(async () => {
      const job = this.state.job;
      if (!job) return { ok: false, code: 'NO_JOB', message: 'No provisioning job.' } as const;
      const blocked = this.check('ready');
      if (blocked) return blocked;
      return this.apply({
        ...this.state,
        state: 'ready',
        active: job.target,
        previous: this.state.active ?? null,
        job: null,
      });
    });
  }

  fail(reason: string): Promise<JournalActionResult> {
    return this.run(async () => {
      const blocked = this.check('failed');
      if (blocked) return blocked;
      const job = this.state.job
        ? { ...this.state.job, error: String(reason ?? '').trim().slice(0, 200) || 'failed', updatedAt: this.now() }
        : null;
      return this.apply({ ...this.state, state: 'failed', job });
    });
  }

  beginRepair(): Promise<JournalActionResult> {
    return this.run(async () => {
      const blocked = this.check('repairing');
      if (blocked) return blocked;
      return this.apply({ ...this.state, state: 'repairing' });
    });
  }

  /** Begin a factory reset (never touches the SMAR Workspace). */
  reset(): Promise<JournalActionResult> {
    return this.run(async () => {
      const blocked = this.check('resetting');
      if (blocked) return blocked;
      return this.apply({ ...this.state, state: 'resetting' });
    });
  }

  /** Complete a reset and report the paths to delete. */
  finishReset(): Promise<ResetResult> {
    return this.run(async () => {
      if (this.state.state !== 'resetting') {
        return { ok: false, code: 'ILLEGAL_TRANSITION', message: `${this.state.state} -> idle is not allowed.` } as const;
      }
      const gcPaths = this.garbagePaths();
      await this.persist({ ...this.state, state: 'idle', active: undefined, previous: null, job: null });
      return { ok: true, gcPaths } as const;
    });
  }

  /**
   * Resolve whatever a crash left behind. It persists the resolutions it can
   * make safely and leaves a blocked activation for the caller (sessions must
   * stop first).
   */
  recover(input: { runningSessions: number } = { runningSessions: 0 }): Promise<RecoveryPlan> {
    return this.run(async () => {
      const now = this.now();
      switch (this.state.state) {
        case 'downloading':
          return {
            action: 'resume-download',
            state: 'downloading',
            gcPaths: [],
            ...(this.state.job?.downloadPath ? { keepPath: this.state.job.downloadPath } : {}),
            note: 'The download can resume; the archive is verified before use.',
          };
        case 'verifying':
          return {
            action: 'restart-verification',
            state: 'verifying',
            gcPaths: [],
            ...(this.state.job?.downloadPath ? { keepPath: this.state.job.downloadPath } : {}),
            note: 'Verification restarts from the downloaded archive.',
          };
        case 'extracting': {
          const gcPaths = this.state.job?.extractPath ? [this.state.job.extractPath] : [];
          const job = this.state.job
            ? { ...this.state.job, error: 'interrupted while extracting', updatedAt: now }
            : null;
          await this.persist({ ...this.state, state: 'failed', job });
          return {
            action: 'discard-extract',
            state: 'failed',
            gcPaths,
            note: 'The partial extraction was discarded; retry when ready.',
          };
        }
        case 'activating': {
          const target = this.state.job?.target;
          if (this.state.active && target && this.state.active.version === target.version) {
            await this.persist({ ...this.state, state: 'ready', job: null });
            return {
              action: 'finalize-activation',
              state: 'ready',
              gcPaths: [],
              note: 'The activation had already been written; the journal is consistent now.',
            };
          }
          if (input.runningSessions > 0) {
            return {
              action: 'blocked-activation',
              state: 'activating',
              gcPaths: [],
              note: 'Stop running sessions, then recover again.',
            };
          }
          if (!target) {
            const job = this.state.job ? { ...this.state.job, error: 'activation had no target', updatedAt: now } : null;
            await this.persist({ ...this.state, state: 'failed', job });
            return { action: 'discard-extract', state: 'failed', gcPaths: [], note: 'The job was incomplete; retry.' };
          }
          await this.persist({
            ...this.state,
            state: 'ready',
            active: target,
            previous: this.state.active ?? null,
            job: null,
          });
          return {
            action: 'finalize-activation',
            state: 'ready',
            gcPaths: [],
            note: 'Activation completed during recovery.',
          };
        }
        case 'resetting': {
          const gcPaths = this.garbagePaths();
          await this.persist({ ...this.state, state: 'idle', active: undefined, previous: null, job: null });
          return {
            action: 'finalize-reset',
            state: 'idle',
            gcPaths,
            note: 'The reset finished; the SMAR Workspace was never touched.',
          };
        }
        case 'repairing':
          return {
            action: 'repair',
            state: 'repairing',
            gcPaths: [],
            note: 'Start a new download to repair the environment.',
          };
        case 'failed':
          return { action: 'offer-retry', state: 'failed', gcPaths: [], note: 'Show the error and offer retry or repair.' };
        default:
          return { action: 'none', state: this.state.state, gcPaths: [], note: 'Nothing to recover.' };
      }
    });
  }

  private check(to: ProvisioningState): JournalActionResult | null {
    try {
      assertTransition(PROVISIONING_MACHINE, this.state.state, to);
      return null;
    } catch {
      return {
        ok: false,
        code: 'ILLEGAL_TRANSITION',
        message: `${this.state.state} -> ${to} is not allowed.`,
      };
    }
  }

  private async apply(next: JournalState): Promise<JournalActionResult> {
    await this.persist(next);
    return { ok: true, state: next.state };
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Persist first, publish second: a failed write leaves the journal unchanged. */
  private async persist(next: JournalState): Promise<void> {
    const text = serializeJournal(next);
    if (text === serializeJournal(this.state)) return;
    await this.store.write(text);
    this.state = next;
  }
}

/**
 * Browser controller state model.
 *
 * The WebView runtime has one active page, one control owner and one action in
 * flight. This model owns the decisions around that:
 *
 *  - single page lease: opening a page cancels queued actions and fences the
 *    executing one; closing the page cancels everything;
 *  - serialized action queue: actions start one at a time, in order, and an
 *    action issued against an older page generation is marked stale instead of
 *    being executed against the wrong page;
 *  - user takeover: any user input fences automation (control epoch bump),
 *    cancels queued actions and marks the in-flight one `user_taken_over`;
 *    automation resumes only when the user explicitly gives control back;
 *  - action timeouts, driven by an injected clock (`tick`), never by real
 *    timers in this module;
 *  - download staging: `.part` downloads become completed files only after a
 *    verified hash, are size-capped, and must be imported or discarded;
 *  - clear-data: requires confirmation, fences automation, cancels actions and
 *    discards staged downloads, and tells the caller to clear the native
 *    profile (cookies/cache) itself.
 *
 * Action states follow BROWSER_ACTION_MACHINE from the protocol module, so an
 * illegal transition is a thrown error, not a silent state change.
 */
import { BROWSER_ACTION_MACHINE, assertTransition, type BrowserActionState } from '../terminal/protocol';
import { LIMITS } from '../terminal/protocol';
import { safeEntryName } from '../terminal/bridgeManifest';
import type { BrowserToolName } from './contract';

export type ControlOwner = 'agent' | 'user';

export interface BrowserPage {
  url: string;
  generation: number;
  openedAt: number;
}

export interface BrowserActionInput {
  id: string;
  tool: BrowserToolName;
  /** Page generation the refs/targets belong to. */
  generation: number;
}

export interface BrowserAction extends BrowserActionInput {
  state: BrowserActionState;
  enqueuedAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface BrowserControllerOptions {
  now?: () => number;
  actionTimeoutMs?: number;
  maxQueue?: number;
  maxHistory?: number;
}

export type EnqueueResult =
  | { ok: true; action: BrowserAction }
  | { ok: false; code: 'NO_PAGE' | 'USER_IN_CONTROL' | 'STALE' | 'DUPLICATE' | 'FULL' };

export interface TakeoverResult {
  epoch: number;
  /** Queued actions cancelled plus the in-flight action fenced. */
  fenced: number;
}

export type DownloadStatus = 'downloading' | 'completed' | 'failed' | 'imported' | 'discarded';

export interface DownloadRecord {
  id: string;
  /** Sanitised name while staging. */
  name: string;
  /** Final name after completion (may differ from the staged name). */
  finalName?: string;
  bytes: number;
  status: DownloadStatus;
  startedAt: number;
  completedAt?: number;
  sha256?: string;
  reason?: string;
}

export type DownloadStartResult =
  | { ok: true; download: DownloadRecord }
  | { ok: false; code: 'INVALID' | 'DUPLICATE' | 'FULL' | 'NO_SPACE' };

export type DownloadAppendResult =
  | { ok: true; bytes: number }
  | { ok: false; code: 'NOT_FOUND' | 'NOT_DOWNLOADING' | 'SIZE_CAP' | 'STAGING_CAP' };

export interface ClearDataResult {
  cleared: boolean;
  cancelled: number;
  discarded: number;
  /** The caller must also clear cookies/cache/storage in the WebView profile. */
  needsProfileClear: boolean;
}

export const MAX_QUEUED_ACTIONS = 8;
export const MAX_ACTION_HISTORY = 20;
export const MAX_STAGED_DOWNLOADS = 5;
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_STAGED_DOWNLOAD_BYTES = 250 * 1024 * 1024;

function positiveInt(value: unknown, fallback: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function cleanId(value: unknown): string | null {
  const id = String(value ?? '').trim();
  if (!id || id.length > 128) return null;
  if (/[\u0000-\u001f\u007f]/.test(id)) return null;
  return id;
}

export class BrowserController {
  private pageState?: BrowserPage;
  private owner: ControlOwner = 'agent';
  private epoch = 0;
  private actions: BrowserAction[] = [];
  private downloadsState: DownloadRecord[] = [];
  private readonly now: () => number;
  private readonly actionTimeoutMs: number;
  private readonly maxQueue: number;
  private readonly maxHistory: number;

  constructor(options: BrowserControllerOptions = {}) {
    this.now = options.now ?? Date.now;
    this.actionTimeoutMs = positiveInt(options.actionTimeoutMs, LIMITS.browserActionTimeoutMs);
    this.maxQueue = positiveInt(options.maxQueue, MAX_QUEUED_ACTIONS);
    this.maxHistory = positiveInt(options.maxHistory, MAX_ACTION_HISTORY);
  }

  page(): BrowserPage | undefined {
    return this.pageState ? { ...this.pageState } : undefined;
  }

  control(): ControlOwner {
    return this.owner;
  }

  controlEpoch(): number {
    return this.epoch;
  }

  /** Active (queued/executing) and recent actions, oldest first. */
  actionsSnapshot(): BrowserAction[] {
    return this.actions.map((action) => ({ ...action }));
  }

  active(): BrowserAction[] {
    return this.actions.filter((action) => action.state === 'queued' || action.state === 'executing');
  }

  private move(action: BrowserAction, next: BrowserActionState): void {
    assertTransition(BROWSER_ACTION_MACHINE, action.state, next);
    action.state = next;
    if (next !== 'queued' && next !== 'executing') action.finishedAt = this.now();
  }

  private trimHistory(): void {
    const finished = this.actions.filter((action) => action.state !== 'queued' && action.state !== 'executing');
    const excess = finished.length - this.maxHistory;
    if (excess <= 0) return;
    const drop = new Set(finished.slice(0, excess).map((action) => action.id));
    this.actions = this.actions.filter((action) => !drop.has(action.id));
  }

  /**
   * A new page (navigation/reload). Its generation is authoritative: queued
   * actions target the old page and are cancelled, an in-flight action is
   * fenced as stale, and refs from the old page stop resolving.
   */
  openPage(input: { url: string; generation: number }): { cancelled: number; fenced: number } {
    const generation = Math.max(0, Math.floor(Number(input.generation) || 0));
    let cancelled = 0;
    let fenced = 0;
    for (const action of this.actions) {
      if (action.state === 'queued') {
        this.move(action, 'cancelled');
        cancelled += 1;
      } else if (action.state === 'executing') {
        this.move(action, 'stale');
        fenced += 1;
      }
    }
    this.pageState = {
      url: String(input.url ?? '').trim().slice(0, 2048),
      generation,
      openedAt: this.now(),
    };
    this.trimHistory();
    return { cancelled, fenced };
  }

  /** The page is gone: everything in flight is cancelled. */
  closePage(): { cancelled: number } {
    let cancelled = 0;
    for (const action of this.actions) {
      if (action.state === 'queued' || action.state === 'executing') {
        this.move(action, 'cancelled');
        cancelled += 1;
      }
    }
    this.pageState = undefined;
    this.trimHistory();
    return { cancelled };
  }

  /**
   * The user interacted with the page. Automation is fenced until the user
   * gives control back; queued work is cancelled, the in-flight action is
   * marked taken over.
   */
  takeOver(): TakeoverResult {
    this.owner = 'user';
    this.epoch += 1;
    let fenced = 0;
    for (const action of this.actions) {
      if (action.state === 'queued') {
        this.move(action, 'cancelled');
        fenced += 1;
      } else if (action.state === 'executing') {
        this.move(action, 'user_taken_over');
        fenced += 1;
      }
    }
    this.trimHistory();
    return { epoch: this.epoch, fenced };
  }

  /** Explicit user choice: the agent may drive the page again. */
  resumeAgent(): number {
    this.owner = 'agent';
    return this.epoch;
  }

  enqueue(input: BrowserActionInput): EnqueueResult {
    const id = cleanId(input.id);
    if (!id) return { ok: false, code: 'DUPLICATE' };
    if (!this.pageState) return { ok: false, code: 'NO_PAGE' };
    if (this.owner !== 'agent') return { ok: false, code: 'USER_IN_CONTROL' };
    if (this.active().length >= this.maxQueue) return { ok: false, code: 'FULL' };
    if (this.actions.some((action) => action.id === id)) return { ok: false, code: 'DUPLICATE' };
    if (Math.floor(Number(input.generation)) !== this.pageState.generation) return { ok: false, code: 'STALE' };
    const action: BrowserAction = {
      id,
      tool: input.tool,
      generation: this.pageState.generation,
      state: 'queued',
      enqueuedAt: this.now(),
    };
    this.actions.push(action);
    return { ok: true, action: { ...action } };
  }

  /**
   * Start the next queued action, if nothing is in flight and the agent has
   * control. Queued actions whose page generation is gone are marked stale and
   * skipped.
   */
  startNext(): BrowserAction | undefined {
    if (!this.pageState || this.owner !== 'agent') return undefined;
    if (this.actions.some((action) => action.state === 'executing')) return undefined;
    for (;;) {
      const next = this.actions.find((action) => action.state === 'queued');
      if (!next) return undefined;
      if (next.generation !== this.pageState.generation) {
        // Never executed against a different page: cancel, do not run.
        this.move(next, 'cancelled');
        continue;
      }
      this.move(next, 'executing');
      next.startedAt = this.now();
      return { ...next };
    }
  }

  /** True when the executing action has exceeded its timeout (and marks it). */
  tick(): BrowserAction | undefined {
    const running = this.actions.find((action) => action.state === 'executing');
    if (!running || running.startedAt === undefined) return undefined;
    if (this.now() - running.startedAt < this.actionTimeoutMs) return undefined;
    this.move(running, 'timeout');
    this.trimHistory();
    return { ...running };
  }

  /** The runtime finished the in-flight action. */
  complete(id: string): BrowserAction | undefined {
    const action = this.actions.find((item) => item.id === cleanId(id) && item.state === 'executing');
    if (!action) return undefined;
    this.move(action, 'done');
    this.trimHistory();
    return { ...action };
  }

  /** Cancel one queued or executing action. */
  cancel(id: string): BrowserAction | undefined {
    const action = this.actions.find(
      (item) => item.id === cleanId(id) && (item.state === 'queued' || item.state === 'executing'),
    );
    if (!action) return undefined;
    this.move(action, 'cancelled');
    this.trimHistory();
    return { ...action };
  }

  // -------------------------------------------------------------------------
  // Download staging
  // -------------------------------------------------------------------------

  stagedBytes(): number {
    return this.downloadsState
      .filter((item) => item.status === 'downloading' || item.status === 'completed')
      .reduce((sum, item) => sum + item.bytes, 0);
  }

  downloads(): DownloadRecord[] {
    return this.downloadsState.map((item) => ({ ...item }));
  }

  startDownload(input: { id: unknown; name: unknown }): DownloadStartResult {
    const id = cleanId(input.id);
    if (!id) return { ok: false, code: 'INVALID' };
    const name = safeEntryName(input.name);
    if (!name) return { ok: false, code: 'INVALID' };
    const existing = this.downloadsState.find((item) => item.id === id);
    if (existing) {
      if (existing.status === 'downloading' || existing.status === 'completed') {
        return { ok: false, code: 'DUPLICATE' };
      }
      // A finished record (failed/discarded/imported) may be retried with the same id.
      this.downloadsState = this.downloadsState.filter((item) => item.id !== id);
    }
    const active = this.downloadsState.filter(
      (item) => item.status === 'downloading' || item.status === 'completed',
    ).length;
    if (active >= MAX_STAGED_DOWNLOADS) return { ok: false, code: 'FULL' };
    if (this.stagedBytes() >= MAX_STAGED_DOWNLOAD_BYTES) return { ok: false, code: 'NO_SPACE' };
    const record: DownloadRecord = {
      id,
      name,
      bytes: 0,
      status: 'downloading',
      startedAt: this.now(),
    };
    this.downloadsState.push(record);
    return { ok: true, download: { ...record } };
  }

  appendDownload(id: string, bytes: number): DownloadAppendResult {
    const record = this.downloadsState.find((item) => item.id === cleanId(id));
    if (!record) return { ok: false, code: 'NOT_FOUND' };
    if (record.status !== 'downloading') return { ok: false, code: 'NOT_DOWNLOADING' };
    const amount = Math.floor(Number(bytes));
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, code: 'NOT_DOWNLOADING' };
    if (record.bytes + amount > MAX_DOWNLOAD_BYTES) {
      record.status = 'failed';
      record.reason = 'download size cap exceeded';
      return { ok: false, code: 'SIZE_CAP' };
    }
    if (this.stagedBytes() + amount > MAX_STAGED_DOWNLOAD_BYTES) {
      record.status = 'failed';
      record.reason = 'browser staging cap exceeded';
      return { ok: false, code: 'STAGING_CAP' };
    }
    record.bytes += amount;
    return { ok: true, bytes: record.bytes };
  }

  /** Verified completion: the `.part` file may now be renamed. */
  finishDownload(id: string, sha256: string, finalName?: unknown): DownloadRecord | undefined {
    const record = this.downloadsState.find((item) => item.id === cleanId(id));
    if (!record || record.status !== 'downloading') return undefined;
    const hash = String(sha256 ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) return undefined;
    record.status = 'completed';
    record.sha256 = hash;
    record.completedAt = this.now();
    record.finalName = safeEntryName(finalName) ?? record.name;
    return { ...record };
  }

  failDownload(id: string, reason: string): DownloadRecord | undefined {
    const record = this.downloadsState.find((item) => item.id === cleanId(id));
    if (!record || record.status !== 'downloading') return undefined;
    record.status = 'failed';
    record.reason = String(reason ?? '').slice(0, 200);
    return { ...record };
  }

  /** The download was imported into the Workspace; the staged copy can go. */
  markImported(id: string): boolean {
    const record = this.downloadsState.find((item) => item.id === cleanId(id));
    if (!record || record.status !== 'completed') return false;
    record.status = 'imported';
    return true;
  }

  discardDownload(id: string): boolean {
    const record = this.downloadsState.find((item) => item.id === cleanId(id));
    if (!record || record.status === 'imported' || record.status === 'discarded') return false;
    record.status = 'discarded';
    return true;
  }

  /**
   * Clear browsing data. Without confirmation nothing happens. With it, the
   * page lease ends, automation is fenced, actions are cancelled and staged
   * downloads are discarded; the caller still has to clear the native profile.
   */
  clearData(input: { confirm: boolean }): ClearDataResult {
    if (!input.confirm) {
      return { cleared: false, cancelled: 0, discarded: 0, needsProfileClear: false };
    }
    const takeover = this.takeOver();
    const { cancelled } = this.closePage();
    let discarded = 0;
    for (const record of this.downloadsState) {
      if (record.status !== 'imported' && record.status !== 'discarded') {
        record.status = 'discarded';
        discarded += 1;
      }
    }
    return {
      cleared: true,
      cancelled: cancelled + takeover.fenced,
      discarded,
      needsProfileClear: true,
    };
  }
}

/**
 * Loopback RPC client.
 *
 * Proves the RPC contract is sufficient to implement the real client before a
 * single line of Kotlin exists:
 *
 *  - `LoopbackEngine` is an in-memory engine that answers validated RPC
 *    requests and records every method it was called with;
 *  - `LoopbackTerminalClient` implements TerminalClient by turning each method
 *    into an RpcRequest (validated), calling the engine, and validating the
 *    response (operation id, typed error) before returning it;
 *  - `SessionEventCursor` consumes (engineEpoch, seq) events, applies session
 *    payloads, and reports duplicates/gaps/epoch changes exactly as the real
 *    client must.
 *
 * Nothing here is wired into the app: it is a contract harness for the AIDL
 * implementation and the smoke checks.
 */
import { LIMITS, PROTOCOL_VERSION, type ErrorCode } from './protocol';
import {
  rpcError,
  validateEngineEvent,
  validateRpcRequest,
  validateRpcResponse,
  type EngineEvent,
  type EngineSnapshot,
  type EventCursor,
  type EventValidation,
  type RpcEventType,
  type RpcMethod,
  type RpcRequest,
  type RpcResponse,
} from './rpc';
import type {
  CloseResult,
  InputArgs,
  InputResult,
  ListResult,
  ReadArgs,
  ReadResult,
  SessionArgs,
  SessionFacts,
  SessionSummary,
  SignalResult,
  StartArgs,
  StartResult,
  WaitArgs,
  WaitResult,
} from './contract';
import { RpcCallError } from './rpcError';
import type { DismissResult, InboxFile, OutboxBatch, StageInboxResult, TerminalClient } from './client';
import type {
  PackActionArgs,
  PackCancelArgs,
  PackCancelResult,
  PackJobResult,
  PackListResult,
  PackSummary,
} from './packManager';
import { BROWSER_ACTIONS, type BrowserAction } from '../browser/browserRpc';
import type { BrowserActionResult, BrowserClient, BrowserScreenshot } from '../browser/client';
import type { ApprovalDecisionArgs, ApprovalListResult, ApprovalRequestArgs } from './approvalViewModel';
import type { ApprovalRequest } from './approvals';
import type { StorageSnapshot } from '../storage/storageBreakdown';
import type { SettingsSnapshot, SettingsUpdateArgs } from './settingsSync';
import type { RootfsStatus } from './rootfs';
import {
  buildAppUrl,
  isValidAppId,
  type AppActionArgs,
  type AppDeleteResult,
  type AppListResult,
  type AppLogsArgs,
  type AppLogsResult,
  type AppStartArgs,
  type AppStartResult,
  type ManagedAppSummary,
} from './apps';

function ok<T>(operationId: string, result: T): RpcResponse<T> {
  return { operationId, ok: true, result };
}

function fail(operationId: string, code: ErrorCode, message: string): RpcResponse {
  return { operationId, ok: false, error: rpcError(code, message) };
}

function summary(facts: SessionFacts): SessionSummary {
  return {
    sessionId: facts.sessionId,
    owner: facts.owner,
    mode: facts.mode,
    status: facts.status,
    control: facts.control,
    cwd: facts.cwd ?? '/home/smar',
    ...(facts.label ? { label: facts.label } : {}),
    ...(facts.exitCode !== undefined ? { exitCode: facts.exitCode } : {}),
  };
}

interface EngineSession {
  facts: SessionFacts;
  /** Output not yet handed to a reader. */
  output: string;
  cursor: number;
}

/** In-memory engine behind the RPC contract. */
export class LoopbackEngine {
  epoch = 'epoch-1';
  readonly calls: RpcMethod[] = [];
  readonly acks: Array<{ batchId: string; importIds: string[] }> = [];
  private seq = 0;
  private nextSession = 1;
  private sessions = new Map<string, EngineSession>();
  private eventLog: EngineEvent[] = [];
  private outbox: OutboxBatch[] = [];
  private outboxBytes = new Map<string, Uint8Array>();
  private inboxCount = 0;
  private packs = new Map<string, PackSummary>();
  private packsBudget = 2 * 1024 * 1024 * 1024;
  private packJobs = new Map<string, PackJobResult>();
  private nextPackJob = 1;
  private browserUrl: string | undefined;
  private browserGeneration = 0;
  private browserClosed = true;
  private approvals = new Map<string, ApprovalRequest>();
  private approvalClock = 1_000_000;
  private storage: StorageSnapshot = { areas: [], reservedBytes: 0, budgetBytes: 2 * 1024 * 1024 * 1024 };
  private rootfs: RootfsStatus = { state: 'idle', busy: false };
  private diagnostics: Record<string, unknown> = {
    kind: 'smar-engine-diagnostics',
    version: 1,
    generatedAt: 1,
    engine: { version: 'loopback', protocolVersion: PROTOCOL_VERSION, epoch: 'epoch-1' },
    logs: { discarded: 0, lines: [] },
    audit: { discarded: 0, entries: [] },
    sessions: [],
    storage: { areas: [], reservedBytes: 0, budgetBytes: 0, totalBytes: 0 },
  };
  private apps = new Map<string, { summary: ManagedAppSummary; logs: string[]; failWithLogs?: string }>();
  private nextAppPort = 41000;
  private settingsState: SettingsSnapshot = {
    epoch: 'epoch-1',
    protocolVersion: PROTOCOL_VERSION,
    settings: {
      terminalEnabled: true,
      browserAutomation: false,
      maxSessions: 4,
      storageBudgetBytes: 2 * 1024 * 1024 * 1024,
    },
    updatedAt: 1,
  };

  private emit(type: RpcEventType, payload: Record<string, unknown>): void {
    this.seq += 1;
    this.eventLog.push({ engineEpoch: this.epoch, seq: this.seq, type, payload });
  }

  events(): EngineEvent[] {
    return this.eventLog.map((event) => ({ ...event }));
  }

  snapshot(): EngineSnapshot {
    return {
      engineEpoch: this.epoch,
      seq: this.seq,
      protocolVersion: PROTOCOL_VERSION,
      engineVersion: 'loopback',
      sessions: [...this.sessions.values()].map((session) => summary(session.facts)),
    };
  }

  /** Test helper: the user grabbed control of a session. */
  setControl(sessionId: string, control: 'user' | 'agent'): void {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`No session ${sessionId}`);
    session.facts.control = control;
    this.emit('session', { ...summary(session.facts) } as unknown as Record<string, unknown>);
  }

  /** Test helper: a pack as the engine would list it. */
  seedPack(pack: PackSummary): void {
    this.packs.set(pack.packId, { ...pack });
  }

  private packList(): PackListResult {
    const packs = [...this.packs.values()].sort((a, b) => a.packId.localeCompare(b.packId));
    return {
      packs: packs.map((pack) => ({ ...pack })),
      installedBytes: packs.filter((pack) => pack.state === 'installed' || pack.state === 'broken')
        .reduce((sum, pack) => sum + pack.installedBytes, 0),
      reservedBytes: 0,
      budgetBytes: this.packsBudget,
      jobs: [...this.packJobs.values()].map((job) => ({ ...job })),
      catalog: {
        configured: true,
        source: 'pack-catalog.json',
        pinnedSha256: 'a'.repeat(64),
        packCount: packs.length,
      },
    };
  }

  /** Test helper: a job in a chosen state (for cancellation UI). */
  seedPackJob(job: PackJobResult): void {
    this.packJobs.set(job.jobId, { ...job });
  }

  /** Test helper: seed a managed app in LoopbackEngine. */
  seedApp(app: Partial<ManagedAppSummary> & { appId: string; failWithLogs?: string }): void {
    const summary: ManagedAppSummary = {
      appId: app.appId,
      name: app.name ?? app.appId,
      ...(app.description ? { description: app.description } : {}),
      status: app.status ?? 'stopped',
      ...(app.port !== undefined ? { port: app.port } : {}),
      ...(app.url ? { url: app.url } : {}),
      cwd: app.cwd ?? `/home/smar/apps/${app.appId}`,
      healthPath: app.healthPath ?? '/',
      ...(app.agentId ? { agentId: app.agentId } : {}),
    };
    this.apps.set(app.appId, {
      summary,
      logs: app.failWithLogs ? app.failWithLogs.split('\n') : [`[${app.appId}] seeded`],
      ...(app.failWithLogs ? { failWithLogs: app.failWithLogs } : {}),
    });
  }

  /** Test helper: simulate Android killing background app processes. */
  killAllApps(): void {
    for (const entry of this.apps.values()) {
      if (entry.summary.status === 'running') {
        entry.summary = {
          ...entry.summary,
          status: 'stopped',
          port: undefined,
          url: undefined,
          pid: undefined,
        };
      }
    }
  }

  /** Test helper: the diagnostics bundle the engine would build. */
  seedDiagnostics(bundle: Record<string, unknown>): void {
    this.diagnostics = bundle;
  }

  /** Test helper: the mirrored settings the engine reports. */
  seedSettings(snapshot: SettingsSnapshot): void {
    this.settingsState = { ...snapshot, settings: { ...snapshot.settings } };
  }

  private settingsJson(): SettingsSnapshot {
    return {
      ...this.settingsState,
      settings: { ...this.settingsState.settings },
      ...(this.settingsState.rootfs ? { rootfs: { ...this.settingsState.rootfs } } : {}),
    };
  }

  /** Test helper: the storage report the engine would compute. */
  seedStorage(snapshot: StorageSnapshot): void {
    this.storage = {
      areas: snapshot.areas.map((area) => ({ ...area })),
      reservedBytes: snapshot.reservedBytes,
      budgetBytes: snapshot.budgetBytes,
    };
  }

  /** Test helper: stage an outbox batch the bridge can import. */
  seedOutbox(batchId: string, files: OutboxBatch['files'], bytes: Map<string, Uint8Array>): void {
    this.outbox.push({ batchId, files, createdAt: 1 });
    for (const [name, value] of bytes) this.outboxBytes.set(`${batchId}/${name}`, value);
  }

  async handle(request: RpcRequest): Promise<RpcResponse> {
    this.calls.push(request.method);
    const op = request.operationId;
    const params = request.params;
    try {
      switch (request.method) {
        case 'hello':
          return ok(op, { protocolVersion: PROTOCOL_VERSION, engineVersion: 'loopback' });
        case 'ping':
          return ok(op, { at: this.seq });
        case 'snapshot':
          return ok(op, this.snapshot());
        case 'session.start': {
          const args = params as unknown as StartArgs;
          const sessionId = `s${this.nextSession}`;
          this.nextSession += 1;
          const facts: SessionFacts = {
            sessionId,
            owner: { kind: 'agent', agentId: 'builder' },
            mode: args.mode,
            status: args.mode === 'command' ? 'exited' : 'running',
            control: 'agent',
            cwd: args.cwd ?? '/home/smar',
            ...(args.label ? { label: args.label } : {}),
          };
          const output = args.command ? `$ ${args.command}\n` : '';
          this.sessions.set(sessionId, { facts, output, cursor: 1 });
          this.emit('session', { ...summary(facts) } as unknown as Record<string, unknown>);
          const result: StartResult = { sessionId, mode: args.mode, status: facts.status, cursor: 1, output };
          return ok(op, result);
        }
        case 'session.read': {
          const args = params as unknown as ReadArgs;
          const session = this.sessions.get(args.session_id);
          if (!session) return fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
          const output = session.output;
          session.output = '';
          session.cursor += 1;
          const result: ReadResult = {
            sessionId: args.session_id,
            output,
            cursor: session.cursor,
            status: session.facts.status,
            control: session.facts.control,
            ...(session.facts.status === 'exited' ? { exitCode: 0 } : {}),
          };
          return ok(op, result);
        }
        case 'session.wait': {
          const args = params as unknown as WaitArgs;
          const session = this.sessions.get(args.session_id);
          if (!session) return fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
          const result: WaitResult = {
            sessionId: args.session_id,
            status: session.facts.status,
            timedOut: session.facts.status === 'running',
            ...(session.facts.status === 'exited' ? { exitCode: 0 } : {}),
          };
          return ok(op, result);
        }
        case 'session.input': {
          const args = params as unknown as InputArgs;
          const session = this.sessions.get(args.session_id);
          if (!session) return fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
          if (session.facts.control === 'user') return fail(op, 'USER_IN_CONTROL', 'The user is in control.');
          session.output += args.text;
          session.cursor += 1;
          const result: InputResult = { sessionId: args.session_id, cursor: session.cursor, status: session.facts.status };
          return ok(op, result);
        }
        case 'session.interrupt':
        case 'session.kill':
        case 'session.close': {
          const args = params as unknown as SessionArgs;
          const session = this.sessions.get(args.session_id);
          if (!session) return fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
          const shown = summary(session.facts);
          if (request.method === 'session.close') {
            this.sessions.delete(args.session_id);
            this.emit('session', { ...shown, status: 'closed' } as unknown as Record<string, unknown>);
            const result: CloseResult = { sessionId: args.session_id, closed: true };
            return ok(op, result);
          }
          session.facts.status = request.method === 'session.kill' ? 'killed' : 'running';
          this.emit('session', { ...summary(session.facts) } as unknown as Record<string, unknown>);
          const result: SignalResult = { sessionId: args.session_id, status: session.facts.status };
          return ok(op, result);
        }
        case 'session.list': {
          const result: ListResult = { sessions: [...this.sessions.values()].map((session) => summary(session.facts)) };
          return ok(op, result);
        }
        case 'session.facts': {
          const args = params as unknown as SessionArgs;
          const session = this.sessions.get(args.session_id);
          return session ? ok(op, session.facts) : fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
        }
        case 'session.control': {
          const args = params as unknown as { session_id: string; control: 'user' | 'agent' };
          const session = this.sessions.get(args.session_id);
          if (!session) return fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
          if (args.control !== 'user' && args.control !== 'agent') {
            return fail(op, 'FAILED', 'control must be "user" or "agent".');
          }
          session.facts.control = args.control;
          this.emit('session', { ...summary(session.facts) } as unknown as Record<string, unknown>);
          return ok(op, session.facts);
        }
        case 'session.dismiss': {
          const args = params as unknown as SessionArgs;
          if (this.sessions.has(args.session_id)) {
            return fail(op, 'FAILED', 'Close the live session first.');
          }
          return fail(op, 'NOT_FOUND', `No session ${args.session_id}.`);
        }
        case 'bridge.stageInbox': {
          const args = params as unknown as { files: InboxFile[] };
          if (!Array.isArray(args.files) || !args.files.length) return fail(op, 'FAILED', 'No files.');
          this.inboxCount += 1;
          const batchId = `in-${this.inboxCount}`;
          const bytes = args.files.reduce((sum, file) => sum + (file.bytes?.length ?? 0), 0);
          const result: StageInboxResult = { batchId, files: args.files.length, bytes, path: `/home/smar/inbox/${batchId}` };
          return ok(op, result);
        }
        case 'bridge.listOutbox':
          return ok(op, this.outbox.map((batch) => ({ ...batch })));
        case 'bridge.fetchOutboxFile': {
          const args = params as unknown as { batchId: string; name: string };
          return ok(op, this.outboxBytes.get(`${args.batchId}/${args.name}`) ?? null);
        }
        case 'bridge.ackOutbox': {
          const args = params as unknown as { batchId: string; importIds: string[] };
          this.acks.push(args);
          return ok(op, { acked: args.importIds.length });
        }
        case 'pack.list':
          return ok(op, this.packList());
        case 'pack.install': {
          const args = params as unknown as PackActionArgs;
          const pack = this.packs.get(args?.packId);
          if (!pack) return fail(op, 'NOT_FOUND', `Unknown pack ${String(args?.packId)}.`);
          if (pack.state === 'installed') return fail(op, 'BUSY', `Pack ${pack.packId} is installed.`);
          pack.state = 'installed';
          const result: PackJobResult = { jobId: `pack-job-${this.nextPackJob++}`, packId: pack.packId, kind: 'install', state: 'done', packState: pack.state };
          this.packJobs.set(result.jobId, result);
          return ok(op, result);
        }
        case 'pack.remove': {
          const args = params as unknown as PackActionArgs;
          const pack = this.packs.get(args?.packId);
          if (!pack) return fail(op, 'NOT_FOUND', `Unknown pack ${String(args?.packId)}.`);
          if (pack.state !== 'installed' && pack.state !== 'broken') {
            return fail(op, 'BUSY', `Pack ${pack.packId} is ${pack.state}.`);
          }
          pack.state = 'removed';
          const result: PackJobResult = { jobId: `pack-job-${this.nextPackJob++}`, packId: pack.packId, kind: 'remove', state: 'done', packState: pack.state };
          this.packJobs.set(result.jobId, result);
          return ok(op, result);
        }
        case 'pack.cancel': {
          const args = params as unknown as PackCancelArgs;
          const job = this.packJobs.get(args?.jobId);
          const cancelled = Boolean(job && job.state !== 'done' && job.state !== 'failed' && job.state !== 'cancelled');
          if (job && cancelled) job.state = 'cancelled';
          const result: PackCancelResult = { jobId: String(args?.jobId), cancelled };
          return ok(op, result);
        }
        case 'browser.action': {
          const args = params as unknown as { action: BrowserAction; args: Record<string, unknown> };
          if (!args || !BROWSER_ACTIONS.includes(args.action)) {
            return fail(op, 'FAILED', `Unknown browser action ${String(args?.action)}.`);
          }
          if (args.action === 'open') {
            const url = String(args.args?.url ?? '').trim();
            if (!/^https?:\/\/[^\s]+$/i.test(url)) return fail(op, 'FAILED', 'The URL must be http or https.');
            this.browserUrl = url;
            this.browserGeneration += 1;
            this.browserClosed = false;
            return ok(op, { url, generation: this.browserGeneration, note: 'Opened' });
          }
          if (this.browserClosed) return fail(op, 'FAILED', 'The browser is closed.');
          if (args.action === 'close') {
            this.browserClosed = true;
            return ok(op, { closed: true });
          }
          if (args.action === 'screenshot') {
            return ok(op, { image: 'data:image/png;base64,AA==', note: 'Shot' });
          }
          return ok(op, {
            url: this.browserUrl,
            generation: this.browserGeneration,
            note: args.action === 'snapshot' ? 'Snapshot' : args.action,
          });
        }
        case 'rootfs.status':
          return ok(op, this.rootfs);
        case 'rootfs.provision': {
          if (this.rootfs.state === 'ready' || this.rootfs.busy) {
            return fail(op, 'BUSY', 'The Linux environment setup is already running or complete.');
          }
          this.rootfs = { state: 'ready', busy: false, activeVersion: '1.0', activeSchema: 1, jobId: 'rootfs-1' };
          return ok(op, this.rootfs);
        }
        case 'storage.breakdown':
          return ok(op, {
            areas: this.storage.areas.map((area) => ({ ...area })),
            reservedBytes: this.storage.reservedBytes,
            budgetBytes: this.storage.budgetBytes,
          });
        case 'settings.get':
          return ok(op, this.settingsJson());
        case 'diagnostics.export':
          return ok(op, this.diagnostics);
        case 'settings.update': {
          const args = params as unknown as SettingsUpdateArgs;
          const current = this.settingsState.settings;
          this.settingsState = {
            ...this.settingsState,
            settings: {
              terminalEnabled: typeof args?.terminalEnabled === 'boolean' ? args.terminalEnabled : current.terminalEnabled,
              browserAutomation: typeof args?.browserAutomation === 'boolean' ? args.browserAutomation : current.browserAutomation,
              maxSessions: Math.min(
                LIMITS.maxSessions,
                Math.max(1, Math.floor(Number(args?.maxSessions) || current.maxSessions)),
              ),
              storageBudgetBytes: Math.min(
                8 * 1024 * 1024 * 1024,
                Math.max(256 * 1024 * 1024, Math.floor(Number(args?.storageBudgetBytes) || current.storageBudgetBytes)),
              ),
            },
            updatedAt: this.settingsState.updatedAt + 1,
          };
          return ok(op, this.settingsJson());
        }
        case 'approval.list':
          return ok(op, { requests: [...this.approvals.values()].map((request) => ({ ...request })) });
        case 'approval.request': {
          const args = params as unknown as ApprovalRequestArgs;
          const approvalId = String(args?.approvalId ?? '').trim();
          const requestHash = String(args?.requestHash ?? '').trim();
          if (!approvalId || !requestHash) return fail(op, 'FAILED', 'approvalId and requestHash are required.');
          if (this.approvals.has(approvalId)) return fail(op, 'BUSY', `Approval ${approvalId} already exists.`);
          const request: ApprovalRequest = {
            approvalId,
            kind: args.kind,
            requestHash,
            summary: String(args.summary ?? '').slice(0, 200),
            state: 'pending',
            createdAt: this.approvalClock,
            expiresAt: this.approvalClock + Math.min(60 * 60_000, Math.max(1_000, Number(args.ttlMs) || 5 * 60_000)),
            consumed: false,
          };
          this.approvals.set(approvalId, request);
          return ok(op, { ...request });
        }
        case 'approval.decide': {
          const args = params as unknown as ApprovalDecisionArgs;
          const request = this.approvals.get(String(args?.approvalId ?? ''));
          if (!request) return fail(op, 'NOT_FOUND', 'No such approval.');
          if (request.state !== 'pending') return fail(op, 'FAILED', 'The approval is not pending.');
          if (String(args?.requestHash ?? '') !== request.requestHash) {
            request.state = 'invalidated';
            return fail(op, 'INVALIDATED', 'The target changed; the request was invalidated.');
          }
          request.state = args.decision === 'approved' ? 'approved' : 'denied';
          return ok(op, { ...request });
        }
        case 'app.list':
          return ok(op, {
            apps: [...this.apps.values()]
              .map((entry) => ({ ...entry.summary }))
              .sort((a, b) => a.appId.localeCompare(b.appId)),
          });
        case 'app.start':
        case 'app.restart': {
          const appId = String(params.appId ?? params.app_id ?? '').trim();
          if (!isValidAppId(appId)) {
            return fail(op, 'FAILED', `Invalid appId "${appId}".`);
          }
          const existing = this.apps.get(appId);
          if (request.method === 'app.start' && existing?.summary.status === 'running' && existing.summary.port) {
            existing.summary.lastActiveAt = Date.now();
            return ok(op, {
              ...existing.summary,
              alreadyRunning: true,
              logs: existing.logs.join('\n'),
            });
          }
          if (existing?.failWithLogs) {
            existing.summary = {
              ...existing.summary,
              status: 'crashed',
              port: undefined,
              url: undefined,
              exitCode: 1,
              error: 'App exited during startup (code 1).',
            };
            return fail(op, 'FAILED', `App exited during startup (code 1).\nStartup logs:\n${existing.failWithLogs}`);
          }
          if (!existing && !params.command) {
            return fail(op, 'NOT_FOUND', `App "${appId}" not found at /home/smar/apps/${appId}/smar-app.json.`);
          }
          const port = this.nextAppPort++;
          const url = buildAppUrl(port);
          const now = Date.now();
          const summary: ManagedAppSummary = {
            appId,
            name: String(params.name ?? existing?.summary.name ?? appId),
            ...(params.description || existing?.summary.description
              ? { description: String(params.description ?? existing?.summary.description) }
              : {}),
            status: 'running',
            port,
            url,
            pid: port,
            cwd: String(params.cwd ?? existing?.summary.cwd ?? `/home/smar/apps/${appId}`),
            healthPath: String(params.healthPath ?? params.health_path ?? existing?.summary.healthPath ?? '/'),
            startedAt: now,
            lastActiveAt: now,
            ...(params.agentId || existing?.summary.agentId
              ? { agentId: String(params.agentId ?? existing?.summary.agentId) }
              : {}),
          };
          const logs = [`[${appId}] listening on ${url}`];
          this.apps.set(appId, { summary, logs });
          return ok(op, { ...summary, alreadyRunning: false, logs: logs.join('\n') });
        }
        case 'app.stop': {
          const appId = String(params.appId ?? params.app_id ?? '').trim();
          const entry = this.apps.get(appId);
          if (!entry) return fail(op, 'NOT_FOUND', `App "${appId}" not found.`);
          entry.summary = { ...entry.summary, status: 'stopped', port: undefined, url: undefined, pid: undefined };
          return ok(op, { ...entry.summary });
        }
        case 'app.status': {
          const appId = String(params.appId ?? params.app_id ?? '').trim();
          const entry = this.apps.get(appId);
          if (!entry) return fail(op, 'NOT_FOUND', `App "${appId}" not found.`);
          return ok(op, { ...entry.summary });
        }
        case 'app.logs': {
          const appId = String(params.appId ?? params.app_id ?? '').trim();
          const entry = this.apps.get(appId);
          if (!entry) return fail(op, 'NOT_FOUND', `App "${appId}" not found.`);
          const tail = Math.max(1, Math.min(400, Number(params.tailLines ?? params.tail_lines) || 100));
          const lines = entry.logs.slice(-tail);
          return ok(op, {
            appId,
            status: entry.summary.status,
            lines,
            text: lines.join('\n'),
          });
        }
        case 'app.touch': {
          const appId = String(params.appId ?? params.app_id ?? '').trim();
          const entry = this.apps.get(appId);
          if (!entry) return fail(op, 'NOT_FOUND', `App "${appId}" not found.`);
          if (entry.summary.status === 'running') entry.summary.lastActiveAt = Date.now();
          return ok(op, { ...entry.summary });
        }
        case 'app.delete': {
          const appId = String(params.appId ?? params.app_id ?? '').trim();
          const existed = this.apps.delete(appId);
          return ok(op, { appId, deleted: existed });
        }
        default:
          return fail(op, 'FAILED', `Unknown method ${String(request.method)}.`);
      }
    } catch (error) {
      return fail(op, 'FAILED', (error as Error)?.message ?? 'loopback engine error');
    }
  }
}

export { RpcCallError };

/**
 * TerminalClient implemented over the RPC contract. Every call is validated
 * on the way out and the response on the way back, exactly like the real
 * Binder client must do.
 */
export class LoopbackTerminalClient implements TerminalClient {
  private nextOperation = 1;

  constructor(private readonly engine: LoopbackEngine) {}

  private async call<T>(method: RpcMethod, params: unknown): Promise<T> {
    const request: RpcRequest = {
      operationId: `op-${this.nextOperation}`,
      method,
      params: (params ?? {}) as Record<string, unknown>,
    };
    this.nextOperation += 1;
    const validated = validateRpcRequest(request);
    if (!validated.ok) throw new RpcCallError('FAILED', validated.error);
    const response = validateRpcResponse(await this.engine.handle(validated.value), request.operationId);
    if (!response.ok) throw new RpcCallError('FAILED', response.error);
    if (!response.value.ok) throw new RpcCallError(response.value.error.code, response.value.error.message);
    return response.value.result as T;
  }

  start(args: StartArgs): Promise<StartResult> {
    return this.call<StartResult>('session.start', args);
  }

  read(args: ReadArgs): Promise<ReadResult> {
    return this.call<ReadResult>('session.read', args);
  }

  wait(args: WaitArgs): Promise<WaitResult> {
    return this.call<WaitResult>('session.wait', args);
  }

  input(args: InputArgs): Promise<InputResult> {
    return this.call<InputResult>('session.input', args);
  }

  interrupt(args: SessionArgs): Promise<SignalResult> {
    return this.call<SignalResult>('session.interrupt', args);
  }

  kill(args: SessionArgs): Promise<SignalResult> {
    return this.call<SignalResult>('session.kill', args);
  }

  list(): Promise<ListResult> {
    return this.call<ListResult>('session.list', {});
  }

  close(args: SessionArgs): Promise<CloseResult> {
    return this.call<CloseResult>('session.close', args);
  }

  async session(sessionId: string): Promise<SessionFacts | undefined> {
    try {
      return await this.call<SessionFacts>('session.facts', { session_id: sessionId });
    } catch (error) {
      if (error instanceof RpcCallError && error.code === 'NOT_FOUND') return undefined;
      throw error;
    }
  }

  setControl(args: { session_id: string; control: 'user' | 'agent' }): Promise<SessionFacts> {
    return this.call<SessionFacts>('session.control', args);
  }

  dismissSession(args: SessionArgs): Promise<DismissResult> {
    return this.call<DismissResult>('session.dismiss', args);
  }

  stageInbox(input: { files: InboxFile[] }): Promise<StageInboxResult> {
    return this.call<StageInboxResult>('bridge.stageInbox', input);
  }

  listOutbox(): Promise<OutboxBatch[]> {
    return this.call<OutboxBatch[]>('bridge.listOutbox', {});
  }

  fetchOutboxFile(input: { batchId: string; name: string }): Promise<Uint8Array | null> {
    return this.call<Uint8Array | null>('bridge.fetchOutboxFile', input);
  }

  async ackOutbox(input: { batchId: string; importIds: string[] }): Promise<void> {
    await this.call<{ acked: number }>('bridge.ackOutbox', input);
  }

  listPacks(): Promise<PackListResult> {
    return this.call<PackListResult>('pack.list', {});
  }

  installPack(args: PackActionArgs): Promise<PackJobResult> {
    return this.call<PackJobResult>('pack.install', args);
  }

  removePack(args: PackActionArgs): Promise<PackJobResult> {
    return this.call<PackJobResult>('pack.remove', args);
  }

  cancelPack(args: PackCancelArgs): Promise<PackCancelResult> {
    return this.call<PackCancelResult>('pack.cancel', args);
  }

  listApprovals(): Promise<ApprovalListResult> {
    return this.call<ApprovalListResult>('approval.list', {});
  }

  requestApproval(args: ApprovalRequestArgs): Promise<ApprovalRequest> {
    return this.call<ApprovalRequest>('approval.request', args);
  }

  decideApproval(args: ApprovalDecisionArgs): Promise<ApprovalRequest> {
    return this.call<ApprovalRequest>('approval.decide', args);
  }

  rootfsStatus(): Promise<RootfsStatus> {
    return this.call<RootfsStatus>('rootfs.status', {});
  }

  provisionRootfs(): Promise<RootfsStatus> {
    return this.call<RootfsStatus>('rootfs.provision', {});
  }

  storageBreakdown(): Promise<unknown> {
    return this.call<unknown>('storage.breakdown', {});
  }

  getSettings(): Promise<unknown> {
    return this.call<unknown>('settings.get', {});
  }

  updateSettings(args: SettingsUpdateArgs): Promise<unknown> {
    return this.call<unknown>('settings.update', args);
  }

  exportDiagnostics(): Promise<unknown> {
    return this.call<unknown>('diagnostics.export', {});
  }

  listApps(): Promise<AppListResult> {
    return this.call<AppListResult>('app.list', {});
  }

  startApp(args: AppStartArgs): Promise<AppStartResult> {
    return this.call<AppStartResult>('app.start', args);
  }

  stopApp(args: AppActionArgs): Promise<ManagedAppSummary> {
    return this.call<ManagedAppSummary>('app.stop', args);
  }

  restartApp(args: AppStartArgs): Promise<AppStartResult> {
    return this.call<AppStartResult>('app.restart', args);
  }

  appStatus(args: AppActionArgs): Promise<ManagedAppSummary> {
    return this.call<ManagedAppSummary>('app.status', args);
  }

  appLogs(args: AppLogsArgs): Promise<AppLogsResult> {
    return this.call<AppLogsResult>('app.logs', args);
  }

  touchApp(args: AppActionArgs): Promise<ManagedAppSummary> {
    return this.call<ManagedAppSummary>('app.touch', args);
  }

  deleteApp(args: AppActionArgs): Promise<AppDeleteResult> {
    return this.call<AppDeleteResult>('app.delete', args);
  }
}

/** BrowserClient over the same RPC harness (the real one is the WebView runtime). */
export class LoopbackBrowserClient implements BrowserClient {
  private nextOperation = 1;

  constructor(private readonly engine: LoopbackEngine) {}

  private async call<T>(action: BrowserAction, args: Record<string, unknown> = {}): Promise<T> {
    const request: RpcRequest = {
      operationId: `bop-${this.nextOperation}`,
      method: 'browser.action',
      params: { action, args },
    };
    this.nextOperation += 1;
    const validated = validateRpcRequest(request);
    if (!validated.ok) throw new RpcCallError('FAILED', validated.error);
    const response = validateRpcResponse(await this.engine.handle(validated.value), request.operationId);
    if (!response.ok) throw new RpcCallError('FAILED', response.error);
    if (!response.value.ok) throw new RpcCallError(response.value.error.code, response.value.error.message);
    return response.value.result as T;
  }

  open(url: string): Promise<BrowserActionResult> {
    return this.call('open', { url });
  }

  snapshot(): Promise<BrowserActionResult> {
    return this.call('snapshot');
  }

  click(ref: string): Promise<BrowserActionResult> {
    return this.call('click', { ref });
  }

  type(ref: string, text: string, submit?: boolean): Promise<BrowserActionResult> {
    return this.call('type', { ref, text, ...(submit ? { submit: true } : {}) });
  }

  press(key: string): Promise<BrowserActionResult> {
    return this.call('press', { key });
  }

  scroll(dx: number, dy: number): Promise<BrowserActionResult> {
    return this.call('scroll', { dx, dy });
  }

  wait(ms: number): Promise<BrowserActionResult> {
    return this.call('wait', { ms });
  }

  screenshot(): Promise<BrowserScreenshot> {
    return this.call('screenshot');
  }

  back(): Promise<BrowserActionResult> {
    return this.call('back');
  }

  async close(): Promise<void> {
    await this.call('close');
  }
}

/**
 * Consumer of engine events. It refuses to apply anything out of order:
 * duplicates are ignored, gaps and epoch changes require a snapshot reset.
 */
export class SessionEventCursor {
  private cursor?: EventCursor;
  private sessions = new Map<string, SessionSummary>();

  apply(raw: unknown): EventValidation {
    const result = validateEngineEvent(raw, this.cursor);
    if (!result.ok) return result;
    this.cursor = result.next;
    if (result.event.type === 'session' && result.event.payload) {
      const session = result.event.payload as unknown as SessionSummary;
      if (session.sessionId) this.sessions.set(session.sessionId, session);
    }
    return result;
  }

  /** After a gap or an epoch change: start again from the authoritative snapshot. */
  reset(snapshot: EngineSnapshot): void {
    this.cursor = { engineEpoch: snapshot.engineEpoch, lastSeq: snapshot.seq };
    this.sessions.clear();
    for (const session of snapshot.sessions) this.sessions.set(session.sessionId, session);
  }

  cursorState(): EventCursor | undefined {
    return this.cursor ? { ...this.cursor } : undefined;
  }

  sessionsSnapshot(): SessionSummary[] {
    return [...this.sessions.values()];
  }
}

/**
 * TerminalClient over the Power native bridge.
 *
 * The `SmarEngine` native module (AIDL client in the Power build) takes one
 * `call(method, envelope)` and returns the engine's JSON response envelope.
 * This class builds the same bounded RPC requests as the loopback and runs the
 * same contract validation on the way out and back, so a malformed or
 * mismatched response is a typed failure rather than a bad value.
 *
 * No-argument AIDL calls (snapshot, list, ...) answer with operation id
 * "local", so their operation id is not checked.
 */
function getNativeModules(): Record<string, SmarEngineBridge | undefined> {
  try {
    return (require('react-native').NativeModules ?? {}) as Record<string, SmarEngineBridge | undefined>;
  } catch {
    return {};
  }
}
import type {
  DismissResult,
  InboxFile,
  OutboxBatch,
  StageInboxResult,
  TerminalClient,
} from './client';
import type {
  CloseResult,
  InputArgs,
  InputResult,
  ListResult,
  ReadArgs,
  ReadResult,
  SessionArgs,
  SessionFacts,
  SignalResult,
  StartArgs,
  StartResult,
  WaitArgs,
  WaitResult,
} from './contract';
import type { RpcMethod, RpcRequest } from './rpc';
import { isNoParamMethod, validateRpcRequest, validateRpcResponse } from './rpc';
import { RpcCallError } from './rpcError';
import type { PackActionArgs, PackCancelArgs, PackCancelResult, PackJobResult, PackListResult } from './packManager';
import type { ApprovalDecisionArgs, ApprovalListResult, ApprovalRequestArgs } from './approvalViewModel';
import type { ApprovalRequest } from './approvals';
import type { SettingsUpdateArgs } from './settingsSync';
import { validateRootfsStatus, type RootfsStatus } from './rootfs';
import type {
  AppActionArgs,
  AppDeleteResult,
  AppListResult,
  AppLogsArgs,
  AppLogsResult,
  AppStartArgs,
  AppStartResult,
  ManagedAppSummary,
} from './apps';

export interface SmarEngineBridge {
  call(method: string, envelope: string | null): Promise<string | null>;
}

/** The native bridge, when this build provides it. */
export function engineBridge(): SmarEngineBridge | undefined {
  const modules = getNativeModules();
  const bridge = modules.SmarEngine;
  return bridge && typeof bridge.call === 'function' ? bridge : undefined;
}

export class NativeTerminalClient implements TerminalClient {
  private nextOperation = 1;

  constructor(
    private readonly bridge: SmarEngineBridge,
    private readonly agentId?: string,
  ) {}

  forAgent(agentId: string): TerminalClient {
    return new NativeTerminalClient(this.bridge, agentId);
  }

  private withAgent<T extends object>(params: T): T & { agentId?: string } {
    return this.agentId ? { ...params, agentId: this.agentId } : params;
  }

  private async call<T>(method: RpcMethod, params: unknown): Promise<T> {
    const request: RpcRequest = {
      operationId: `op-${this.nextOperation}`,
      method,
      params: (params ?? {}) as Record<string, unknown>,
    };
    this.nextOperation += 1;
    const validated = validateRpcRequest(request);
    if (!validated.ok) throw new RpcCallError('FAILED', validated.error);
    const raw = await this.bridge.call(method, JSON.stringify(validated.value));
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new RpcCallError('FAILED', 'The engine sent invalid JSON.');
      }
    }
    const response = validateRpcResponse(parsed, isNoParamMethod(method) ? undefined : request.operationId);
    if (!response.ok) throw new RpcCallError('FAILED', response.error);
    if (!response.value.ok) throw new RpcCallError(response.value.error.code, response.value.error.message);
    return response.value.result as T;
  }

  start(args: StartArgs): Promise<StartResult> {
    return this.call<StartResult>('session.start', this.withAgent(args)).then((raw) => ({
      ...raw,
      mode: raw.mode ?? args.mode,
      output: typeof raw.output === 'string' ? raw.output : '',
    }));
  }

  async read(args: ReadArgs): Promise<ReadResult> {
    if (args.wait_ms && args.wait_ms > 0) {
      await this.wait({
        session_id: args.session_id,
        timeout_ms: args.wait_ms,
        ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
      } as WaitArgs).catch(() => undefined);
    }
    return this.call<ReadResult & { chunks?: Array<{ text?: string }>; next?: number }>('session.read', this.withAgent(args)).then((raw) => {
      const output =
        typeof raw.output === 'string'
          ? raw.output
          : Array.isArray(raw.chunks)
            ? raw.chunks.map((c) => c.text ?? '').join('')
            : '';
      const cursor = typeof raw.cursor === 'number' ? raw.cursor : typeof raw.next === 'number' ? raw.next : 1;
      return {
        ...raw,
        output,
        cursor,
      };
    });
  }

  wait(args: WaitArgs): Promise<WaitResult> {
    return this.call<WaitResult>('session.wait', this.withAgent(args));
  }

  input(args: InputArgs): Promise<InputResult> {
    const text =
      args.newline === true && !args.text.endsWith('\n') && !args.text.endsWith('\r')
        ? `${args.text}\n`
        : args.text;
    return this.call<InputResult>('session.input', this.withAgent({ ...args, text }));
  }

  interrupt(args: SessionArgs): Promise<SignalResult> {
    return this.call<SignalResult>('session.interrupt', this.withAgent(args));
  }

  kill(args: SessionArgs): Promise<SignalResult> {
    return this.call<SignalResult>('session.kill', this.withAgent(args));
  }

  list(): Promise<ListResult> {
    return this.call<unknown>('session.list', {}).then((result) => {
      // The engine historically returned a bare array; accept both shapes.
      const list = Array.isArray(result) ? { sessions: result as ListResult['sessions'] } : (result as ListResult);
      if (!this.agentId) return list;
      return {
        sessions: list.sessions.filter(
          (item) => item.owner.kind === 'agent' && item.owner.agentId === this.agentId,
        ),
      };
    });
  }

  close(args: SessionArgs): Promise<CloseResult> {
    return this.call<CloseResult>('session.close', this.withAgent(args)).then((raw) => ({
      ...raw,
      closed: raw.closed ?? true,
    }));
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

  async rootfsStatus(): Promise<RootfsStatus> {
    const status = validateRootfsStatus(await this.call<unknown>('rootfs.status', {}));
    return status ?? { state: 'unavailable', busy: false };
  }

  async provisionRootfs(): Promise<RootfsStatus> {
    const status = validateRootfsStatus(await this.call<unknown>('rootfs.provision', {}));
    return status ?? { state: 'unavailable', busy: false };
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
    return this.call<AppStartResult>('app.start', this.withAgent(args));
  }

  stopApp(args: AppActionArgs): Promise<ManagedAppSummary> {
    return this.call<ManagedAppSummary>('app.stop', args);
  }

  restartApp(args: AppStartArgs): Promise<AppStartResult> {
    return this.call<AppStartResult>('app.restart', this.withAgent(args));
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

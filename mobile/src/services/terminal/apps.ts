/**
 * Headless Engine-managed local web app contract (Power side).
 *
 * Agents build web apps under `/home/smar/apps/<app-id>/` with a `smar-app.json`
 * manifest, start them via `app_start` (dynamic 127.0.0.1:<PORT>, healthcheck,
 * startup crash logs), and present them in Chat with `present_app`.
 */
import type { Validation } from './contract';

export type ManagedAppStatus = 'running' | 'stopped' | 'crashed';

export interface ManagedAppSummary {
  appId: string;
  name: string;
  description?: string;
  status: ManagedAppStatus;
  port?: number;
  url?: string;
  pid?: number;
  cwd: string;
  healthPath: string;
  startedAt?: number;
  lastActiveAt?: number;
  exitCode?: number;
  error?: string;
  agentId?: string;
}

export interface AppListResult {
  apps: ManagedAppSummary[];
}

export interface AppStartArgs {
  appId: string;
  name?: string;
  description?: string;
  command?: string | string[];
  cwd?: string;
  healthPath?: string;
  timeoutMs?: number;
}

export interface AppStartResult extends ManagedAppSummary {
  alreadyRunning?: boolean;
  logs?: string;
}

export interface AppActionArgs {
  appId: string;
}

export interface AppLogsArgs {
  appId: string;
  tailLines?: number;
}

export interface AppLogsResult {
  appId: string;
  status: ManagedAppStatus;
  lines: string[];
  text: string;
}

export interface AppDeleteResult {
  appId: string;
  deleted: boolean;
}

export const APP_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isValidAppId(appId: string): boolean {
  return APP_ID_PATTERN.test(appId);
}

export function buildAppUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export const APP_TOOL_NAMES = [
  'app_start',
  'app_stop',
  'app_restart',
  'app_status',
  'app_logs',
  'app_list',
  'present_app',
] as const;
export type AppToolName = (typeof APP_TOOL_NAMES)[number];

const MUTATING_APP_TOOLS = new Set<AppToolName>(['app_start', 'app_stop', 'app_restart']);

export function isMutatingAppTool(name: AppToolName): boolean {
  return MUTATING_APP_TOOLS.has(name);
}

export type AppToolCall =
  | { tool: 'app_start'; args: AppStartArgs }
  | { tool: 'app_stop'; args: AppActionArgs }
  | { tool: 'app_restart'; args: AppStartArgs }
  | { tool: 'app_status'; args: AppActionArgs }
  | { tool: 'app_logs'; args: AppLogsArgs }
  | { tool: 'app_list'; args: Record<string, never> }
  | {
      tool: 'present_app';
      args: { appId: string; name?: string; description?: string; autoOpen?: boolean };
    };

class AppArgsError extends Error {}

function fail(message: string): never {
  throw new AppArgsError(message);
}

function asObject(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return asObject(parsed);
    } catch {
      fail('Arguments are not valid JSON.');
    }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('Arguments must be a JSON object.');
  return raw as Record<string, unknown>;
}

function cleanAppId(raw: unknown): string {
  const id = String(raw ?? '').trim();
  if (!id) fail('app_id is required.');
  if (!isValidAppId(id)) {
    fail('app_id must be 1-63 lowercase letters, numbers, or hyphens (e.g. "budget-app").');
  }
  return id;
}

function optionalString(raw: unknown, max: number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  return s.slice(0, max);
}

function optionalCwd(raw: unknown): string | undefined {
  const cwd = optionalString(raw, 512);
  if (!cwd) return undefined;
  if (!cwd.startsWith('/')) fail('cwd must be an absolute path inside the Linux environment.');
  if (cwd.split('/').includes('..') || /[\u0000\r\n]/.test(cwd)) fail('cwd contains invalid characters.');
  return cwd;
}

function optionalHealthPath(raw: unknown): string | undefined {
  const p = optionalString(raw, 256);
  if (!p) return undefined;
  return p.startsWith('/') ? p : `/${p}`;
}

export function parseAppCall(name: AppToolName, raw: unknown): Validation<AppToolCall> {
  try {
    const args = asObject(raw);
    switch (name) {
      case 'app_start':
      case 'app_restart': {
        const appId = cleanAppId(args.app_id ?? args.appId);
        const appName = optionalString(args.name, 80);
        const description = optionalString(args.description, 240);
        let command: string | string[] | undefined;
        if (typeof args.command === 'string') {
          command = args.command.trim().slice(0, 4000) || undefined;
        } else if (Array.isArray(args.command)) {
          command = args.command.map((x) => String(x)).filter(Boolean);
        }
        const cwd = optionalCwd(args.cwd);
        const healthPath = optionalHealthPath(args.health_path ?? args.healthPath);
        const rawTimeout = args.timeout_ms ?? args.timeoutMs;
        const timeoutMs =
          rawTimeout !== undefined && Number.isFinite(Number(rawTimeout))
            ? Math.min(15000, Math.max(1000, Math.floor(Number(rawTimeout))))
            : undefined;
        return {
          ok: true,
          value: {
            tool: name,
            args: {
              appId,
              ...(appName ? { name: appName } : {}),
              ...(description ? { description } : {}),
              ...(command ? { command } : {}),
              ...(cwd ? { cwd } : {}),
              ...(healthPath ? { healthPath } : {}),
              ...(timeoutMs !== undefined ? { timeoutMs } : {}),
            },
          },
        };
      }
      case 'app_stop':
      case 'app_status':
        return { ok: true, value: { tool: name, args: { appId: cleanAppId(args.app_id ?? args.appId) } } };
      case 'app_logs': {
        const appId = cleanAppId(args.app_id ?? args.appId);
        const rawTail = args.tail_lines ?? args.tailLines;
        const tailLines =
          rawTail !== undefined && Number.isFinite(Number(rawTail))
            ? Math.min(400, Math.max(1, Math.floor(Number(rawTail))))
            : 100;
        return { ok: true, value: { tool: 'app_logs', args: { appId, tailLines } } };
      }
      case 'app_list':
        return { ok: true, value: { tool: 'app_list', args: {} } };
      case 'present_app': {
        const appId = cleanAppId(args.app_id ?? args.appId);
        const appName = optionalString(args.name, 80);
        const description = optionalString(args.description, 240);
        const autoOpen = args.auto_open === true || args.autoOpen === true;
        return {
          ok: true,
          value: {
            tool: 'present_app',
            args: {
              appId,
              ...(appName ? { name: appName } : {}),
              ...(description ? { description } : {}),
              ...(autoOpen ? { autoOpen: true } : {}),
            },
          },
        };
      }
    }
  } catch (error) {
    if (error instanceof AppArgsError) return { ok: false, error: error.message };
    throw error;
  }
}

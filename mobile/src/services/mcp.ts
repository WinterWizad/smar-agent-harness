/**
 * Minimal remote MCP client (Streamable HTTP, spec 2025-03-26).
 *
 * "Install" in SMAR means CONNECTING to a remote single-purpose MCP server
 * and discovering its tools — the app never downloads or runs server code.
 * Rules: one server per job (no duplicate search servers), https only,
 * private/LAN hosts blocked unless the user explicitly allowed them for
 * that server, secrets come from SecureStore (passed in, never stored here)
 * and are never logged.
 */
import type { McpServerConfig, McpToolCache } from '../types';

export interface McpPreset {
  key: string;
  name: string;
  /** One-line job the server does (shown to Senku + Settings). */
  job: string;
  url: string;
  auth: McpServerConfig['auth'];
  /** True when the server only accepts interactive OAuth in approved clients. */
  oauthOnly?: boolean;
  note?: string;
}

export const MCP_PRESETS: McpPreset[] = [
  {
    key: 'exa',
    name: 'Exa Web Search',
    job: 'web search + fetch current web pages',
    url: 'https://mcp.exa.ai/mcp',
    auth: 'x-api-key',
    note: 'Free keyless tier works for basic search; a personal API key (Settings > Tool servers) raises limits.',
  },
  {
    key: 'figma',
    name: 'Figma Design',
    job: 'design files, components and canvas inspection',
    url: 'https://mcp.figma.com/mcp',
    auth: 'bearer',
    oauthOnly: true,
    note: 'Figma only accepts OAuth sign-in from approved MCP clients; SMAR is not approved yet, so Senku must report the blocker honestly instead of claiming success.',
  },
];

export function presetByKey(key: string): McpPreset | undefined {
  const k = key.trim().toLowerCase();
  return MCP_PRESETS.find((p) => p.key === k);
}

// ---------------------------------------------------------------- naming

/** Namespaced tool name exposed to models: mcp__<serverId>__<tool>. */
export function mcpToolName(serverId: string, tool: string): string {
  return `mcp__${serverId}__${tool}`;
}

export function parseMcpToolName(name: string): { serverId: string; tool: string } | null {
  if (!name.startsWith('mcp__')) return null;
  const rest = name.slice('mcp__'.length);
  const sep = rest.indexOf('__');
  if (sep <= 0) return null;
  return { serverId: rest.slice(0, sep), tool: rest.slice(sep + 2) };
}

export function findCachedTool(cfg: McpServerConfig, tool: string): McpToolCache | undefined {
  return cfg.tools.find((t) => t.name === tool);
}

// ---------------------------------------------------------------- URL safety

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '0.0.0.0') return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  const m172 = /^172\.(\d+)\./.exec(host);
  if (m172) {
    const n = Number(m172[1]);
    if (n >= 16 && n <= 31) return true;
  }
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true; // CGNAT 100.64/10
  // IPv6 forms: loopback/unspecified, link-local fe80::/10, ULA fc00::/7,
  // and IPv4-mapped addresses that hide a private v4 address.
  if (host.includes(':')) {
    if (host === '::1' || host === '::') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
    if (mapped) return isPrivateHost(mapped[1]);
  }
  return false;
}

export function checkedMcpUrl(raw: string, allowPrivate: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`Invalid MCP server URL: ${raw}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('MCP servers must use https:// (http:// only for explicitly allowed private bridges).');
  }
  if (url.username || url.password) {
    throw new Error('Put tokens in Settings > Tool servers, never inside the server URL.');
  }
  const privateHost = isPrivateHost(url.hostname);
  if (privateHost && !allowPrivate) {
    throw new Error(
      `Refused private/LAN host "${url.hostname}". This blocks SSRF to home-network devices. ` +
        'Only allow it if this is your own bridge and you set that explicitly.',
    );
  }
  if (!allowPrivate && url.protocol !== 'https:') {
    throw new Error('Remote MCP servers must use https://. Plain http is allowed only for explicitly allowed private bridges.');
  }
  return url;
}

// ---------------------------------------------------------------- client

export interface McpDiscovery {
  tools: McpToolCache[];
  serverInfo?: string;
}

export interface McpCallResult {
  text: string;
  images: string[];
  isError: boolean;
}

interface JsonRpcResponse {
  id?: number | string;
  result?: any;
  error?: { code?: number; message?: string };
}

const PROTOCOL_VERSION = '2025-03-26';
const CLIENT_INFO = { name: 'smar', title: 'SMAR', version: '1.0.0' };
const REQUEST_TIMEOUT_MS = 30_000;

export class McpClient {
  private sessionId: string | null = null;
  private initialized = false;

  constructor(
    private readonly cfg: McpServerConfig,
    private readonly secret?: string,
  ) {}

  private url(): URL {
    return checkedMcpUrl(this.cfg.url, this.cfg.allowPrivate);
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (this.sessionId) h['mcp-session-id'] = this.sessionId;
    const token = this.secret?.trim();
    if (token) {
      if (this.cfg.auth === 'bearer') h.Authorization = `Bearer ${token}`;
      else if (this.cfg.auth === 'x-api-key') h['x-api-key'] = token;
    }
    return h;
  }

  /** POST one JSON-RPC message; returns parsed response body or null for notifications. */
  private async rpc(payload: Record<string, unknown>): Promise<JsonRpcResponse | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const timeoutError = () => new Error(`${this.cfg.name} timed out after 30s at ${this.cfg.url}`);
    try {
      let res: Response;
      try {
        res = await fetch(this.url().toString(), {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (error) {
        if ((error as Error)?.name === 'AbortError') throw timeoutError();
        throw new Error(`Could not reach ${this.cfg.name} (${this.cfg.url}): ${(error as Error)?.message ?? 'network error'}`);
      }

      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;

      if (res.status === 401 || res.status === 403) {
        throw new Error(
          `MCP server ${this.cfg.url.replace(/^https?:\/\//, '').split('/')[0]} returned HTTP ${res.status}. ` +
            'It may need sign-in (OAuth/API key) in Settings.',
        );
      }
      if (res.status === 202) return null; // accepted notification, no body
      if (!res.ok) {
        throw new Error(`MCP server returned HTTP ${res.status} from ${this.cfg.url}`);
      }
      // The timer must stay armed until the BODY is read too: a server can
      // send headers and then stall forever.
      const text = await res.text();
      if (!text.trim()) return null;
      const candidates = parseRpcCandidates(text);
      const wanted = (payload as { id?: unknown }).id;
      const parsed =
        (wanted !== undefined
          ? candidates.find((candidate) => candidate.id === wanted)
          : undefined) ??
        candidates[candidates.length - 1] ??
        null;
      if (!parsed) {
        throw new Error(`MCP server ${this.cfg.url} returned an unreadable response.`);
      }
      return parsed;
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw timeoutError();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T = any>(method: string, params?: Record<string, unknown>): Promise<T> {
    try {
      return await this.requestOnce<T>(method, params);
    } catch (error) {
      // A restarted server forgets our session id and answers 404/410. Without
      // this retry every later call would fail until the app restarts.
      if (this.sessionId && /HTTP (404|410)/.test((error as Error)?.message ?? '')) {
        this.sessionId = null;
        this.initialized = false;
        await this.initialize();
        return await this.requestOnce<T>(method, params);
      }
      throw error;
    }
  }

  private async requestOnce<T = any>(method: string, params?: Record<string, unknown>): Promise<T> {
    const id = Math.floor(Math.random() * 1e9);
    const body = await this.rpc({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
    if (body?.error) {
      throw new Error(`MCP error from ${this.cfg.name}: ${body.error.message ?? `code ${body.error.code}`}`);
    }
    return (body?.result ?? {}) as T;
  }

  private async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    await this.rpc({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }).catch(() => undefined);
  }

  private async initialize(): Promise<string | undefined> {
    if (this.initialized) return undefined;
    const result = await this.request<any>('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    });
    this.initialized = true;
    await this.notify('notifications/initialized', {});
    const info = result?.serverInfo;
    if (info && typeof info === 'object') {
      const title = typeof info.title === 'string' ? info.title : typeof info.name === 'string' ? info.name : '';
      const version = typeof info.version === 'string' ? info.version : '';
      const label = [title, version].filter(Boolean).join(' ');
      if (label) return label;
    }
    return undefined;
  }

  /** initialize + paginated tools/list → normalized cached tools. */
  async discover(): Promise<McpDiscovery> {
    const serverInfo = await this.initialize();
    const tools: McpToolCache[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const result = await this.request<any>('tools/list', cursor ? { cursor } : {});
      const list = Array.isArray(result?.tools) ? result.tools : [];
      for (const t of list) {
        if (!t || typeof t.name !== 'string' || !t.name) continue;
        tools.push({
          name: t.name,
          title: typeof t.title === 'string' ? t.title : undefined,
          description: typeof t.description === 'string' ? t.description : undefined,
          inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined,
          readOnlyHint: t.annotations?.readOnlyHint === true,
          destructiveHint: t.annotations?.destructiveHint === true || undefined,
        });
      }
      cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return { tools, serverInfo };
  }

  /** tools/call → text (+images) joined from content blocks. */
  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    await this.initialize();
    const result = await this.request<any>('tools/call', { name, arguments: args ?? {} });
    return contentToResult(result);
  }
}

// ---------------------------------------------------------------- parsing

/** Streamable HTTP servers may answer with plain JSON or an SSE stream. */
/** Every JSON-RPC payload in a response body (JSON or SSE), in order. */
export function parseRpcCandidates(text: string): JsonRpcResponse[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return (Array.isArray(parsed) ? parsed : [parsed]).filter(
        (item): item is JsonRpcResponse => Boolean(item) && typeof item === 'object',
      );
    } catch {
      return [];
    }
  }
  const out: JsonRpcResponse[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const m = /^data:\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    try {
      const parsed = JSON.parse(m[1]) as JsonRpcResponse;
      if (parsed && typeof parsed === 'object') out.push(parsed);
    } catch {
      /* partial/heartbeat line — ignore */
    }
  }
  return out;
}

export function parseRpcBody(text: string): JsonRpcResponse | null {
  const candidates = parseRpcCandidates(text);
  return candidates[candidates.length - 1] ?? null;
}

export function contentToResult(result: any): McpCallResult {
  const texts: string[] = [];
  const images: string[] = [];
  const blocks = Array.isArray(result?.content) ? result.content : [];
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text);
    } else if (block.type === 'image' && typeof block.data === 'string' && typeof block.mimeType === 'string') {
      images.push(`data:${block.mimeType};base64,${block.data}`);
    } else if (block.type === 'resource' && block.resource && typeof block.resource.text === 'string') {
      texts.push(block.resource.text);
    } else if (typeof block.text === 'string') {
      texts.push(block.text);
    }
  }
  if (result?.structuredContent !== undefined && !texts.length) {
    texts.push(JSON.stringify(result.structuredContent));
  }
  return { text: texts.join('\n'), images, isError: result?.isError === true };
}

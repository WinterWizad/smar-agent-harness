import { Directory, File, Paths } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import type {
  Agent,
  AppState,
  McpServerConfig,
  MemoryMode,
  ScheduledReminder,
  WorkspaceFile,
} from '../types';
import {
  cancelLocalReminder,
  notificationPermissionStatus,
  scheduleLocalReminder,
} from './notifications';
import {
  MCP_PRESETS,
  McpClient,
  findCachedTool,
  mcpToolName,
  parseMcpToolName,
  presetByKey,
} from './mcp';
import {
  agentFolder,
  canAgentReadFile,
  cloneFileForCopy,
  ensureFile,
  fileAtPath,
  fileById,
  filePath,
  GENERAL_AGENT_ID,
  isInAgentFolder,
  normalizePath,
  pathFolder,
  pathName,
  pathTopFolder,
  readableFiles,
  recordMemory,
  removeWorkspaceFile,
  scopedWritePath,
} from '../lib/actions';

export interface ToolStep {
  name: string;
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolRunResult {
  content: string;
  step: ToolStep;
  /** Downscaled image data URIs the harness must attach to the next model turn (vision). */
  images?: string[];
}

export interface ToolRunner {
  definitions: ToolDef[];
  run: (call: ToolCall) => Promise<ToolRunResult>;
  /** Rebuild definitions from current state (e.g. after MCP servers change mid-turn). */
  refreshDefinitions?: () => ToolDef[];
}

interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/** An agent spec the builder wants the user to approve. */
export interface AgentDraftInput {
  name: string;
  role: string;
  tone: string;
  access: string;
  tools: string[];
  memoryFiles: string[];
  description: string;
}

const MAX_FETCH_CHARS = 8000;
const MAX_TOOL_CHARS = 4000;
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const DOWNLOAD_MIME = /^(image\/(png|jpe?g|gif|webp)|application\/(pdf|json)|text\/(plain|csv|markdown))/i;

/** Saved under the app's own documents directory; never outside the sandbox. */
function workspaceDir(): Directory {
  const dir = new Directory(Paths.document, 'workspace');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

function extensionFor(mime: string, url: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'application/json': 'json',
    'text/plain': 'txt',
    'text/csv': 'csv',
    'text/markdown': 'md',
  };
  const clean = mime.split(';')[0].trim().toLowerCase();
  if (map[clean]) return map[clean];
  const fromUrl = /\.([a-z0-9]{1,5})$/i.exec(url.split('?')[0]);
  return fromUrl ? fromUrl[1].toLowerCase() : 'bin';
}
const ACCESS_OPTIONS = [
  'Reads workspace · writes on request',
  'Reads workspace only',
  'No workspace access',
];

const BASE_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_workspace',
      description:
        'List the workspace files this agent may read, with owner and size. Use before reading when you are unsure what exists. Pass folder to list one top-level folder only (e.g. "fashion" or "photos").',
      parameters: {
        type: 'object',
        properties: {
          folder: {
            type: 'string',
            description: 'Optional top-level folder to filter by, e.g. fashion. Omit to list everything readable.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_workspace_file',
      description:
        'Read one workspace file by name. Returns key/value rows and notes. Only files this agent may read are available.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'File name, e.g. style-profile.md' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_workspace_file',
      description:
        'Save durable facts to a workspace file in YOUR folder (agents are confined to their own folder; Senku writes anywhere). Use when the user asks you to remember something or confirms a plan should be written. Existing keys are updated, new keys appended.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Lowercase file name ending in .md' },
          rows: {
            type: 'array',
            description: 'Key/value facts to store.',
            items: {
              type: 'array',
              items: { type: 'string' },
              minItems: 2,
              maxItems: 2,
            },
          },
          notes: { type: 'string', description: 'Optional one-line note replacing the file note.' },
        },
        required: ['name', 'rows'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description:
        'Fetch a public web page or text file over http(s) and return its readable text. Use for links the user shares or facts you need to verify.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http:// or https:// URL' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_workspace_file',
      description:
        'Move or rename a workspace entry inside your own folder (Senku may move anything). Folders are created by the path itself, so moving to "photos/a.jpg" puts it in the photos folder.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'Current path, e.g. notes.md' },
          to: { type: 'string', description: 'New path, e.g. journal/notes.md' },
        },
        required: ['from', 'to'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'copy_workspace_file',
      description:
        'Copy a readable workspace entry to a new path inside your own folder (Senku may copy anywhere). The source is unchanged. Text files copy their rows and notes; binaries copy their bytes.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'Current path, e.g. profile.md' },
          to: { type: 'string', description: 'New path inside your folder, e.g. journal/profile-copy.md' },
        },
        required: ['from', 'to'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_workspace',
      description:
        'Search the text (rows and notes) of files this agent may read for a query, and return matching lines with their file paths. Binaries are listed by name only. Use instead of reading every file.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Plain text to look for, case-insensitive, e.g. "coffee"' },
          folder: { type: 'string', description: 'Optional top-level folder to limit the search to' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_workspace_file',
      description: 'Delete one workspace entry by path. Only use when the user asked to remove it. A confirmation card is shown and nothing is deleted until the user approves.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Path to delete' } },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'view_workspace_image',
      description:
        'Look at stored workspace image(s) (photos/screenshots saved earlier). Images are downscaled and attached to your next turn, so use this only with a vision-capable model and only when the user asks what an image shows, or to compare several. Readable images only. Pass path for one, or paths[] to compare up to 4 (e.g. dress A vs dress B).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace image path, e.g. fashion/outfit.jpg (use this OR paths)' },
          paths: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 4,
            description: 'Up to 4 workspace image paths to compare in one call, e.g. ["fashion/dress-a.jpg", "fashion/dress-b.jpg"]',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'append_workspace_log',
      description:
        'Append a dated one-line entry to a log file in YOUR folder (e.g. fashion/worn-log.md, a budget log, a study score log). Existing rows and notes are NEVER overwritten — the entry is appended to the file notes as "<today>: <entry>". Use for journals, outfit logs, spending logs, scores, and any history that must accumulate instead of replace.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Log file name/path inside your folder, e.g. worn-log.md' },
          entry: { type: 'string', description: 'The one-line log entry, no leading date needed' },
        },
        required: ['file', 'entry'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_self',
      description:
        "Refine YOUR OWN persona — only tone and role, only for yourself, only when the user asks you to change how you work (e.g. 'be more concise', 'focus more on budgets'). Sends a save card for approval when confirmation is on; never edits other agents (that is Senku's job via update_agent) and never changes your name, model, or memory mode. Only send the fields that change. Keep tone to 2-4 words and role to one short fragment.",
      parameters: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'One short sentence fragment refining your role' },
          tone: { type: 'string', description: '2-4 words refining your tone/voice' },
          reason: { type: 'string', description: 'Why this change, logged to your learning log (e.g. what the user corrected)' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'download_file',
      description:
        'Download an image, PDF or text file from a public http(s) URL into the workspace, so it can be previewed in the chat and read later. Images render inline; larger than 5 MB is refused.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http:// or https:// URL' },
          path: {
            type: 'string',
            description: 'Optional workspace path inside your folder, e.g. photos/fit.jpg. Defaults to your folder/downloads/<file>',
          },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_reminder',
      description:
        'Schedule a real local phone notification (reminder) for a future time. Use when the user asks to be reminded, notified, or alerted later. Pass an ISO datetime in the future (e.g. 2026-12-20T08:00:00) — the app timezone is used. Only claim it is set if this tool returns ok. If it fails (permission denied, web build, Expo Go limits), say so plainly and do not promise the reminder.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short notification title, e.g. "Gauri picnic"' },
          body: { type: 'string', description: 'Notification body text shown to the user' },
          at: {
            type: 'string',
            description: 'Future ISO datetime, e.g. 2026-12-20T08:00:00 (local time)',
          },
        },
        required: ['title', 'body', 'at'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_reminders',
      description:
        'List reminders scheduled through SMAR (pending and recent) with their times and status. Use to answer "what reminders do I have?" or before cancelling one.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_reminder',
      description:
        'Cancel a scheduled reminder by its id (from list_reminders) or by matching title text. Cancels the OS notification too.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Reminder id from list_reminders' },
          title: { type: 'string', description: 'Title text to match if no id is given' },
        },
        additionalProperties: false,
      },
    },
  },
];

/** Only the builder gets these: it is the agent that manages other agents. */
const AGENT_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_agents',
      description:
        'List every agent in the app with its id, role, tone, memory mode and owned files. Use before changing an agent.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_agent',
      description:
        'Change an existing agent in place: role, tone, memory mode, per-agent model, or the workspace files it owns. Only send the fields that change.',
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string', description: 'Agent id or exact name from list_agents' },
          role: { type: 'string', description: 'One short sentence fragment' },
          tone: { type: 'string', description: '2-4 words' },
          memoryMode: {
            type: 'string',
            enum: ['workspace', 'ask', 'off'],
            description: 'workspace = read and write; ask = show a save card; off = no workspace access',
          },
          model: {
            type: 'string',
            description: 'Model id override for this agent. Empty string clears the override.',
          },
          addFiles: {
            type: 'array',
            description: 'Workspace file names this agent should own. Created when missing.',
            items: { type: 'string' },
          },
          readFiles: {
            type: 'array',
            description:
              'Workspace file names or paths this agent should load, e.g. "profile.md" or "pantry/list.md". Replaces its current selection; send an empty array to load no files by name. Owned files are always loaded. Note: setting this replaces the default root-shared reading — pair it with readFolders for the default shared docs if wanted.',
            items: { type: 'string' },
          },
          readFolders: {
            type: 'array',
            description:
              'Top-level folder names this agent may READ in full, e.g. ["photos"]. Replaces the current folder grants; send an empty array to clear them. Read-only: this never allows writes outside the agent folder.',
            items: { type: 'string' },
          },
        },
        required: ['agent'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_agent',
      description:
        'Propose a NEW agent. This only shows a draft spec card; the user approves it before the agent exists. Use for any request to build or create an agent.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '2-4 words' },
          role: { type: 'string', description: 'One short sentence fragment' },
          tone: { type: 'string', description: '2-4 words' },
          access: { type: 'string', enum: ACCESS_OPTIONS },
          tools: {
            type: 'array',
            items: { type: 'string', enum: ['Workspace memory', 'Photo input'] },
          },
          memoryFiles: {
            type: 'array',
            description: '1-3 lowercase *.md file names, bare (they land in the new agent folder) or already folder-scoped',
            items: { type: 'string' },
          },
          summary: { type: 'string', description: 'One sentence on what it does' },
        },
        required: ['name', 'role', 'tone', 'access', 'memoryFiles'],
        additionalProperties: false,
      },
    },
  },
];

/** Senku-only MCP management: connect/discover/inspect/remove servers. */
const MCP_MANAGE_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_mcp_servers',
      description:
        'List connected MCP servers with their URL, preset, enabled state, granted agents, cached tools (read-only vs effectful) and whether a token is stored. Never returns secrets. Use before adding or changing a server.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_mcp_server',
      description:
        'Connect a NEW remote MCP server (Streamable HTTP) and discover its tools. Pass preset "exa" for web search or "figma" for design, OR url for a custom one-job server the user named. One server per job — do not add a second search server. After success, grant agents with set_mcp_access. Tokens are entered by the user in Settings (secure field) — never ask for one in chat and never pass one here.',
      parameters: {
        type: 'object',
        properties: {
          preset: { type: 'string', enum: MCP_PRESETS.map((p) => p.key), description: 'Catalog preset key (exa = web search, figma = design).' },
          url: { type: 'string', description: 'Custom remote MCP URL, e.g. https://mcp.example.com/mcp (https only; private hosts need the user to allow them in Settings).' },
          name: { type: 'string', description: 'Short display name for a custom server.' },
          auth: { type: 'string', enum: ['bearer', 'x-api-key', 'none'], description: 'How the Settings token is sent. Default none; exa uses x-api-key.' },
          allowPrivate: { type: 'boolean', description: 'ONLY when the user explicitly says this is their own LAN/VPN bridge. Default false.' },
          agentIds: { type: 'array', items: { type: 'string' }, description: 'Agent ids/names to grant immediately (Senku always has access). Omit to grant Senku only.' },
          grantSelf: { type: 'boolean', description: 'Grant these tools to Senku itself for this turn (keeps Senku access). Omit unless Senku needs them now.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_mcp_access',
      description:
        'Grant or revoke which ordinary agents may use a connected MCP server\'s tools. server = id, name or preset from list_mcp_servers. agentIds replaces the grant list (Senku always keeps access).',
      parameters: {
        type: 'object',
        properties: {
          server: { type: 'string', description: 'MCP server id, name or preset' },
          agentIds: { type: 'array', items: { type: 'string' }, description: 'Agent ids or exact names to grant' },
        },
        required: ['server', 'agentIds'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'test_mcp_server',
      description:
        'Re-connect to a configured MCP server, refresh its cached tool list and report reachability. Use after adding a token in Settings or when tools look stale.',
      parameters: {
        type: 'object',
        properties: { server: { type: 'string', description: 'MCP server id, name or preset' } },
        required: ['server'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_mcp_server',
      description:
        'Remove a connected MCP server config. Its stored token is deleted by the app. Use only when the user asks to disconnect it.',
      parameters: {
        type: 'object',
        properties: { server: { type: 'string', description: 'MCP server id, name or preset to remove' } },
        required: ['server'],
        additionalProperties: false,
      },
    },
  },
];

function clip(value: string, limit = MAX_TOOL_CHARS): string {
  return value.length > limit ? `${value.slice(0, limit)}\n… clipped` : value;
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '0.0.0.0') return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  const private172 = /^172\.(\d+)\./.exec(host);
  if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true;
  return false;
}

const MAX_FETCH_LINKS = 30;
const MAX_FETCH_IMAGES = 20;

/**
 * Extract link/image URLs from fetched HTML so the model can act on them
 * (follow deeper pages, download images). htmlToText strips every tag, so
 * without this appendix the model receives prose containing zero URLs and
 * tasks like "show me a photo from this page" are impossible by construction.
 * URLs are resolved against the page URL, deduped, and capped.
 */
function htmlLinksAndImages(html: string, base: string): string {
  const resolve = (raw: string): string | null => {
    const clean = raw.trim().replace(/&amp;/g, '&');
    if (!clean || clean.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(clean)) return null;
    try {
      const u = new URL(clean, base);
      return /^https?:$/.test(u.protocol) ? u.toString() : null;
    } catch {
      return null;
    }
  };
  const collect = (re: RegExp, cap: number): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && out.length < cap) {
      const urls = (m[1] ?? '').split(',').map((part) => part.trim().split(/\s+/)[0]);
      for (const part of urls) {
        const u = resolve(part);
        if (u && !seen.has(u)) { seen.add(u); out.push(u); }
        if (out.length >= cap) break;
      }
    }
    return out;
  };
  const images = collect(/<img[^>]+(?:src|data-src)\s*=\s*["']([^"']+)["'][^>]*>/gi, MAX_FETCH_IMAGES);
  const srcsetImages = collect(/<img[^>]+srcset\s*=\s*["']([^"']+)["'][^>]*>/gi, MAX_FETCH_IMAGES);
  for (const u of srcsetImages) if (!images.includes(u) && images.length < MAX_FETCH_IMAGES) images.push(u);
  const links = collect(/<a[^>]+href\s*=\s*["']([^"']+)["'][^>]*>/gi, MAX_FETCH_LINKS);
  const parts: string[] = [];
  if (images.length) parts.push('Images:\n' + images.join('\n'));
  if (links.length) parts.push('Links:\n' + links.join('\n'));
  return parts.length ? '\n\n---\n' + parts.join('\n\n') : '';
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function checkedUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('That is not a valid URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new Error('Private and local addresses are blocked.');
  }
  return parsed;
}

/**
 * fetch with manual redirects: every hop is re-validated, so a public URL
 * cannot bounce the app to a private/local address (the SSRF guard would
 * otherwise only ever see the first URL). Only GET is used by these tools.
 */
async function fetchGuarded(
  start: URL,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current.toString(), {
      method: 'GET',
      headers,
      signal,
      redirect: 'manual',
    } as RequestInit);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    if (hop === MAX_REDIRECTS) throw new Error('Too many redirects.');
    current = checkedUrl(new URL(location, current).toString());
  }
  throw new Error('Too many redirects.');
}

interface Downloaded {
  uri: string;
  mime: string;
  size: number;
  path: string;
}

async function downloadInto(url: string, wantedPath?: string, folder?: string): Promise<Downloaded> {
  const parsed = checkedUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetchGuarded(parsed, { 'User-Agent': 'SMAR/1.0 (+personal agent)', Accept: '*/*' }, controller.signal);
    if (!response.ok) throw new Error(`The server returned ${response.status}.`);
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!mime) throw new Error('The server did not say what type of file this is.');
    if (!DOWNLOAD_MIME.test(mime)) throw new Error(`Unsupported file type: ${mime}.`);
    const announced = Number(response.headers.get('content-length') ?? 0);
    if (announced > MAX_DOWNLOAD_BYTES) throw new Error('That file is larger than 5 MB.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_DOWNLOAD_BYTES) throw new Error('That file is larger than 5 MB.');
    const ext = extensionFor(mime, parsed.toString());
    const requested = pathName(normalizePath(wantedPath ?? ''));
    const stem = requested.replace(/\.[a-z0-9]{1,5}$/i, '') || `download-${Date.now()}`;
    const entryName = `${stem}.${ext}`;
    const defaultPath = folder ? `${folder}/downloads/${entryName}` : `downloads/${entryName}`;
    const path = normalizePath(wantedPath ?? defaultPath) || defaultPath;
    const file = new File(workspaceDir(), `${Date.now()}-${entryName}`);
    file.write(bytes);
    return { uri: file.uri, mime, size: bytes.byteLength, path };
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('The download timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUrl(url: string): Promise<string> {
  const parsed = checkedUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetchGuarded(parsed, { 'User-Agent': 'SMAR/1.0 (+personal agent)', Accept: 'text/html,text/plain,*/*' }, controller.signal);
    if (!response.ok) throw new Error(`The page returned ${response.status}.`);
    const contentType = response.headers.get('content-type') ?? '';
    if (!/text\/|json|xml|html/i.test(contentType)) {
      throw new Error(`Unsupported content type: ${contentType || 'unknown'}.`);
    }
    const raw = await response.text();
    const isHtml = /html/i.test(contentType);
    const text = isHtml ? htmlToText(raw) : raw;
    const appendix = isHtml ? htmlLinksAndImages(raw, response.url || parsed.toString()) : '';
    // Reserve room for the Links/Images appendix so it is never clipped away.
    const bodyRoom = Math.max(2000, MAX_FETCH_CHARS - appendix.length);
    return (clip(text, bodyRoom) + appendix) || 'The page had no readable text.';
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('The request timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Normalize an MCP inputSchema into an OpenAI-safe function schema. */
function sanitizeSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  const fallback = { type: 'object', properties: {}, additionalProperties: true };
  if (!schema || typeof schema !== 'object') return fallback;
  const out: Record<string, unknown> = { ...schema };
  delete out.$schema;
  if (out.type !== 'object') out.type = 'object';
  if (!out.properties || typeof out.properties !== 'object') out.properties = {};
  if (out.required !== undefined && !Array.isArray(out.required)) delete out.required;
  out.additionalProperties = false;
  return out;
}

function findMcpServer(servers: McpServerConfig[], key: string): McpServerConfig | undefined {
  const k = key.trim().toLowerCase();
  return servers.find(
    (s) => s.id.toLowerCase() === k || s.name.toLowerCase() === k || s.preset?.toLowerCase() === k,
  );
}

function describeMcpServer(cfg: McpServerConfig, secrets?: Record<string, string>): string {
  const tools = cfg.tools
    .map((t) => `${t.name}${t.readOnlyHint ? ' (read-only)' : ' (effectful)'}`)
    .join(', ');
  const hasSecret = Boolean(secrets?.[cfg.id]?.trim());
  return `${cfg.id} — ${cfg.name} <${cfg.url}> preset:${cfg.preset ?? 'custom'} enabled:${cfg.enabled} agents:${cfg.agentIds.join(',') || 'none'} auth:${cfg.auth}${hasSecret ? ' token:set' : ' token:none'}${cfg.serverInfo ? ` server:${cfg.serverInfo}` : ''}${cfg.lastError ? ` lastError:${cfg.lastError}` : ''}\n  tools: ${tools || 'none discovered yet'}`;
}

export function createToolRunner(params: {
  state: AppState;
  agent: Agent;
  allowWrites: boolean;
  confirmWrites: boolean;
  suggestSave: (input: { fileName: string; rows: [string, string][]; notes?: string }) => void;
  /**
   * Destructive deletes go through a confirmation card: the runner shows it
   * and reports the delete as pending, never deleting inline. Optional for
   * headless callers/tests — without it, deletes are refused rather than run.
   */
  suggestDelete?: (input: { fileId: string; path: string }) => void;
  /** Override the confirmation gate (tests/headless). Defaults to card. */
  deleteMode?: 'card' | 'immediate';
  /** Builder only: expose the agent-management tools. */
  manageAgents?: boolean;
  proposeAgent?: (draft: AgentDraftInput) => void;
  /** MCP server secrets (serverId -> token) from SecureStore. Never logged. */
  mcpSecrets?: Record<string, string>;
  /** Called after any MCP config change so the caller can persist state. */
  onMcpChanged?: () => void;
}): ToolRunner {
  const {
    state,
    agent,
    allowWrites,
    confirmWrites,
    suggestSave,
    suggestDelete,
    deleteMode,
    manageAgents,
    proposeAgent,
    mcpSecrets,
    onMcpChanged,
  } = params;
  const mcpServers: McpServerConfig[] = state.mcpServers ?? (state.mcpServers = []);
  const canUseServer = (cfg: McpServerConfig) =>
    cfg.enabled && (agent.id === GENERAL_AGENT_ID || cfg.agentIds.includes(agent.id));
  let definitions: ToolDef[] = [];
  const buildDefinitions = (): ToolDef[] => [
    ...(manageAgents ? [...BASE_TOOL_DEFINITIONS, ...AGENT_TOOL_DEFINITIONS, ...MCP_MANAGE_DEFINITIONS] : BASE_TOOL_DEFINITIONS),
    ...mcpServers
      .filter(canUseServer)
      .flatMap((cfg) =>
        cfg.tools.map((tool) => {
          const schema = sanitizeSchema(tool.inputSchema);
          return {
            type: 'function' as const,
            function: {
              name: mcpToolName(cfg.id, tool.name),
              description: `[${cfg.name}] ${tool.title ?? tool.name}${tool.description ? ` — ${tool.description.slice(0, 400)}` : ''}${tool.readOnlyHint ? '' : ' (effectful tool: needs writes enabled and confirmation off)'}`,
              parameters: schema,
            },
          };
        }),
      ),
  ];
  definitions = buildDefinitions();

  const run = async (call: ToolCall): Promise<ToolRunResult> => {
    let args: any = {};
    try {
      args = call.arguments ? JSON.parse(call.arguments) : {};
    } catch {
      return {
        content: 'Error: tool arguments were not valid JSON. Retry with valid JSON.',
        step: { name: call.name, label: 'Invalid arguments', ok: false },
      };
    }

    try {
      if (call.name === 'list_workspace') {
        if (agent.memoryMode === 'off') {
          return {
            content: 'Workspace access is disabled for this agent.',
            step: { name: call.name, label: 'Workspace blocked', ok: false },
          };
        }
        const wantedFolder = String(args.folder ?? '')
          .trim()
          .replace(/^\/+|\/+$/g, '')
          .split('/')[0]
          .toLowerCase();
        let files = readableFiles(state, agent.id);
        if (wantedFolder) {
          files = files.filter((file) => pathTopFolder(filePath(file)).toLowerCase() === wantedFolder);
        }
        const label = wantedFolder ? `${wantedFolder}/` : 'workspace';
        const content = files.length
          ? files
              .map((file) => {
                const body = file.binary
                  ? `${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB ${file.mime ?? 'file'}`
                  : `${file.rows.length} rows`;
                return `${filePath(file)} — owner: ${file.owner}; ${body}${
                  file.agent === agent.id ? '; owned by you' : '; shared'
                }`;
              })
              .join('\n')
          : wantedFolder
            ? `No readable files under ${label}. Use list_workspace without a folder to see everything you may read.`
            : 'The workspace has no readable files.';
        return {
          content,
          step: { name: call.name, label: `Listed ${files.length} files in ${label}`, ok: true },
        };
      }

      if (call.name === 'read_workspace_file') {
        if (agent.memoryMode === 'off') {
          return {
            content: 'Workspace access is disabled for this agent.',
            step: { name: call.name, label: 'Workspace blocked', ok: false },
          };
        }
        const name = String(args.name ?? '').toLowerCase();
        const file = readableFiles(state, agent.id).find(
          (item) =>
            filePath(item).toLowerCase() === name ||
            item.name.toLowerCase() === name ||
            item.id === name,
        );
        if (!file) {
          return {
            content: `No readable file named "${name}". Use list_workspace to see what exists.`,
            step: { name: call.name, label: `Missing ${name}`, ok: false },
          };
        }
        if (file.binary) {
          return {
            content: `${filePath(file)} is a ${file.mime ?? 'binary file'} (${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB). Its bytes cannot be read as text; it is previewed in the chat.`,
            step: { name: call.name, label: `Read ${filePath(file)}`, ok: true },
          };
        }
        const body = [
          ...file.rows.map(([key, value]) => `${key}: ${value}`),
          file.notes ? `Notes: ${file.notes}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        return {
          content: clip(body || 'The file is empty.'),
          step: { name: call.name, label: `Read ${filePath(file)}`, ok: true },
        };
      }

      if (call.name === 'write_workspace_file') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content:
              'Workspace writes are disabled. Tell the user you could not save and ask them to enable "Agents can write" in Settings.',
            step: { name: call.name, label: 'Write blocked', ok: false },
          };
        }
        const rawName = normalizePath(String(args.name ?? 'notes.md')) || 'notes.md';
        const scoped = scopedWritePath(agent.id, rawName);
        if (!scoped) {
          return {
            content: `Refused: "${rawName}" is outside your folder (${agentFolder(agent)}/). Agents may only write inside their own folder; Senku can write anywhere. Tell the user or ask Senku.`,
            step: { name: call.name, label: 'Outside your folder', ok: false },
          };
        }
        const fileName = scoped;
        const rows: [string, string][] = Array.isArray(args.rows)
          ? args.rows
              .filter((row: unknown) => Array.isArray(row) && row.length >= 2)
              .slice(0, 12)
              .map((row: unknown[]) => [String(row[0]).slice(0, 60), String(row[1]).slice(0, 240)])
          : [];
        if (!rows.length) {
          return {
            content: 'No valid rows were supplied; nothing was written.',
            step: { name: call.name, label: 'Nothing to write', ok: false },
          };
        }
        const safeName = /\.[a-z0-9]{1,6}$/i.test(pathName(fileName))
          ? fileName
          : `${fileName}.md`;
        // resolve against the folder-scoped path, not the raw name
        const resolvedName = scopedWritePath(agent.id, safeName) ?? safeName;

        if (confirmWrites) {
          suggestSave({
            fileName: resolvedName,
            rows,
            notes: args.notes ? String(args.notes).slice(0, 240) : undefined,
          });
          return {
            content: `A save card for ${resolvedName} was shown to the user for approval. Do not claim it is saved yet.`,
            step: { name: call.name, label: `Asked to save ${resolvedName}`, ok: true },
          };
        }

        const existed = Boolean(fileAtPath(state, resolvedName));
        recordMemory(state, agent, {
          fileName: resolvedName,
          rows,
          notes: args.notes ? String(args.notes).slice(0, 240) : undefined,
        });
        return {
          content: `Saved ${rows.length} row${rows.length === 1 ? '' : 's'} to ${resolvedName}.`,
          step: { name: call.name, label: `${existed ? 'Updated' : 'Created'} ${resolvedName}`, ok: true },
        };
      }

      if (call.name === 'search_workspace') {
        if (agent.memoryMode === 'off') {
          return {
            content: 'Workspace access is disabled for this agent.',
            step: { name: call.name, label: 'Workspace blocked', ok: false },
          };
        }
        const query = String(args.query ?? '').trim();
        if (!query) {
          return {
            content: 'A search query is required.',
            step: { name: call.name, label: 'Missing query', ok: false },
          };
        }
        const wantedFolder = String(args.folder ?? '')
          .trim()
          .replace(/^\/+|\/+$/g, '')
          .split('/')[0]
          .toLowerCase();
        const needle = query.toLowerCase();
        const hits: string[] = [];
        let matchedFiles = 0;
        for (const file of readableFiles(state, agent.id)) {
          if (wantedFolder && pathTopFolder(filePath(file)).toLowerCase() !== wantedFolder) continue;
          if (file.binary) continue;
          const lines = [
            ...file.rows.map(([k, v]) => `${k}: ${v}`),
            ...(file.notes ? [`Notes: ${file.notes}`] : []),
          ];
          const fileHits = lines.filter((line) => line.toLowerCase().includes(needle));
          if (!fileHits.length) continue;
          matchedFiles += 1;
          for (const line of fileHits.slice(0, 5)) hits.push(`${filePath(file)}: ${line}`);
          if (hits.length >= 30) break;
        }
        return {
          content: hits.length ? clip(hits.join('\n')) : `No readable text matches "${query}".`,
          step: { name: call.name, label: `Searched "${query}" (${matchedFiles} files)`, ok: true },
        };
      }

      if (call.name === 'copy_workspace_file') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content:
              'Workspace writes are disabled. Tell the user you could not copy and ask them to enable "Agents can write" in Settings.',
            step: { name: call.name, label: 'Copy blocked', ok: false },
          };
        }
        const source = fileAtPath(state, String(args.from ?? ''));
        if (!source) {
          return {
            content: `No workspace entry at "${args.from}". Use list_workspace for paths.`,
            step: { name: call.name, label: 'Nothing to copy', ok: false },
          };
        }
        if (!canAgentReadFile(state, agent.id, source)) {
          return {
            content: `Refused: "${filePath(source)}" is not readable by this agent, so it cannot be copied.`,
            step: { name: call.name, label: 'Source not readable', ok: false },
          };
        }
        let target = normalizePath(String(args.to ?? ''));
        if (!target) {
          return {
            content: 'A destination path is required.',
            step: { name: call.name, label: 'Missing destination', ok: false },
          };
        }
        const hasExt = /\.[a-z0-9]{1,6}$/i.test(pathName(target));
        if (!hasExt && !source.binary) target = `${target}.md`;
        if (!hasExt && source.binary) target = `${target}/${pathName(filePath(source))}`;
        const scopedTarget = scopedWritePath(agent.id, target);
        if (!scopedTarget) {
          return {
            content: `Refused: "${target}" is outside your folder (${agentFolder(agent)}/).`,
            step: { name: call.name, label: 'Outside your folder', ok: false },
          };
        }
        target = scopedTarget;
        if (fileAtPath(state, target)) {
          return {
            content: `${target} already exists. Choose another path.`,
            step: { name: call.name, label: 'Path taken', ok: false },
          };
        }
        const copy = cloneFileForCopy(source, agent, target);
        if (source.binary && source.uri) {
          const ext = pathName(target).split('.').pop() || 'bin';
          const dest = new File(workspaceDir(), `${Date.now()}-copy.${ext}`);
          try {
            const srcFile = new File(source.uri);
            if (!srcFile.exists) throw new Error('Source bytes are missing.');
            await srcFile.copy(dest);
            copy.uri = dest.uri;
          } catch {
            return {
              content: `Could not copy the bytes of "${filePath(source)}". Nothing was copied.`,
              step: { name: call.name, label: 'Copy failed', ok: false },
            };
          }
        }
        state.files.push(copy);
        if (copy.agent) {
          const owner = state.agents.find((item) => item.id === copy.agent);
          if (owner) owner.memory = state.files.filter((file) => file.agent === owner.id).length;
        }
        return {
          content: `Copied ${filePath(source)} to ${target}.`,
          step: { name: call.name, label: `Copied to ${target}`, ok: true },
        };
      }

      if (call.name === 'move_workspace_file') {
        const from = fileAtPath(state, String(args.from ?? ''));
        if (!from) {
          return {
            content: `No workspace entry at "${args.from}". Use list_workspace for paths.`,
            step: { name: call.name, label: 'Nothing to move', ok: false },
          };
        }
        if (!isInAgentFolder(agent.id, filePath(from))) {
          return {
            content: `Refused: "${filePath(from)}" is outside your folder (${agentFolder(agent)}/). Senku can move anything.`,
            step: { name: call.name, label: 'Outside your folder', ok: false },
          };
        }
        let target = normalizePath(String(args.to ?? ''));
        if (!target) {
          return {
            content: 'A destination path is required.',
            step: { name: call.name, label: 'Missing destination', ok: false },
          };
        }
        if (!/\.[a-z0-9]{1,6}$/i.test(pathName(target)) && !from.binary) {
          target = `${target}.md`;
        }
        const scopedTarget = scopedWritePath(agent.id, target);
        if (!scopedTarget) {
          return {
            content: `Refused: "${target}" is outside your folder (${agentFolder(agent)}/).`,
            step: { name: call.name, label: 'Outside your folder', ok: false },
          };
        }
        target = scopedTarget;
        if (fileAtPath(state, target)) {
          return {
            content: `${target} already exists. Choose another path.`,
            step: { name: call.name, label: 'Path taken', ok: false },
          };
        }
        const before = filePath(from);
        from.path = target;
        from.name = pathName(target);
        from.updatedAt = Date.now();
        return {
          content: `Moved ${before} to ${target}.`,
          step: { name: call.name, label: `Moved to ${target}`, ok: true },
        };
      }

      if (call.name === 'delete_workspace_file') {
        const target = fileAtPath(state, String(args.path ?? ''));
        if (!target) {
          return {
            content: `No workspace entry at "${args.path}".`,
            step: { name: call.name, label: 'Nothing to delete', ok: false },
          };
        }
        if (!isInAgentFolder(agent.id, filePath(target))) {
          return {
            content: `Refused: "${filePath(target)}" is outside your folder (${agentFolder(agent)}/). Senku can delete anything.`,
            step: { name: call.name, label: 'Outside your folder', ok: false },
          };
        }
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content:
              'Workspace writes (including deletes) are disabled. Tell the user you could not delete it and ask them to enable "Agents can write" in Settings.',
            step: { name: call.name, label: 'Delete blocked', ok: false },
          };
        }
        // Destructive: never delete inline. Show a confirmation card and let
        // the user approve; the model must not claim it is deleted yet.
        if (deleteMode !== 'immediate') {
          if (!suggestDelete) {
            return {
              content: 'Delete confirmation is unavailable in this session, so nothing was deleted.',
              step: { name: call.name, label: 'Delete unavailable', ok: false },
            };
          }
          suggestDelete({ fileId: target.id, path: filePath(target) });
          return {
            content: `A delete-confirmation card for ${filePath(target)} is on screen. It is NOT deleted until the user taps Delete on the card. Do not claim it is deleted.`,
            step: { name: call.name, label: `Asked to delete ${target.name}`, ok: true },
          };
        }
        // Headless/tests only: immediate mode still cleans up bytes.
        if (target.binary && target.uri) {
          try {
            const saved = new File(target.uri);
            if (saved.exists) saved.delete();
          } catch {
            // The metadata goes either way; a stranded file is harmless.
          }
        }
        removeWorkspaceFile(state, target.id);
        return {
          content: `Deleted ${filePath(target)}.`,
          step: { name: call.name, label: `Deleted ${target.name}`, ok: true },
        };
      }

      if (call.name === 'view_workspace_image') {
        if (agent.memoryMode === 'off') {
          return {
            content: 'Workspace access is disabled for this agent.',
            step: { name: call.name, label: 'Workspace blocked', ok: false },
          };
        }
        const wanted: string[] = Array.isArray(args.paths) && args.paths.length
          ? (args.paths as unknown[]).map((p) => String(p)).slice(0, 4)
          : [String(args.path ?? '')];
        if (!wanted.some((p) => p.trim())) {
          return {
            content: 'No image path given. Pass path (one image) or paths[] (up to 4 to compare).',
            step: { name: call.name, label: 'Nothing to view', ok: false },
          };
        }
        const images: string[] = [];
        const labels: string[] = [];
        const problems: string[] = [];
        for (const raw of wanted) {
          const target = fileAtPath(state, raw);
          if (!target) { problems.push(`no entry at "${raw}"`); continue; }
          if (!canAgentReadFile(state, agent.id, target)) { problems.push(`"${filePath(target)}" is not readable by this agent`); continue; }
          if (!target.binary || !target.uri || !target.mime?.startsWith('image/')) { problems.push(`"${filePath(target)}" is not a stored image`); continue; }
          try {
            const resized = await manipulateAsync(target.uri, [{ resize: { width: 1024 } }], { compress: 0.7, format: SaveFormat.JPEG, base64: true });
            if (!resized.base64) throw new Error('empty');
            images.push(`data:image/jpeg;base64,${resized.base64}`);
            labels.push(`${filePath(target)} (${resized.width}x${resized.height})`);
          } catch { problems.push(`could not downscale "${filePath(target)}"`); }
        }
        if (!images.length) {
          return {
            content: `Nothing was attached: ${problems.join('; ') || 'no valid image paths'}. Images attach in the order given; describe only what is actually visible.`,
            step: { name: call.name, label: 'Nothing to view', ok: false },
          };
        }
        return {
          content: `Attached ${labels.join(', ')} for you to look at this turn${problems.length ? `; skipped: ${problems.join('; ')}` : ''}. Images are in the order listed. Describe only what is actually visible; if you cannot see an image, say so plainly.`,
          step: { name: call.name, label: images.length > 1 ? `Viewed ${images.length} images` : `Viewed ${labels[0]}`, ok: true },
          images,
        };
      }

      if (call.name === 'append_workspace_log') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content: 'Workspace writes are disabled. Tell the user you could not log that and ask them to enable "Agents can write" in Settings.',
            step: { name: call.name, label: 'Write blocked', ok: false },
          };
        }
        const entry = String(args.entry ?? '').trim().replace(/\s+/g, ' ').slice(0, 240);
        if (!entry) {
          return { content: 'No log entry was supplied; nothing was appended.', step: { name: call.name, label: 'Nothing to log', ok: false } };
        }
        const rawName = normalizePath(String(args.file ?? 'log.md')) || 'log.md';
        const scoped = scopedWritePath(agent.id, rawName);
        if (!scoped) {
          return {
            content: `Refused: "${rawName}" is outside your folder (${agentFolder(agent)}/). Logs must live inside your folder; Senku can log anywhere.`,
            step: { name: call.name, label: 'Outside your folder', ok: false },
          };
        }
        const safeName = /\.[a-z0-9]{1,6}$/i.test(pathName(scoped)) ? scoped : `${scoped}.md`;
        const resolvedName = scopedWritePath(agent.id, safeName) ?? safeName;
        const line = `${new Date().toISOString().slice(0, 10)}: ${entry}`;
        if (confirmWrites) {
          suggestSave({ fileName: resolvedName, rows: [['Log entry', line]] });
          return {
            content: `A save card for ${resolvedName} was shown for approval. Do not claim the entry is logged yet.`,
            step: { name: call.name, label: `Asked to log to ${resolvedName}`, ok: true },
          };
        }
        // Append-only: extend notes with the dated line; never overwrite rows/notes.
        const file = ensureFile(state, resolvedName, agent);
        file.notes = file.notes?.trim() ? `${file.notes.trim()}\n${line}` : line;
        file.updatedAt = Date.now();
        return {
          content: `Appended to ${resolvedName}: ${line}`,
          step: { name: call.name, label: `Logged to ${resolvedName}`, ok: true },
        };
      }

      if (call.name === 'update_self') {
        // Self-refinement: an ordinary agent may refine its OWN tone/role,
        // never another agent's, and never its name/model/memory mode
        // (those stay Senku/user territory via update_agent). Any `agent`,
        // `name`, `model` or `memoryMode` args are simply not read.
        if (agent.id === GENERAL_AGENT_ID) {
          return {
            content: 'REFUSED: Senku is the system general agent and cannot be edited, even by itself. Nothing changed. Tell the user plainly that their requested behaviour change was NOT applied and your persona/tone did not change. Do not promise to behave differently from now on. If helpful, offer (or, if they asked you to remember it, save) the preference as a memory fact clearly labelled as a preference, not a persona change.',
            step: { name: call.name, label: 'Senku is read-only', ok: false },
          };
        }
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content: 'Workspace writes are disabled for this agent, so it cannot refine itself. Tell the user plainly.',
            step: { name: call.name, label: 'Write blocked', ok: false },
          };
        }
        const role = typeof args.role === 'string' ? args.role.trim().slice(0, 120) : '';
        const tone = typeof args.tone === 'string' ? args.tone.trim().slice(0, 60) : '';
        if (!role && !tone) {
          return {
            content: 'No role or tone change was supplied, so nothing changed. Send tone and/or role.',
            step: { name: call.name, label: 'Nothing to change', ok: false },
          };
        }
        const reason = typeof args.reason === 'string' ? args.reason.trim().replace(/\s+/g, ' ').slice(0, 240) : '';
        const changes: string[] = [];
        if (tone) changes.push(`tone: ${tone}`);
        if (role) changes.push(`role: ${role}`);
        if (confirmWrites) {
          suggestSave({
            fileName: `${agentFolder(agent)}/learning-log.md`,
            rows: changes.map((c) => ['Self-change', c] as [string, string]),
            notes: reason || undefined,
          });
          return {
            content: `A save card proposing this change to yourself (${changes.join('; ')}) was shown to the user for approval. Nothing has changed yet — do not claim the new tone/role is live.`,
            step: { name: call.name, label: 'Asked to refine self', ok: true },
          };
        }
        if (tone) agent.tone = tone;
        if (role) agent.role = role;
        // Continuous-improvement trail: every self-change is dated in the
        // agent's own learning log so the user can audit how it evolved.
        const log = ensureFile(state, 'learning-log.md', agent);
        const line = `${new Date().toISOString().slice(0, 10)}: self-change — ${changes.join('; ')}${reason ? `. Reason: ${reason}` : ''}`;
        log.notes = log.notes?.trim() ? `${log.notes.trim()}\n${line}` : line;
        log.updatedAt = Date.now();
        return {
          content: `You refined yourself (${changes.join('; ')}). Logged to ${filePath(log)}. The new persona applies from the next turn.`,
          step: { name: call.name, label: 'Refined self', ok: true },
        };
      }

      if (call.name === 'download_file') {
        const url = String(args.url ?? '');
        const rawPath = String(args.path ?? '').trim();
        let scopedPath: string | undefined;
        if (rawPath) {
          const scoped = scopedWritePath(agent.id, rawPath);
          if (!scoped) {
            return {
              content: `Refused: "${rawPath}" is outside your folder (${agentFolder(agent)}/).`,
              step: { name: call.name, label: 'Outside your folder', ok: false },
            };
          }
          scopedPath = scoped;
        }
        const saved = await downloadInto(url, scopedPath, scopedPath ? undefined : agentFolder(agent));
        const existing = fileAtPath(state, saved.path);
        const entry: WorkspaceFile = {
          id: existing?.id ?? `asset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: pathName(saved.path),
          path: saved.path,
          owner: agent.name,
          agent: agent.id === GENERAL_AGENT_ID ? null : agent.id,
          cover: 'person',
          rows: [],
          notes: `Downloaded from ${new URL(url).hostname}.`,
          updatedAt: Date.now(),
          mime: saved.mime,
          uri: saved.uri,
          size: saved.size,
          binary: true,
        };
        if (existing) Object.assign(existing, entry);
        else state.files.push(entry);
        return {
          content: `Saved ${saved.path} (${Math.max(1, Math.round(saved.size / 1024))} KB, ${saved.mime}) to the workspace. It is previewed in the chat.`,
          step: { name: call.name, label: `Downloaded ${saved.path}`, ok: true },
        };
      }

      if (call.name === 'fetch_url') {
        const url = String(args.url ?? '');
        const text = await fetchUrl(url);
        let host = url;
        try {
          host = new URL(url).hostname.replace(/^www\./, '');
        } catch {
          // keep raw
        }
        return {
          content: clip(text, MAX_FETCH_CHARS),
          step: { name: call.name, label: `Fetched ${host}`, ok: true },
        };
      }

if (call.name === 'schedule_reminder') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content: 'Reminders are disabled for this agent (writes off or workspace access off). Tell the user plainly that no reminder was set.',
            step: { name: call.name, label: 'Reminder blocked', ok: false },
          };
        }
        const title = String(args.title ?? '').trim();
        const body = String(args.body ?? '').trim();
        const atRaw = String(args.at ?? '').trim();
        if (!title || !body || !atRaw) {
          return {
            content: 'schedule_reminder needs title, body and a future ISO datetime `at`. Nothing was scheduled.',
            step: { name: call.name, label: 'Reminder incomplete', ok: false },
          };
        }
        const at = Date.parse(atRaw);
        if (!Number.isFinite(at)) {
          return {
            content: `"${atRaw}" is not a parseable date-time. Use ISO format like 2026-12-20T08:00:00. Nothing was scheduled.`,
            step: { name: call.name, label: 'Bad reminder time', ok: false },
          };
        }
        if (at <= Date.now()) {
          return {
            content: `That time (${new Date(at).toISOString()}) is already past. Nothing was scheduled — ask for a future time.`,
            step: { name: call.name, label: 'Reminder in the past', ok: false },
          };
        }
        const result = await scheduleLocalReminder({ title, body, at });
        const reminders: ScheduledReminder[] = state.reminders ?? (state.reminders = []);
        const entry: ScheduledReminder = {
          id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          notificationId: result.notificationId,
          title,
          body,
          at,
          agentId: agent.id,
          createdAt: Date.now(),
          status: result.ok ? 'scheduled' : 'failed',
          ...(result.error ? { error: result.error } : {}),
        };
        reminders.push(entry);
        const when = new Date(at).toLocaleString();
        if (!result.ok) {
          return {
            content: `NOT scheduled: ${result.error ?? 'notification scheduling failed'}. Do not tell the user a reminder is set. Recorded locally as a failed attempt (id ${entry.id}); the notification will NOT fire.`,
            step: { name: call.name, label: 'Reminder failed', ok: false },
          };
        }
        return {
          content: `Scheduled. Reminder "${title}" will notify at ${when} (${new Date(at).toISOString()}). Reminder id: ${entry.id}. You may tell the user it is set.`,
          step: { name: call.name, label: `Reminder set: ${title}`, ok: true },
        };
      }

      if (call.name === 'list_reminders') {
        const reminders = state.reminders ?? [];
        const visible = agent.id === GENERAL_AGENT_ID
          ? reminders
          : reminders.filter((r) => r.agentId === agent.id);
        const permission = await notificationPermissionStatus();
        if (!visible.length) {
          return {
            content: `No reminders recorded. Notification permission: ${permission}.`,
            step: { name: call.name, label: 'No reminders', ok: true },
          };
        }
        const lines = visible
          .slice(-20)
          .map((r) => `- ${r.id} | ${r.status} | ${new Date(r.at).toLocaleString()} | ${r.title} — ${r.body}${r.error ? ` | error: ${r.error}` : ''}`);
        return {
          content: `Reminders (permission: ${permission}):\n${lines.join('\n')}`,
          step: { name: call.name, label: `Listed ${visible.length} reminders`, ok: true },
        };
      }

      if (call.name === 'cancel_reminder') {
        const reminders: ScheduledReminder[] = state.reminders ?? (state.reminders = []);
        const wantedId = String(args.id ?? '').trim();
        const wantedTitle = String(args.title ?? '').trim().toLowerCase();
        const target =
          reminders.find((r) => wantedId && r.id === wantedId) ??
          reminders.find(
            (r) =>
              !wantedTitle ||
              r.title.toLowerCase().includes(wantedTitle) ||
              r.body.toLowerCase().includes(wantedTitle),
          );
        if (!target) {
          return {
            content: 'No matching reminder found. Use list_reminders to see ids. Nothing was cancelled.',
            step: { name: call.name, label: 'Reminder not found', ok: false },
          };
        }
        if (agent.id !== GENERAL_AGENT_ID && target.agentId !== agent.id) {
          return {
            content: `Reminder ${target.id} belongs to another agent; only Senku can cancel it.`,
            step: { name: call.name, label: 'Not your reminder', ok: false },
          };
        }
        let cancelledOs = false;
        if (target.notificationId) cancelledOs = await cancelLocalReminder(target.notificationId);
        target.status = 'cancelled';
        return {
          content: `Cancelled reminder ${target.id} ("${target.title}", was ${new Date(target.at).toLocaleString()}). OS notification cancelled: ${cancelledOs}.`,
          step: { name: call.name, label: `Cancelled reminder ${target.id}`, ok: true },
        };
      }

      if (call.name === 'list_agents' && manageAgents) {
        const lines = state.agents.map((item) => {
          const files = state.files
            .filter((file) => file.agent === item.id)
            .map((file) => file.name)
            .join(', ');
          const readsInfo =
            item.id === GENERAL_AGENT_ID
              ? 'reads: everything'
              : `${item.reads
                  ? `loads ${item.reads.length} file(s) by name`
                  : 'loads shared root files (default)'}; folders: ${(item.readFolders ?? []).join(', ') || 'none'}`;
          return `${item.id} — ${item.name}; role: ${item.role}; tone: ${item.tone ?? 'none'}; memory: ${item.memoryMode}; model: ${item.model || 'default'}; ${readsInfo}; files: ${files || 'none'}`;
        });
        return {
          content: lines.join('\n'),
          step: { name: call.name, label: `Listed ${state.agents.length} agents`, ok: true },
        };
      }

      if (call.name === 'update_agent' && manageAgents) {
        const key = String(args.agent ?? '').trim().toLowerCase();
        const target = state.agents.find(
          (item) => item.id.toLowerCase() === key || item.name.toLowerCase() === key,
        );
        if (!target) {
          return {
            content: `No agent matching "${args.agent}". Use list_agents for ids.`,
            step: { name: call.name, label: 'Agent not found', ok: false },
          };
        }
        if (target.id === 'builder') {
          return {
            content: 'Senku is the system general agent and cannot be edited.',
            step: { name: call.name, label: 'Senku is read-only', ok: false },
          };
        }
        const changes: string[] = [];
        if (typeof args.role === 'string' && args.role.trim()) {
          target.role = args.role.trim().slice(0, 120);
          changes.push(`role: ${target.role}`);
        }
        if (typeof args.tone === 'string' && args.tone.trim()) {
          target.tone = args.tone.trim().slice(0, 60);
          changes.push(`tone: ${target.tone}`);
        }
        if (['workspace', 'ask', 'off'].includes(String(args.memoryMode))) {
          target.memoryMode = args.memoryMode as MemoryMode;
          changes.push(`memory: ${target.memoryMode}`);
        }
        if (typeof args.model === 'string') {
          const model = args.model.trim();
          if (model) target.model = model;
          else delete target.model;
          changes.push(`model: ${model || 'default'}`);
        }
        const names: string[] = Array.isArray(args.addFiles)
          ? args.addFiles
              .map((name: unknown) => String(name).trim())
              .filter((name: string) => /^[\w ./-]+\.md$/i.test(name))
              .slice(0, 4)
          : [];
        names.forEach((name) => ensureFile(state, name, target));
        target.memory = state.files.filter((file) => file.agent === target.id).length;
        if (names.length) changes.push(`files: ${names.join(', ')}`);
        if (Array.isArray(args.readFiles)) {
          const wanted = new Set(
            args.readFiles.map((name: unknown) => String(name).trim().toLowerCase()),
          );
          const ids = state.files
            .filter(
              (file) =>
                file.agent !== target.id &&
                (wanted.has(file.name.toLowerCase()) || wanted.has(filePath(file).toLowerCase())),
            )
            .map((file) => file.id);
          target.reads = ids;
          changes.push(
            ids.length
              ? `loads ${state.files.filter((file) => ids.includes(file.id)).map((file) => filePath(file)).join(', ')}`
              : 'loads no files by name',
          );
        }
        if (Array.isArray(args.readFolders)) {
          const folders: string[] = [...new Set(
            (args.readFolders as unknown[])
              .map((name: unknown) => String(name).trim().toLowerCase().replace(/^\/+|\/+$/g, '').split('/')[0])
              .filter((f: string) => Boolean(f)),
          )].slice(0, 8);
          target.readFolders = folders;
          changes.push(
            folders.length ? `reads folders ${folders.map((f) => `${f}/`).join(', ')}` : 'reads no extra folders',
          );
        }
        if (!changes.length) {
          return {
            content: 'No changes were supplied, so the agent is unchanged.',
            step: { name: call.name, label: 'Nothing to change', ok: false },
          };
        }
        // Senku is the only agent allowed to own files outside an agent
        // folder; everything else gets its desk under `<id>/`.
        if (target.id !== GENERAL_AGENT_ID) {
          state.files.forEach((file) => {
            if (file.agent === target.id && !filePath(file).includes('/')) {
              const moved = `${agentFolder(target)}/${filePath(file)}`;
              if (!fileAtPath(state, moved)) {
                const before = filePath(file);
                file.path = moved;
                file.name = pathName(moved);
                file.updatedAt = Date.now();
                changes.push(`moved ${before} into ${agentFolder(target)}/`);
              }
            }
          });
        }
        return {
          content: `Updated ${target.name}: ${changes.join('; ')}.`,
          step: { name: call.name, label: `Updated ${target.name}`, ok: true },
        };
      }

      if (call.name === 'draft_agent' && manageAgents) {
        if (!proposeAgent) {
          return {
            content: 'Drafting is unavailable in this session.',
            step: { name: call.name, label: 'Drafting unavailable', ok: false },
          };
        }
        const name = String(args.name ?? '').trim().slice(0, 40) || 'New agent';
        const memoryFiles = Array.isArray(args.memoryFiles)
          ? args.memoryFiles
              .map((file: unknown) => String(file).trim())
              .filter((file: string) => /^[\w ./-]+\.md$/i.test(file))
              .slice(0, 3)
          : [];
        const tools = Array.isArray(args.tools)
          ? args.tools
              .map((tool: unknown) => String(tool))
              .filter((tool: string) => ['Workspace memory', 'Photo input'].includes(tool))
          : [];
        const access = ACCESS_OPTIONS.includes(String(args.access))
          ? String(args.access)
          : ACCESS_OPTIONS[0];
        proposeAgent({
          name,
          role: String(args.role ?? 'Personal assistant').slice(0, 120),
          tone: String(args.tone ?? 'Direct').slice(0, 60),
          access,
          tools,
          memoryFiles: memoryFiles.length ? memoryFiles : ['notes.md'],
          description: String(args.summary ?? name).slice(0, 240),
        });
        return {
          content: `A draft spec for ${name} is on screen. It is not created until the user taps Approve & create. Tell them what it does and stop.`,
          step: { name: call.name, label: `Drafted ${name}`, ok: true },
        };
      }

      // ---- MCP: Senku management tools ----
      if (call.name === 'list_mcp_servers' && manageAgents) {
        const presets = MCP_PRESETS.map((p) => `${p.key} (${p.job}) <${p.url}>`).join('\n  ');
        const content = mcpServers.length
          ? mcpServers.map((cfg) => describeMcpServer(cfg, mcpSecrets)).join('\n')
          : `No MCP servers connected yet.\nAvailable one-per-job presets:\n  ${presets}`;
        return {
          content,
          step: { name: call.name, label: `Listed ${mcpServers.length} MCP servers`, ok: true },
        };
      }

      if (call.name === 'add_mcp_server' && manageAgents) {
        const presetKey = typeof args.preset === 'string' ? args.preset.trim().toLowerCase() : '';
        const preset = presetKey ? presetByKey(presetKey) : undefined;
        const url = String(args.url ?? preset?.url ?? '').trim();
        if (!url) {
          return {
            content: `No MCP server URL or known preset given. Presets: ${MCP_PRESETS.map((p) => p.key).join(', ')}. Or pass a custom url.`,
            step: { name: call.name, label: 'Nothing to add', ok: false },
          };
        }
        const existing = mcpServers.find((s) => s.url.replace(/\/+$/, '') === url.replace(/\/+$/, ''));
        if (existing) {
          return {
            content: `That server is already connected as "${existing.name}" (${existing.id}). Use test_mcp_server to refresh it, or set_mcp_access to change grants. One server per job — do not add a duplicate.`,
            step: { name: call.name, label: 'Already connected', ok: false },
          };
        }
        const auth: McpServerConfig['auth'] =
          args.auth === 'bearer' || args.auth === 'x-api-key' ? args.auth : preset?.auth ?? 'none';
        const id = preset
          ? `mcp-${preset.key}`
          : `mcp-${url.replace(/^https?:\/\//, '').split('/')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const cfg: McpServerConfig = {
          id,
          name: String(args.name ?? preset?.name ?? new URL(url).hostname).slice(0, 60),
          url,
          preset: preset?.key ?? null,
          enabled: true,
          agentIds: [],
          auth,
          allowPrivate: args.allowPrivate === true,
          tools: [],
          addedAt: Date.now(),
        };
        if (Array.isArray(args.agentIds)) {
          for (const nameOrId of args.agentIds as unknown[]) {
            const target = state.agents.find(
              (a) => a.id.toLowerCase() === String(nameOrId).toLowerCase() || a.name.toLowerCase() === String(nameOrId).toLowerCase(),
            );
            if (target && target.id !== GENERAL_AGENT_ID && !cfg.agentIds.includes(target.id)) cfg.agentIds.push(target.id);
          }
        }
        if (args.grantSelf === true && !cfg.agentIds.includes(GENERAL_AGENT_ID)) {
          cfg.agentIds.push(GENERAL_AGENT_ID);
        }
        try {
          const client = new McpClient(cfg, mcpSecrets?.[cfg.id]);
          const discovered = await client.discover();
          cfg.tools = discovered.tools;
          cfg.serverInfo = discovered.serverInfo;
          delete cfg.lastError;
          mcpServers.push(cfg);
          onMcpChanged?.();
          const toolLines = cfg.tools
            .map((t) => `${t.name}${t.readOnlyHint ? ' (read-only)' : ' (effectful)'}`)
            .join(', ');
          return {
            content: `Connected ${cfg.name} (${cfg.url})${cfg.serverInfo ? ` — ${cfg.serverInfo}` : ''}. Tools: ${toolLines || 'none advertised'}. Granted agents: ${cfg.agentIds.join(', ') || 'Senku only (use set_mcp_access to grant others)'}. These tools are callable from your NEXT tool call in this same turn — do not re-add or re-list the server; just call one of them now (namespaced as shown in your tool list).${preset?.oauthOnly ? ' WARNING: this server needs interactive OAuth sign-in in an approved client; SMAR cannot complete that yet — tell the user plainly if tools fail auth.' : ''}${preset?.note ? ` Note: ${preset.note}` : ''}`,
            step: { name: call.name, label: `Connected ${cfg.name}`, ok: true },
          };
        } catch (error) {
          cfg.lastError = ((error as Error)?.message ?? 'connection failed').slice(0, 200);
          mcpServers.push(cfg);
          onMcpChanged?.();
          return {
            content: `Saved ${cfg.name} (${cfg.url}) but connecting failed: ${cfg.lastError}. It is kept so the user can add a token in Settings and retry with test_mcp_server. Do not claim its tools work.`,
            step: { name: call.name, label: `Saved ${cfg.name} (unreachable)`, ok: false },
          };
        }
      }

      if (call.name === 'set_mcp_access' && manageAgents) {
        const cfg = findMcpServer(mcpServers, String(args.server ?? ''));
        if (!cfg) {
          return {
            content: `No MCP server matching "${args.server}". Use list_mcp_servers for ids.`,
            step: { name: call.name, label: 'Server not found', ok: false },
          };
        }
        const granted: string[] = [];
        const unknown: string[] = [];
        for (const nameOrId of (args.agentIds as unknown[]) ?? []) {
          const target = state.agents.find(
            (a) => a.id.toLowerCase() === String(nameOrId).toLowerCase() || a.name.toLowerCase() === String(nameOrId).toLowerCase(),
          );
          if (target) { if (!granted.includes(target.id)) granted.push(target.id); }
          else unknown.push(String(nameOrId));
        }
        cfg.agentIds = granted.filter((id) => id !== GENERAL_AGENT_ID);
        onMcpChanged?.();
        return {
          content: `${cfg.name} is now granted to: ${cfg.agentIds.join(', ') || 'no ordinary agents (Senku only)'}.${unknown.length ? ` Unknown agents ignored: ${unknown.join(', ')}.` : ''} Changes apply from the next turn.`,
          step: { name: call.name, label: `MCP access set for ${cfg.name}`, ok: true },
        };
      }

      if (call.name === 'test_mcp_server' && manageAgents) {
        const cfg = findMcpServer(mcpServers, String(args.server ?? ''));
        if (!cfg) {
          return {
            content: `No MCP server matching "${args.server}". Use list_mcp_servers for ids.`,
            step: { name: call.name, label: 'Server not found', ok: false },
          };
        }
        try {
          const client = new McpClient(cfg, mcpSecrets?.[cfg.id]);
          const discovered = await client.discover();
          cfg.tools = discovered.tools;
          cfg.serverInfo = discovered.serverInfo;
          delete cfg.lastError;
          onMcpChanged?.();
          return {
            content: `Reachable: ${describeMcpServer(cfg, mcpSecrets)}`,
            step: { name: call.name, label: `${cfg.name} reachable`, ok: true },
          };
        } catch (error) {
          cfg.lastError = ((error as Error)?.message ?? 'connection failed').slice(0, 200);
          onMcpChanged?.();
          return {
            content: `${cfg.name} is NOT reachable right now: ${cfg.lastError}. Common fixes: add/replace its token in Settings > Tool servers, allow private access for a LAN bridge, or check the server is online.`,
            step: { name: call.name, label: `${cfg.name} unreachable`, ok: false },
          };
        }
      }

      if (call.name === 'remove_mcp_server' && manageAgents) {
        const cfg = findMcpServer(mcpServers, String(args.server ?? ''));
        if (!cfg) {
          return {
            content: `No MCP server matching "${args.server}". Use list_mcp_servers for ids.`,
            step: { name: call.name, label: 'Server not found', ok: false },
          };
        }
        const idx = mcpServers.indexOf(cfg);
        if (idx >= 0) mcpServers.splice(idx, 1);
        // Token deletion happens in the UI/store layer via onMcpChanged consumers;
        // here we only drop the config (secrets are keyed by id, orphan is harmless).
        onMcpChanged?.();
        return {
          content: `Removed ${cfg.name} (${cfg.id}). Its tools are no longer available to any agent.`,
          step: { name: call.name, label: `Removed ${cfg.name}`, ok: true },
        };
      }

      // ---- MCP: dynamic tool calls ----
      const mcpParsed = parseMcpToolName(call.name);
      if (mcpParsed) {
        const cfg = mcpServers.find((s) => s.id === mcpParsed.serverId);
        if (!cfg || !canUseServer(cfg)) {
          return {
            content: `MCP server "${mcpParsed.serverId}" is not connected or not granted to this agent. Ask Senku to set it up (Build tab).`,
            step: { name: call.name, label: 'MCP not granted', ok: false },
          };
        }
        const cached = findCachedTool(cfg, mcpParsed.tool);
        if (!cached) {
          return {
            content: `Unknown tool "${mcpParsed.tool}" on ${cfg.name}. Its known tools: ${cfg.tools.map((t) => t.name).join(', ') || 'none'}.`,
            step: { name: call.name, label: 'Unknown MCP tool', ok: false },
          };
        }
        const readOnly = cached.readOnlyHint === true;
        if (!readOnly) {
          if (!allowWrites) {
            return {
              content: `Refused: "${cached.name}" on ${cfg.name} can change things outside SMAR, and writes are disabled. Tell the user plainly and stop.`,
              step: { name: call.name, label: 'MCP write blocked', ok: false },
            };
          }
          if (confirmWrites) {
            return {
              content: `Refused: "${cached.name}" on ${cfg.name} can change things outside SMAR, and "Confirm before an agent saves" is on. There is no approval card for external tools yet, so the call was NOT made. Tell the user to turn that setting off only if they trust this server, or grant a read-only tool instead.`,
              step: { name: call.name, label: 'MCP write needs confirm off', ok: false },
            };
          }
        }
        try {
          const client = new McpClient(cfg, mcpSecrets?.[cfg.id]);
          const result = await client.callTool(cached.name, args as Record<string, unknown>);
          const text = result.text?.trim() ? result.text : result.isError ? 'The MCP server reported an error with no details.' : 'The MCP server returned nothing.';
          return {
            content: `${result.isError ? 'MCP error: ' : ''}${clip(text, 6000)}`,
            step: { name: call.name, label: `${cfg.name}: ${cached.name}`, ok: !result.isError },
            ...(result.images.length ? { images: result.images.slice(0, 4) } : {}),
          };
        } catch (error) {
          return {
            content: `Error calling ${cfg.name}.${cached.name}: ${(error as Error)?.message ?? 'failed'}`,
            step: { name: call.name, label: `${cfg.name} call failed`, ok: false },
          };
        }
      }

      return {
        content: `Unknown tool: ${call.name}`,
        step: { name: call.name, label: 'Unknown tool', ok: false },
      };
    } catch (error) {
      const message = (error as Error)?.message ?? 'Tool failed.';
      return {
        content: `Error: ${message}`,
        step: { name: call.name, label: message.slice(0, 60), ok: false },
      };
    }
  };

  return {
    get definitions() {
      return definitions;
    },
    run,
    refreshDefinitions: () => {
      definitions = buildDefinitions();
      return definitions;
    },
  };
}



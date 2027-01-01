import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Clipboard from 'expo-clipboard';
import * as Calendar from 'expo-calendar';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { scheduleReminder, sendNotification } from './notifications';
import type { Agent, AppState, McpServerConfig, MemoryMode, ScheduledJob, WorkspaceFile } from '../types';
import { uid } from '../lib/id';
import { formatJobTime, jobStatus, parseTimeOfDay } from '../lib/jobs';
import { readTextWindow } from '../lib/textWindow';
import { validateAndSanitizeAvatarSvg } from '../lib/avatarSvg';
import {
  MAX_TITLE_CHARS,
  MAX_VISUAL_BYTES,
} from '../visual/contract';
import { parseDeclarativeVisual } from '../visual/declarative';
import {
  buildVisualDocument,
  byteSizeOf,
  lintVisualSource,
  type ThemeVars,
} from '../visual/visualDocument';
import { getVisualState } from '../visual/visualState';
import type { VisualProbeTelemetry } from '../visual/probeTelemetry';
import type { VisualStore } from '../visual/visualStore.web';
import {
  MCP_PRESETS,
  McpClient,
  checkedMcpUrl,
  findCachedTool,
  isPrivateHost,
  mcpToolName,
  parseMcpToolName,
  presetByKey,
} from './mcp';
import {
  TERMINAL_TOOL_NAMES,
  checkSessionAccess,
  parseTerminalCall,
  type TerminalToolName,
} from './terminal/contract';
import {
  APP_TOOL_NAMES,
  isMutatingAppTool,
  parseAppCall,
  type AppToolName,
} from './terminal/apps';
import type { TerminalClient } from './terminal/client';
import { compileSnapshot, type RawSnapshot, type RawSnapshotElement } from './browser/snapshot';
import { checkNavigation, guardAction, refGeneration } from './browser/policy';
import { browserStore } from './browser/browserStore';
import { BROWSER_TOOL_NAMES, parseBrowserCall, type BrowserToolName } from './browser/contract';
import type { BrowserActionResult, BrowserClient } from './browser/client';
import {
  agentFolder,
  canAgentReadFile,
  cloneFileForCopy,
  createAgentFromDraft,
  deleteAgent,
  deleteWorkspaceFolder,
  ensureFile,
  fileAtPath,
  fileById,
  filePath,
  GENERAL_AGENT_ID,
  isInAgentFolder,
  isTempWorkspaceFile,
  normalizePath,
  pathFolder,
  pathName,
  pathTopFolder,
  pruneTempFiles,
  pushAudit,
  readableFiles,
  recordMemory,
  removeWorkspaceFile,
  scopedWritePath,
} from '../lib/actions';

function localDateISO(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Cap MCP tools shown to the model so huge servers do not flood every request. */
const MAX_MCP_TOOLS_PER_SERVER = 24;
const MAX_MCP_TOOLS_TOTAL = 32;

export interface ToolStep {
  name: string;
  label: string;
  ok: boolean;
  /** True when the action only proposed something (approval card), not applied. */
  pending?: boolean;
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
  /** Expert domain knowledge; saved as expertise.md when the agent is created. */
  knowledge?: string;
  description: string;
  avatarSvg?: string;
}

const MAX_FETCH_CHARS = 16000;
const MAX_TOOL_CHARS = 8000;
const TOOL_SPILL_HEAD_CHARS = 4000;
const TOOL_SPILL_TAIL_CHARS = 4000;
/** Largest page read_workspace_file returns when asked for more. */
const MAX_READ_CHARS = 40000;
/** Per-file cap when searching text stored on disk; the whole file is never read. */
const SEARCH_DISK_BYTES = 64 * 1024;
/** Total bytes search_workspace may read from disk-backed text in one call. */
const SEARCH_DISK_BUDGET = 256 * 1024;
/**
 * Tools that change something. PLAN mode refuses all of them (MCP tools are
 * judged by their readOnlyHint instead). draft_agent is absent on purpose: it
 * only renders a card.
 */
const MUTATING_TOOLS = new Set([
  'write_workspace_file',
  'move_workspace_file',
  'copy_workspace_file',
  'delete_workspace_file',
  'delete_workspace_folder',
  'append_workspace_log',
  'update_self',
  'download_file',
  'update_agent',
  'create_agent',
  'delete_agent',
  'add_mcp_server',
  'set_mcp_access',
  'test_mcp_server',
  'remove_mcp_server',
  'send_notification',
  'schedule_reminder',
  'schedule_daily_job',
  'cancel_scheduled_job',
  'update_scheduled_job',
  'open_external',
  'copy_to_clipboard',
  'delegate_task',
  // Terminal mutations. The terminal itself is gated by terminalAccess and
  // the terminal setting; PLAN mode refuses these like any other mutation.
  'terminal_start',
  'terminal_input',
  'terminal_interrupt',
  'terminal_kill',
  'terminal_close',
  // Headless managed app mutations.
  'app_start',
  'app_stop',
  'app_restart',
  // Browser actions that can change something outside the page view.
  'browser_click',
  'browser_type',
  'browser_press',
  // In-place chat visual editing.
  'patch_visual',
]);
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const DOWNLOAD_MIME = /^(image\/(png|jpe?g|gif|webp)|application\/(pdf|json)|text\/(plain|csv|markdown))/i;

/** Validate an optional `avatarSvg` tool argument; `allowClear` permits `""` to reset. */
function parseAvatarSvgArg(
  raw: unknown,
  allowClear: boolean,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return { ok: false, error: 'avatarSvg must be a string.' };
  if (raw.trim() === '') return { ok: true, value: allowClear ? '' : undefined };
  const res = validateAndSanitizeAvatarSvg(raw);
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, value: res.svg };
}

/** Saved under the app's own documents directory; never outside the sandbox. */
function workspaceDir(): Directory {
  const dir = new Directory(Paths.document, 'workspace');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/**
 * Deletes every stored workspace file. Used by "Reset all app data":
 * clearing the snapshot alone strands the bytes on disk forever.
 */
export function clearWorkspaceFiles(): void {
  try {
    const dir = new Directory(Paths.document, 'workspace');
    if (!dir.exists) return;
    dir.list().forEach((entry) => {
      try {
        entry.delete();
      } catch {
        // One locked entry must not stop the reset.
      }
    });
  } catch {
    // Workspace unavailable: nothing to clear.
  }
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
        'Read one workspace file by name. Returns key/value rows and notes. Only files this agent may read are available. Large files are returned in pages: pass offset/limit to read the next part.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'File name, e.g. style-profile.md' },
          offset: { type: 'number', description: 'Optional character offset to start from (for long files).' },
          limit: { type: 'number', description: 'Optional max characters to return (default 4000, max 20000).' },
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
      name: 'delete_workspace_folder',
      description:
        'Delete an entire workspace folder and all files inside it. Senku can delete any folder; ordinary agents can only delete subfolders inside their own folder. Requires autonomous delete permissions (Senku or autoApprove).',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Folder path to delete, e.g. "old-notes" or "general/scratch"' },
        },
        required: ['folder'],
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
        "Refine YOUR OWN persona — tone, role, or avatarSvg, only for yourself, only when the user asks you to change how you work or look (e.g. 'be more concise', 'focus more on budgets', 'change your profile picture'). Sends a save card for approval when confirmation is on; never edits other agents (that is Senku's job via update_agent) and never changes your name, model, or memory mode. Only send the fields that change. Keep tone to 2-4 words and role to one short fragment.",
      parameters: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'One short sentence fragment refining your role' },
          tone: { type: 'string', description: '2-4 words refining your tone/voice' },
          avatarSvg: {
            type: 'string',
            description:
              'Optional square SVG avatar (<svg viewBox="0 0 64 64">...</svg>, vector shapes only, no scripts/external URLs/foreignObject, <= 12 KB). Pass "" to reset to default portrait/initials.',
          },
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
      name: 'open_external',
      description:
        "Open a link on the user's device (http/https page or mailto:/tel: app link). Always shows an approval card with the exact target first; nothing opens until the user taps Open.",
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute URL or app link, e.g. https://…, mailto:…, tel:+…' },
          title: { type: 'string', description: 'Optional short label for the card, e.g. "Maps route"' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'copy_to_clipboard',
      description:
        'Copy plain text to the device clipboard. Gated like other external writes (writes enabled); the user approves the copy on a card first.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: 'Text to copy (plain text, capped at 20000 chars)' } },
        required: ['text'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_clipboard',
      description:
        'Read the current plain-text clipboard. Only when the user explicitly asks what they copied - it can expose whatever they last copied.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_calendar',
      description:
        "Read the user's upcoming calendar events (read-only, permission-gated). Use it to plan around their schedule; never invent events. If permission is denied, say so and point to the device settings.",
      parameters: {
        type: 'object',
        properties: {
          days: { type: 'number', description: 'How many days ahead to read (1-30, default 7)' },
          limit: { type: 'number', description: 'Max events to return (1-20, default 10)' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'current_time',
      description:
        'The current local date and time with time zone. Use it whenever the user asks about today, now, or a deadline - never guess the time.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'start_walk',
      description:
        'Start GPS tracking of a walk. Distance is measured from position updates with noise filtering, so loops and back-and-forth count correctly. Needs location permission; ask the user to keep the app open.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'walk_status',
      description: 'How far the current walk has gone, or whether no walk is running.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'stop_walk',
      description:
        'Stop the walk, record km and minutes in your walk log (when writes are on), and return the totals.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
];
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
        'Change an existing agent in place: name, role, tone, avatarSvg, memory mode, per-agent model, or the workspace files it owns. Only send the fields that change.',
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string', description: 'Agent id or exact name from list_agents' },
          name: { type: 'string', description: 'New display name (up to 40 characters)' },
          role: { type: 'string', description: 'One short sentence fragment' },
          tone: { type: 'string', description: '2-4 words' },
          avatarSvg: {
            type: 'string',
            description:
              'Optional square SVG avatar (<svg viewBox="0 0 64 64">...</svg>, vector shapes only, no scripts/external URLs/foreignObject, <= 12 KB). Pass "" to reset to default portrait/initials.',
          },
          memoryMode: {
            type: 'string',
            enum: ['workspace', 'ask', 'off'],
            description: 'workspace = read and write; ask = show a save card; off = no workspace access',
          },
          mode: {
            type: 'string',
            enum: ['plan', 'build', 'auto'],
            description:
              'Working mode enforced by the runner: plan = inspect only; build = normal rules; auto = act without per-save approval (deletes still confirm unless autoApprove is true).',
          },
          autoApprove: {
            type: 'boolean',
            description:
              'When true, this agent can create, update, and delete files in its scope without confirmation cards, even if global confirmation is on.',
          },
          canManageAgents: {
            type: 'boolean',
            description:
              'When true, this agent can list, create, update, delete, and delegate to other agents and manage MCP servers.',
          },
          terminalAccess: {
            type: 'boolean',
            description: 'When true, grants Linux terminal (shell) tool access to this agent.',
          },
          knowledge: {
            type: 'string',
            description:
              'Expert domain knowledge to save into this agent expertise.md file (loaded every turn).',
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
      name: 'create_agent',
      description:
        'Create a new working agent immediately without waiting for a draft approval card. Use this when creating an agent directly or giving it full working capabilities.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '2-4 words' },
          role: { type: 'string', description: 'One short sentence fragment' },
          tone: { type: 'string', description: '2-4 words' },
          memoryMode: {
            type: 'string',
            enum: ['workspace', 'ask', 'off'],
            description: 'Default workspace',
          },
          mode: {
            type: 'string',
            enum: ['plan', 'build', 'auto'],
            description: 'Default build; use auto for autonomous work',
          },
          autoApprove: {
            type: 'boolean',
            description: 'Allow workspace CRUD and deletes without confirmation cards',
          },
          canManageAgents: {
            type: 'boolean',
            description: 'Allow managing/delegating to other agents',
          },
          terminalAccess: {
            type: 'boolean',
            description: 'Grant Linux shell tool access',
          },
          tools: {
            type: 'array',
            items: { type: 'string', enum: ['Workspace memory', 'Photo input'] },
          },
          memoryFiles: {
            type: 'array',
            description: '1-6 *.md file names inside the new agent folder',
            items: { type: 'string' },
          },
          readFiles: {
            type: 'array',
            items: { type: 'string' },
          },
          readFolders: {
            type: 'array',
            items: { type: 'string' },
          },
          knowledge: {
            type: 'string',
            description: '8-20 dense lines of domain expertise saved as expertise.md',
          },
          avatarSvg: {
            type: 'string',
            description:
              'Optional square SVG avatar (<svg viewBox="0 0 64 64">...</svg>, vector shapes only, <= 12 KB).',
          },
        },
        required: ['name', 'role'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_agent',
      description:
        'Delete an existing agent and its owned workspace files/sessions immediately. Cannot delete Senku (builder).',
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string', description: 'Agent id or exact name from list_agents' },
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
          knowledge: {
            type: 'string',
            description:
              'What an expert in this domain knows and how they reason: concepts, methods, numbers/thresholds, common mistakes, safety limits. 8-20 dense lines. Saved as expertise.md in the agent folder and loaded every turn. Always research this before drafting.',
          },
          avatarSvg: {
            type: 'string',
            description:
              'Optional bespoke square SVG avatar (<svg viewBox="0 0 64 64">...</svg>, vector shapes only, no scripts/external URLs/foreignObject, <= 12 KB).',
          },
          summary: { type: 'string', description: 'One sentence on what it does' },
        },
        required: ['name', 'role', 'tone', 'access', 'memoryFiles'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delegate_task',
      description:
        'Hand ONE bounded subtask to an existing agent and get its result back. The agent runs with its own role, memory and folder rules (sequentially - you wait for it), and its reply is shown as a card in this chat. Use it when another agent is the specialist; never delegate the whole conversation, and never to yourself.',
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string', description: 'Agent id or exact name from list_agents' },
          task: {
            type: 'string',
            description:
              'One self-contained instruction: what to do and what to return. The agent does not see this chat.',
          },
        },
        required: ['agent', 'task'],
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

/** Notifications, reminders, and daily background jobs — available to every agent. */
const SCHEDULE_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'send_notification',
      description:
        'Show one system notification right now (title + short body). Use when the user asked to be notified, or when a long job just finished and they wanted to hear about it.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short notification title' },
          body: { type: 'string', description: 'One or two sentences of detail' },
        },
        required: ['title', 'body'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_reminder',
      description:
        'Schedule a reminder notification - once, or repeating daily/weekly ("remind me every day at 8"). "when" must be an ISO 8601 date-time; for repeats only its clock time (and weekday for weekly) is used. Works on the device with no server; returns a reminder id.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short reminder title' },
          body: { type: 'string', description: 'What to remember, one or two sentences' },
          when: { type: 'string', description: 'ISO 8601 date-time, e.g. 2026-12-15T08:00:00' },
          repeat: {
            type: 'string',
            enum: ['once', 'daily', 'weekly'],
            description: 'How often it repeats. Default: once',
          },
        },
        required: ['title', 'body', 'when'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_daily_job',
      description:
        'Schedule a job for YOURSELF that runs once a day in the background: at the given time you get the prompt as a fresh turn, work on it (tools included), and the result lands in this chat with a notification. The phone decides the exact moment (never before the time; may be delayed while it sleeps). Use when the user says "every day at X do Y".',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What to do each day, written as your own instruction' },
          time: { type: 'string', description: 'Local time of day, 24h "HH:MM", e.g. 08:00' },
        },
        required: ['prompt', 'time'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_scheduled_jobs',
      description: 'List your daily background jobs with their ids, times, and last result.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_scheduled_job',
      description: 'Cancel one of your daily background jobs by id (see list_scheduled_jobs).',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Job id, e.g. job-abc123' } },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_scheduled_job',
      description:
        'Change one of your daily background jobs in place: new prompt, new time, or pause/resume. Only send the fields that change.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Job id, e.g. job-abc123' },
          prompt: { type: 'string', description: 'New instruction (optional)' },
          time: { type: 'string', description: 'New local time "HH:MM" (optional)' },
          enabled: { type: 'boolean', description: 'true resumes, false pauses (optional)' },
        },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
];

const VISUAL_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_visuals',
      description:
        'List interactive or declarative visuals previously rendered in this chat (newest first), including their visualId, title, status, and version so you can inspect or patch one in place.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Optional session id filter; defaults to all sessions in this chat' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_visual',
      description:
        'Read the source (HTML/CSS/SVG/JS or declarative JSON) and current interactive widget state of an existing chat visual by visualId.',
      parameters: {
        type: 'object',
        properties: {
          visualId: { type: 'string', description: 'The visualId of the chat visual to inspect' },
          startLine: { type: 'integer', description: 'Optional 1-based start line' },
          endLine: { type: 'integer', description: 'Optional 1-based end line' },
        },
        required: ['visualId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_visual',
      description:
        'Validate and run post-render DOM/layout/SVG/contrast checks on an existing visual (by visualId) or draft source before emitting or committing.',
      parameters: {
        type: 'object',
        properties: {
          visualId: { type: 'string', description: 'Existing visualId to check' },
          source: { type: 'string', description: 'Draft HTML/CSS/SVG/JS or declarative JSON source to check' },
          title: { type: 'string', description: 'Optional title for the check document' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'patch_visual',
      description:
        'Edit an existing chat visual in place by visualId (updates the existing card cleanly instead of creating a duplicate). Prefer targeted search-and-replace edits; runs lint and post-render WebView telemetry checks before committing.',
      parameters: {
        type: 'object',
        properties: {
          visualId: { type: 'string', description: 'The visualId of the chat visual to update in place' },
          title: { type: 'string', description: 'Optional new title for the visual card' },
          edits: {
            type: 'array',
            description: 'Ordered search-and-replace patches applied to the existing visual source',
            items: {
              type: 'object',
              properties: {
                find: { type: 'string', description: 'Exact substring to locate in the current visual source' },
                replace: { type: 'string', description: 'Replacement text' },
                replaceAll: { type: 'boolean', description: 'Replace all occurrences instead of the first only' },
              },
              required: ['find', 'replace'],
              additionalProperties: false,
            },
          },
          source: {
            type: 'string',
            description: 'Optional full replacement source (use edits for targeted changes when possible)',
          },
        },
        required: ['visualId'],
        additionalProperties: false,
      },
    },
  },
];

function clip(value: string, limit = MAX_TOOL_CHARS): string {
  return value.length > limit ? `${value.slice(0, limit)}\n… clipped` : value;
}

type ToolErrorKind = 'invalid_arguments' | 'not_found' | 'blocked' | 'failed';

/**
 * One shape for tool failures so the model can act on them: what kind of
 * error, what exactly failed, and the next valid action.
 */
function toolError(kind: ToolErrorKind, what: string, next: string): string {
  return `Tool error (${kind}): ${what}\nNext: ${next}`;
}

/**
 * Uniform read-back after a workspace mutation: what the state says now, so
 * the model can verify its change instead of assuming it worked.
 */
function readBack(state: AppState, path: string): string {
  const file = fileAtPath(state, path);
  if (!file) return `Read-back: ${path} does not exist now.`;
  if (file.binary) {
    const kind = file.textOnDisk ? `${file.mime ?? 'text'}, text on disk` : file.mime ?? 'file';
    return `Read-back: ${path} exists (${kind}, ${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB).`;
  }
  const notes = (file.notes ?? '').length;
  return `Read-back: ${path} now has ${file.rows.length} row${file.rows.length === 1 ? '' : 's'} and ${notes} note char${notes === 1 ? '' : 's'}.`;
}

function isBlockedHost(hostname: string): boolean {
  // One shared guard for fetch_url/download and MCP URLs (CGNAT, IPv6, etc.).
  return isPrivateHost(hostname);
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
    const text = /html/i.test(contentType) ? htmlToText(raw) : raw;
    return clip(text, MAX_FETCH_CHARS) || 'The page had no readable text.';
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

let baseToolChars: { normal: number; manage: number } | null = null;

/** Estimated token count of the tool definitions sent for this agent. */
export function toolSchemaTokens(state: AppState, agent: Agent, manageAgents = false): number {
  if (!baseToolChars) {
    const chars = (manage: boolean) =>
      JSON.stringify(
        manage
          ? [...BASE_TOOL_DEFINITIONS, ...SCHEDULE_TOOL_DEFINITIONS, ...AGENT_TOOL_DEFINITIONS, ...MCP_MANAGE_DEFINITIONS]
          : [...BASE_TOOL_DEFINITIONS, ...SCHEDULE_TOOL_DEFINITIONS],
      ).length;
    baseToolChars = { normal: chars(false), manage: chars(true) };
  }
  let mcpChars = 0;
  let mcpBudget = MAX_MCP_TOOLS_TOTAL;
  const servers = (state.mcpServers ?? []).filter(
    (cfg) => cfg.enabled && (agent.id === GENERAL_AGENT_ID || cfg.agentIds.includes(agent.id)),
  );
  for (const cfg of servers) {
    if (mcpBudget <= 0) break;
    // Same caps and order as buildDefinitions, so the estimate matches the wire.
    const ordered = [
      ...cfg.tools.filter((tool) => tool.readOnlyHint),
      ...cfg.tools.filter((tool) => !tool.readOnlyHint),
    ].slice(0, Math.min(MAX_MCP_TOOLS_PER_SERVER, mcpBudget));
    mcpBudget -= ordered.length;
    for (const tool of ordered) {
      mcpChars += JSON.stringify({
        name: mcpToolName(cfg.id, tool.name),
        description: `[${cfg.name}] ${tool.title ?? tool.name}${tool.description ? ` — ${tool.description.slice(0, 400)}` : ''}${tool.readOnlyHint ? '' : ' (effectful tool: needs writes enabled and confirmation off)'}`,
        parameters: sanitizeSchema(tool.inputSchema),
      }).length;
    }
  }
  return Math.ceil(((manageAgents ? baseToolChars.manage : baseToolChars.normal) + mcpChars) / 4);
}

function findMcpServer(servers: McpServerConfig[], key: string): McpServerConfig | undefined {
  const k = key.trim().toLowerCase();
  return servers.find(
    (s) => s.id.toLowerCase() === k || s.name.toLowerCase() === k || s.preset?.toLowerCase() === k,
  );
}

function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.username || url.password) {
      url.username = 'redacted';
      url.password = '';
    }
    return url.toString();
  } catch {
    return raw;
  }
}

function describeMcpServer(cfg: McpServerConfig, secrets?: Record<string, string>): string {
  const tools = cfg.tools
    .map((t) => `${t.name}${t.readOnlyHint ? ' (read-only)' : ' (effectful)'}`)
    .join(', ');
  const hasSecret = Boolean(secrets?.[cfg.id]?.trim());
  return `${cfg.id} — ${cfg.name} <${redactUrl(cfg.url)}> preset:${cfg.preset ?? 'custom'} enabled:${cfg.enabled} agents:${cfg.agentIds.join(',') || 'none'} auth:${cfg.auth}${hasSecret ? ' token:set' : ' token:none'}${cfg.serverInfo ? ` server:${cfg.serverInfo}` : ''}${cfg.lastError ? ` lastError:${cfg.lastError}` : ''}\n  tools: ${tools || 'none discovered yet'}`;
}

/** Run-control tools for multi-step TaskRun tracking; registered when a run controller is active. */
export const RUN_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'update_plan',
      description:
        'Create or update the step-by-step plan and checkpoint for a multi-step task. Use this for tasks that need multiple steps, and keep item statuses current (pending, in_progress, done, failed, skipped).',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: 'Ordered list of plan steps (2-8 items recommended, max 12).',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'failed', 'skipped'] },
                detail: { type: 'string' },
              },
              required: ['id', 'title', 'status'],
              additionalProperties: false,
            },
          },
          checkpoint_summary: { type: 'string', description: 'Short summary of progress so far.' },
          facts: { type: 'array', items: { type: 'string' }, description: 'Key facts discovered.' },
          artifacts: { type: 'array', items: { type: 'string' }, description: 'File paths or IDs created/updated.' },
          next_action: { type: 'string', description: 'Immediate next action to take.' },
        },
        required: ['items'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_task',
      description:
        'Mark a multi-step planned task as completed (or report a blocker) after all plan items are done or skipped and checks are verified.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Concise summary of what was completed.' },
          checks: {
            type: 'array',
            description: 'Optional acceptance checks with evidence.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                description: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'passed', 'failed', 'skipped'] },
                evidence: { type: 'string' },
              },
              required: ['description', 'status'],
              additionalProperties: false,
            },
          },
          artifacts: { type: 'array', items: { type: 'string' } },
          blocker: { type: 'string', description: 'Set if the task cannot finish and needs user input/help.' },
        },
        required: ['summary'],
        additionalProperties: false,
      },
    },
  },
];

/** Agent tools for the Linux terminal; registered only when enabled and allowed. */
const TERMINAL_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'terminal_start',
      description:
        'Start a shell session in the Linux environment. Give a command for a one-shot job (real exit code) or omit it for an interactive shell. Returns a session id and first output.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command line to run (command mode).' },
          cwd: { type: 'string', description: 'Absolute working directory inside the environment.' },
          label: { type: 'string', description: 'Short label shown in the Terminal tab.' },
          mode: { type: 'string', enum: ['command', 'interactive'], description: 'Defaults from whether command is given.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_read',
      description:
        'Read new output from one of your sessions since a cursor. Returns output, the next cursor, status, exit code and any truncation marker. wait_ms waits briefly for more output.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string' },
          cursor: { type: 'integer', description: 'Next sequence to read; omit to continue from your last read.' },
          wait_ms: { type: 'integer', description: 'Wait up to 10000 ms for new output.' },
          max_chars: { type: 'integer', description: 'Cap on returned characters.' },
        },
        required: ['session_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_wait',
      description: 'Wait for a command-mode session to exit (short timeout). Does not transfer output.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string' },
          timeout_ms: { type: 'integer', description: 'Up to 10000 ms.' },
        },
        required: ['session_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_input',
      description:
        'Send text to an interactive session you own (for example an answer to a prompt). Refused while the user is in control.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string' },
          text: { type: 'string' },
          newline: { type: 'boolean', description: 'Append Enter (default false).' },
        },
        required: ['session_id', 'text'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_interrupt',
      description: 'Send Ctrl-C (SIGINT) to the foreground process group of your session.',
      parameters: {
        type: 'object',
        properties: { session_id: { type: 'string' } },
        required: ['session_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_kill',
      description: 'Terminate your session and its process group.',
      parameters: {
        type: 'object',
        properties: { session_id: { type: 'string' } },
        required: ['session_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_list',
      description: 'List your terminal sessions with owner, mode, status, control state and working directory.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'terminal_close',
      description: 'Close one of your sessions. Never closes a user-owned session.',
      parameters: {
        type: 'object',
        properties: { session_id: { type: 'string' } },
        required: ['session_id'],
        additionalProperties: false,
      },
    },
  },
];

/** Agent tools for headless Engine-managed local web apps in /home/smar/apps/<app-id>/. */
const APP_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'app_start',
      description:
        'Start a local web app from /home/smar/apps/<app_id>/smar-app.json on a dynamically allocated 127.0.0.1:<PORT> (passed as PORT env var), run an HTTP healthcheck, and return its URL or startup crash logs.',
      parameters: {
        type: 'object',
        properties: {
          app_id: { type: 'string', description: 'Lowercase slug (e.g. "budget-app", "bill-splitter").' },
          name: { type: 'string', description: 'Human-friendly title (optional if in smar-app.json).' },
          description: { type: 'string', description: 'Short summary for the user.' },
          command: { type: 'string', description: 'Shell command to start the server (uses $PORT). Optional if in smar-app.json or static HTML.' },
          cwd: { type: 'string', description: 'Working directory (defaults to /home/smar/apps/<app_id>).' },
          health_path: { type: 'string', description: 'HTTP path to probe on startup (default "/").' },
          timeout_ms: { type: 'number', description: 'Startup healthcheck timeout in ms (1000-15000).' },
        },
        required: ['app_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_stop',
      description: 'Stop a running managed local web app.',
      parameters: {
        type: 'object',
        properties: { app_id: { type: 'string' } },
        required: ['app_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_restart',
      description: 'Restart a managed local web app and re-run its HTTP healthcheck.',
      parameters: {
        type: 'object',
        properties: {
          app_id: { type: 'string' },
          timeout_ms: { type: 'number' },
        },
        required: ['app_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_status',
      description: 'Check live status, port, and URL of a managed local web app.',
      parameters: {
        type: 'object',
        properties: { app_id: { type: 'string' } },
        required: ['app_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_logs',
      description: 'Read recent stdout/stderr logs from a managed local web app.',
      parameters: {
        type: 'object',
        properties: {
          app_id: { type: 'string' },
          tail_lines: { type: 'number', description: 'Number of trailing lines (1-400, default 100).' },
        },
        required: ['app_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'app_list',
      description: 'List all saved and running managed local web apps in /home/smar/apps/.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'present_app',
      description:
        'Show an interactive App Card in Chat so the user can open the app in SMAR Browser (with automatic wake if stopped later).',
      parameters: {
        type: 'object',
        properties: {
          app_id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          auto_open: { type: 'boolean', description: 'If true, also open the app in SMAR Browser immediately.' },
        },
        required: ['app_id'],
        additionalProperties: false,
      },
    },
  },
];

/** Agent tools for the in-app browser; registered when automation is on. */
const BROWSER_TOOL_DEFINITIONS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'browser_open',
      description:
        'Open an http(s) page in the in-app browser. Private/LAN origins need the user to confirm them in the Browser screen.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_snapshot',
      description:
        'Read the current page: title, URL, generation, visible text, links, buttons and inputs (values are never included).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: 'Click an element by ref from the latest snapshot. Payment/checkout targets are refused.',
      parameters: {
        type: 'object',
        properties: { ref: { type: 'string' } },
        required: ['ref'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description:
        'Type into a field by ref from the latest snapshot. Password, card and OTP fields require the user; refs from an older page are refused.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          text: { type: 'string' },
          submit: { type: 'boolean', description: 'Press Enter after typing.' },
        },
        required: ['ref', 'text'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_press',
      description: 'Press a key (Enter, Tab, Escape, arrows) on the focused element.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_scroll',
      description: 'Scroll the page by dx/dy pixels.',
      parameters: {
        type: 'object',
        properties: { dx: { type: 'integer' }, dy: { type: 'integer' } },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_wait',
      description: 'Wait up to 10000 ms for the page to change (bounded).',
      parameters: {
        type: 'object',
        properties: { ms: { type: 'integer' } },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_screenshot',
      description: 'Capture the visible page as an image you can inspect.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_back',
      description: 'Go back one page.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_close',
      description: 'Close the browser page.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
];

export function createToolRunner(params: {
  state: AppState;
  agent: Agent;
  allowWrites: boolean;
  confirmWrites: boolean;
  /**
   * Gate for effectful MCP tools (writes outside SMAR). Defaults to
   * allowWrites; the builder's workspace-write override must not unlock
   * external side effects.
   */
  allowExternalWrites?: boolean;
  suggestSave: (input: {
    fileName: string;
    rows: [string, string][];
    notes?: string;
    /** When set, the approved card appends this line to notes instead of merging rows. */
    appendToNotes?: string;
    /** When set, approving the card also applies this change to the agent. */
    agentPatch?: { agentId: string; name?: string; tone?: string; role?: string; avatarSvg?: string };
  }) => void;
  /**
   * Destructive deletes go through a confirmation card: the runner shows it
   * and reports the delete as pending, never deleting inline. Optional for
   * headless callers/tests — without it, deletes are refused rather than run.
   */
  suggestDelete?: (input: {
    fileId: string;
    path: string;
    agentId?: string;
    agentName?: string;
    filesCount?: number;
  }) => void;
  /** Override the confirmation gate (tests/headless). Defaults to card. */
  deleteMode?: 'card' | 'immediate';
  /** open_external approval card (mirrors suggestDelete). */
  suggestOpen?: (input: { url: string; title?: string }) => void;
  /** Override the link card (tests/headless). Defaults to card. */
  openMode?: 'card' | 'immediate';
  /** Actually opens a link: the card's button or immediate mode calls this. */
  openExternal?: (url: string) => Promise<void> | void;
  /** Clipboard-write approval card (mirrors suggestDelete). */
  suggestClipboard?: (input: { text: string }) => void;
  /** Override the clipboard card (tests/headless). Defaults to card. */
  clipboardMode?: 'card' | 'immediate';
  /** Builder only: expose the agent-management tools. */
  manageAgents?: boolean;
  proposeAgent?: (draft: AgentDraftInput) => void;
  /** MCP server secrets (serverId -> token) from SecureStore. Never logged. */
  mcpSecrets?: Record<string, string>;
  /** Called after any MCP config change so the caller can persist state. */
  onMcpChanged?: () => void;
  /**
   * Senku only: runs one bounded subtask on another agent and returns its
   * result. Injected by the caller because the runner cannot call the model
   * loop itself (tools -> llm would be a cycle).
   */
  delegate?: (input: { agentId: string; task: string }) => Promise<{ content: string; step: ToolStep }>;
  /** Walk tracking, injected by the app (GPS lives in services/walkTracker.ts). */
  walk?: {
    start: () => Promise<string>;
    stop: () => Promise<{ km: number; minutes: number; points: number } | null>;
    status: () => string;
  };
  /**
   * Linux terminal client (Power native module bound to the engine). Omitted
   * when the engine is unavailable; terminal calls then report ENGINE_MISSING.
   */
  terminal?: TerminalClient;
  /** True when the user/agent has terminal access enabled, but rootfs is not set up yet. */
  terminalNotSetup?: boolean;
  /** Called when start_walk succeeds so the UI can show a start card. */
  onWalkStarted?: (status: string) => void;
  /** Called when present_app emits an interactive App Card in Chat. */
  onPresentApp?: (input: {
    appId: string;
    name: string;
    description?: string;
    url?: string;
    port?: number;
    status?: 'running' | 'stopped' | 'crashed';
    agentId?: string;
    autoOpen?: boolean;
  }) => void;
  /** Browser automation client (Power WebView runtime). Omitted when unavailable. */
  browser?: BrowserClient;
  /** Ask the user to confirm a private/LAN origin. Default refuses. */
  confirmPrivateOrigin?: (origin: string) => Promise<boolean>;
  /** Active TaskRun hooks for update_plan and complete_task. */
  runControl?: {
    onUpdatePlan: (args: {
      items?: Array<{ id?: string; title?: string; status?: string; detail?: string }>;
      checkpoint_summary?: string;
      facts?: string[];
      artifacts?: string[];
      next_action?: string;
    }) => { ok: boolean; error?: string; message: string };
    onCompleteTask: (args: {
      summary?: string;
      checks?: Array<{ id?: string; description?: string; status?: string; evidence?: string }>;
      artifacts?: string[];
      blocker?: string;
    }) => { ok: boolean; error?: string; completed: boolean; blocked: boolean; message: string };
  };
  /** Optional visual store override (defaults to platform visualStore). */
  visualStore?: Pick<VisualStore, 'get' | 'update'>;
  /** Optional hidden WebView probe runner for post-render DOM/SVG/contrast telemetry. */
  probeVisual?: (doc: string) => Promise<{ ok: boolean; errors: string[]; telemetry?: VisualProbeTelemetry }>;
  /** Called after patch_visual updates a visual in place so the chat card refreshes cleanly. */
  onVisualUpdated?: (input: { visualId: string; title?: string; version: number }) => void;
  /** Active theme variables for accurate probe contrast/dark-mode evaluation. */
  themeVars?: Partial<ThemeVars>;
}): ToolRunner {
  const {
    state,
    agent,
    suggestSave,
    suggestDelete,
    deleteMode: callerDeleteMode,
    manageAgents,
    proposeAgent,
    mcpSecrets,
    onMcpChanged,
    delegate,
    suggestOpen,
    openMode,
    openExternal,
    suggestClipboard,
    clipboardMode,
    walk,
    terminal,
    terminalNotSetup,
    onWalkStarted,
    browser,
    confirmPrivateOrigin,
    runControl,
  } = params;
  const mode = agent.mode ?? 'build';
  const isAutonomous = agent.id === GENERAL_AGENT_ID || agent.autoApprove === true;
  const deleteMode =
    callerDeleteMode ?? (isAutonomous && mode !== 'plan' ? 'immediate' : 'card');
  // Enforced here, not in the prompt: AUTO/autoApprove skips per-save approval.
  const allowWrites = isAutonomous ? true : params.allowWrites;
  const confirmWrites = mode === 'auto' || isAutonomous ? false : params.confirmWrites;
  const allowExternalWrites = params.allowExternalWrites ?? allowWrites;
  const mcpServers: McpServerConfig[] = state.mcpServers ?? (state.mcpServers = []);
  const seenCalls = new Map<string, number>();
  const canUseServer = (cfg: McpServerConfig) =>
    cfg.enabled && (agent.id === GENERAL_AGENT_ID || cfg.agentIds.includes(agent.id));
  let definitions: ToolDef[] = [];
  const buildDefinitions = (): ToolDef[] => {
    let mcpBudget = MAX_MCP_TOOLS_TOTAL;
    const mcpDefinitions: ToolDef[] = [];
    for (const cfg of mcpServers.filter(canUseServer)) {
      if (mcpBudget <= 0) break;
      // Read-only tools first, then effectful ones, capped per server.
      const ordered = [
        ...cfg.tools.filter((tool) => tool.readOnlyHint),
        ...cfg.tools.filter((tool) => !tool.readOnlyHint),
      ].slice(0, Math.min(MAX_MCP_TOOLS_PER_SERVER, mcpBudget));
      mcpBudget -= ordered.length;
      for (const tool of ordered) {
        const schema = sanitizeSchema(tool.inputSchema);
        mcpDefinitions.push({
          type: 'function' as const,
          function: {
            name: mcpToolName(cfg.id, tool.name),
            description: `[${cfg.name}] ${tool.title ?? tool.name}${tool.description ? ` — ${tool.description.slice(0, 400)}` : ''}${tool.readOnlyHint ? '' : ' (effectful tool: needs writes enabled and confirmation off)'}`,
            parameters: schema,
          },
        });
      }
    }
    return [
      ...BASE_TOOL_DEFINITIONS,
      ...SCHEDULE_TOOL_DEFINITIONS,
      ...(state.settings.visualReplies !== false ? VISUAL_TOOL_DEFINITIONS : []),
      ...(runControl ? RUN_TOOL_DEFINITIONS : []),
      ...(manageAgents ? [...AGENT_TOOL_DEFINITIONS, ...MCP_MANAGE_DEFINITIONS] : []),
      // Terminal tools exist only when the feature is on, the agent is
      // allowed, and an engine client is actually connected. Without a client
      // they would always fail, so they are not advertised; a stale call is
      // still answered with ENGINE_MISSING by the runner.
      ...((terminal || terminalNotSetup) && state.settings.terminalEnabled !== false && agent.terminalAccess === true
        ? [...TERMINAL_TOOL_DEFINITIONS, ...APP_TOOL_DEFINITIONS]
        : []),
      ...(browser && state.settings.terminalEnabled !== false && state.settings.terminalBrowserAutomation !== false
        ? BROWSER_TOOL_DEFINITIONS
        : []),
      ...mcpDefinitions,
    ];
  };
  definitions = buildDefinitions();

  /** Actions that leave the app are gated by the external-write permission. */
  const blockedExternal = (name: string, label: string): ToolRunResult => ({
    content: toolError(
      'blocked',
      `${label} is disabled (agents cannot act outside the app).`,
      'Tell the user to enable "Agents can write" in Settings.',
    ),
    step: { name, label: `${label} blocked`, ok: false },
  });

  const terminalMissing = (name: string): ToolRunResult => ({
    content: toolError(
      'failed',
      'Linux environment is not set up.',
      'Do not invent an OS, kernel, or installed tools. Tell the user plainly that Linux is not set up and give the setup path: Settings → Advanced → Computer → Set up Linux environment.',
    ),
    step: { name, label: 'Linux not set up', ok: false },
  });

  /**
   * One terminal tool call: validate with the contract, enforce session
   * ownership/control, then delegate to the engine client. Read-only tools are
   * never batched with this runner (terminal_read/wait can block).
   */
  const runTerminal = async (name: TerminalToolName, raw: string): Promise<ToolRunResult> => {
    let payload: unknown = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      return {
        content: toolError('invalid_arguments', 'The arguments were not valid JSON.', 'Retry with valid JSON matching the schema.'),
        step: { name, label: 'Invalid arguments', ok: false },
      };
    }
    const parsed = parseTerminalCall(name, payload);
    if (!parsed.ok) {
      return {
        content: toolError('invalid_arguments', parsed.error, 'Retry with arguments matching the tool schema.'),
        step: { name, label: 'Invalid arguments', ok: false },
      };
    }
    const call = parsed.value;
    if (!terminal) return terminalMissing(name);

    if ('session_id' in call.args) {
      const facts = await terminal.session(call.args.session_id);
      const access = checkSessionAccess(name, facts, agent.id);
      if (!access.ok) {
        const detail =
          access.code === 'NOT_FOUND'
            ? `No session "${call.args.session_id}".`
            : access.code === 'PERMISSION_DENIED'
              ? `Session "${call.args.session_id}" belongs to the user or another agent.`
              : `The user is in control of session "${call.args.session_id}".`;
        return {
          content: toolError(
            access.code === 'NOT_FOUND' ? 'not_found' : 'blocked',
            detail,
            access.code === 'USER_IN_CONTROL'
              ? 'Reading is still allowed; wait until the user hands control back.'
              : 'Use terminal_list to see your sessions.',
          ),
          step: { name, label: access.code, ok: false },
        };
      }
    }

    try {
      switch (call.tool) {
        case 'terminal_start': {
          const result = await terminal.start(call.args);
          return {
            content: `Started ${result.sessionId} (${result.mode}, ${result.status}) at cursor ${result.cursor}.\n${result.output || '(no output yet)'}`,
            step: { name, label: `Started ${result.sessionId}`, ok: true },
          };
        }
        case 'terminal_read': {
          const result = await terminal.read(call.args);
          const exit = result.exitCode !== undefined ? ` exit ${result.exitCode}` : '';
          const gap =
            result.truncatedBefore !== undefined
              ? `\n[output before seq ${result.truncatedBefore} was dropped]`
              : '';
          return {
            content: `[${result.sessionId} ${result.status}${exit} · cursor ${result.cursor} · ${result.control} in control]\n${result.output || '(no new output)'}${gap}`,
            step: { name, label: `Read ${result.sessionId}`, ok: true },
          };
        }
        case 'terminal_wait': {
          const result = await terminal.wait(call.args);
          const exit = result.exitCode !== undefined ? ` (exit ${result.exitCode})` : '';
          return {
            content: `Session ${result.sessionId}: ${result.status}${exit}${result.timedOut ? ' - still running, timed out' : ''}.`,
            step: { name, label: `Waited ${result.sessionId}`, ok: true },
          };
        }
        case 'terminal_input': {
          const result = await terminal.input(call.args);
          return {
            content: `Sent input to ${result.sessionId}. Status ${result.status}, cursor ${result.cursor}.`,
            step: { name, label: `Input ${result.sessionId}`, ok: true },
          };
        }
        case 'terminal_interrupt':
        case 'terminal_kill': {
          const result =
            call.tool === 'terminal_interrupt'
              ? await terminal.interrupt(call.args)
              : await terminal.kill(call.args);
          return {
            content: `${call.tool === 'terminal_interrupt' ? 'Interrupted' : 'Killed'} ${result.sessionId}. Status ${result.status}.`,
            step: { name, label: `${call.tool} ${result.sessionId}`, ok: true },
          };
        }
        case 'terminal_list': {
          const result = await terminal.list();
          const owned = result.sessions.filter(
            (item) => item.owner.kind === 'agent' && item.owner.agentId === agent.id,
          );
          if (!owned.length) {
            return { content: 'No terminal sessions you own.', step: { name, label: 'Listed 0 sessions', ok: true } };
          }
          const lines = owned.map(
            (item) =>
              `${item.sessionId} — ${item.owner.kind === 'user' ? 'user' : item.owner.agentId}; ${item.mode}; ${item.status}; cwd ${item.cwd}${item.label ? `; ${item.label}` : ''}${item.control === 'user' ? '; user in control' : ''}`,
          );
          return { content: lines.join('\n'), step: { name, label: `Listed ${lines.length} sessions`, ok: true } };
        }
        case 'terminal_close': {
          const result = await terminal.close(call.args);
          return {
            content: `Closed ${result.sessionId}: ${result.closed ? 'yes' : 'no'}.`,
            step: { name, label: `Closed ${result.sessionId}`, ok: true },
          };
        }
      }
      return {
        content: toolError('failed', 'Unknown terminal tool.', 'Use one of the terminal tools from the schema.'),
        step: { name, label: 'Unknown tool', ok: false },
      };
    } catch (error) {
      return {
        content: toolError(
          'failed',
          `${name} failed: ${(error as Error)?.message ?? 'unknown error'}.`,
          'Do not claim it worked; report the error to the user.',
        ),
        step: { name, label: 'Engine error', ok: false },
      };
    }
  };

  const runAppTool = async (name: AppToolName, raw: string): Promise<ToolRunResult> => {
    let payload: unknown = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      return {
        content: toolError('invalid_arguments', 'The arguments were not valid JSON.', 'Retry with valid JSON.'),
        step: { name, label: 'Invalid arguments', ok: false },
      };
    }
    const parsed = parseAppCall(name, payload);
    if (!parsed.ok) {
      return {
        content: toolError('invalid_arguments', parsed.error, 'Check the app tool schema and retry.'),
        step: { name, label: 'Invalid arguments', ok: false },
      };
    }
    if (mode === 'plan' && isMutatingAppTool(name)) {
      return {
        content: toolError(
          'blocked',
          `PLAN mode: "${name}" changes app state, so it was not run.`,
          'Switch this agent to BUILD or AUTO mode to start/stop apps.',
        ),
        step: { name, label: 'Blocked in PLAN mode', ok: false },
      };
    }
    if (!terminal) {
      if (terminalNotSetup) return terminalMissing(name);
      return {
        content: toolError(
          'failed',
          'ENGINE_MISSING: SMAR Linux Engine is not connected.',
          'Tell the user plainly that the engine is not connected.',
        ),
        step: { name, label: 'Engine missing', ok: false },
      };
    }
    const call = parsed.value;
    try {
      switch (call.tool) {
        case 'app_start':
        case 'app_restart': {
          const fn = call.tool === 'app_start' ? terminal.startApp : terminal.restartApp;
          if (!fn) throw new Error('App supervisor is not supported by this engine client.');
          const res = await fn.call(terminal, call.args);
          return {
            content: `${call.tool === 'app_start' ? 'Started' : 'Restarted'} "${res.name}" (${res.appId}) — status: ${res.status}, url: ${res.url ?? 'none'}, port: ${res.port ?? 'none'}.${res.logs ? `\nLogs:\n${res.logs}` : ''}`,
            step: { name, label: `${res.name} :${res.port ?? '?'}`, ok: true },
          };
        }
        case 'app_stop': {
          if (!terminal.stopApp) throw new Error('App supervisor is not supported by this engine client.');
          const res = await terminal.stopApp(call.args);
          return {
            content: `Stopped "${res.name}" (${res.appId}). Status: ${res.status}.`,
            step: { name, label: `Stopped ${res.appId}`, ok: true },
          };
        }
        case 'app_status': {
          if (!terminal.appStatus) throw new Error('App supervisor is not supported by this engine client.');
          const res = await terminal.appStatus(call.args);
          return {
            content: `App "${res.name}" (${res.appId}): ${res.status}${res.url ? `, url ${res.url}` : ''}${res.error ? `, error: ${res.error}` : ''}.`,
            step: { name, label: `${res.appId}: ${res.status}`, ok: true },
          };
        }
        case 'app_logs': {
          if (!terminal.appLogs) throw new Error('App supervisor is not supported by this engine client.');
          const res = await terminal.appLogs(call.args);
          return {
            content: `[${res.appId} (${res.status}) logs]\n${res.text || '(no logs yet)'}`,
            step: { name, label: `Logs ${res.appId}`, ok: true },
          };
        }
        case 'app_list': {
          if (!terminal.listApps) throw new Error('App supervisor is not supported by this engine client.');
          const res = await terminal.listApps();
          if (!res.apps.length) {
            return { content: 'No managed apps found in /home/smar/apps/.', step: { name, label: '0 apps', ok: true } };
          }
          const lines = res.apps.map(
            (a) => `${a.appId} ("${a.name}") — ${a.status}${a.url ? ` · ${a.url}` : ''}${a.description ? ` · ${a.description}` : ''}`,
          );
          return { content: lines.join('\n'), step: { name, label: `${res.apps.length} apps`, ok: true } };
        }
        case 'present_app': {
          const status = terminal.appStatus ? await terminal.appStatus({ appId: call.args.appId }).catch(() => undefined) : undefined;
          const appName = call.args.name || status?.name || call.args.appId;
          const description = call.args.description || status?.description;
          params.onPresentApp?.({
            appId: call.args.appId,
            name: appName,
            ...(description ? { description } : {}),
            ...(status?.url ? { url: status.url } : {}),
            ...(status?.port !== undefined ? { port: status.port } : {}),
            status: status?.status ?? 'stopped',
            agentId: agent.id,
            ...(call.args.autoOpen ? { autoOpen: true } : {}),
          });
          return {
            content: `Presented App Card for "${appName}" (${call.args.appId})${status?.url ? ` at ${status.url}` : ''}. The user can tap "Open in Browser" anytime.`,
            step: { name, label: `Presented ${appName}`, ok: true },
          };
        }
      }
    } catch (error) {
      return {
        content: toolError(
          'failed',
          `${name} failed: ${(error as Error)?.message ?? 'unknown error'}.`,
          'Inspect the error/startup logs, fix the issue in Linux, and retry.',
        ),
        step: { name, label: `${name} failed`, ok: false },
      };
    }
  };

  // Browser automation state for this runner: the latest page generation and
  // the elements of its last observation, so a click/type can be checked
  // against what the model actually saw.
  let pageGeneration = -1;
  let cachedInputs = new Map<string, RawSnapshotElement>();
  let cachedPressables = new Map<string, RawSnapshotElement>();
  const confirmedOrigins = new Set<string>();

  const rememberObservation = (observation: RawSnapshot | undefined): string => {
    if (!observation) return '';
    if (typeof observation.generation === 'number') pageGeneration = observation.generation;
    cachedInputs = new Map();
    cachedPressables = new Map();
    for (const input of observation.inputs ?? []) {
      if (input.ref && refGeneration(input.ref) === pageGeneration) cachedInputs.set(input.ref, input);
    }
    for (const item of [...(observation.buttons ?? []), ...(observation.links ?? [])]) {
      if (item.ref && refGeneration(item.ref) === pageGeneration) cachedPressables.set(item.ref, item);
    }
    return compileSnapshot(observation).text;
  };

  const refProblem = (ref: string): string | null => {
    const generation = refGeneration(ref);
    if (generation === null) return 'The ref is malformed; take a new snapshot.';
    if (pageGeneration < 0) return 'No page snapshot yet; take a snapshot before acting.';
    if (generation !== pageGeneration) return 'That ref is from an older page; take a new snapshot.';
    return null;
  };

  const takeover = (name: string, detail: string): ToolRunResult => ({
    content: `Needs the user: ${detail}\nThe agent did not perform this action. Ask the user to take over in the Browser screen.`,
    step: { name, label: 'User must take over', ok: false },
  });

  const renderBrowser = (name: string, result: BrowserActionResult): ToolRunResult => {
    const snapshot = rememberObservation(result.observation);
    const head = [result.note, result.url ? `URL: ${result.url}` : ''].filter(Boolean).join(' · ') || 'Done.';
    return {
      content: `${head}${snapshot ? `\n\n${snapshot}` : ''}`,
      step: { name, label: result.note ?? 'Browser action', ok: true },
    };
  };

  /**
   * One browser tool call: validate, enforce navigation/ref/sensitive policy,
   * then delegate. Observations are compiled and bounded before the model sees
   * them, and every ref is checked against the latest page generation.
   */
  const runBrowser = async (name: BrowserToolName, raw: string): Promise<ToolRunResult> => {
    let payload: unknown = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      return {
        content: toolError('invalid_arguments', 'The arguments were not valid JSON.', 'Retry with valid JSON matching the schema.'),
        step: { name, label: 'Invalid arguments', ok: false },
      };
    }
    const parsed = parseBrowserCall(name, payload);
    if (!parsed.ok) {
      return {
        content: toolError('invalid_arguments', parsed.error, 'Retry with arguments matching the tool schema.'),
        step: { name, label: 'Invalid arguments', ok: false },
      };
    }
    const call = parsed.value;
    if (!browser) {
      return {
        content: toolError('failed', 'The in-app browser is not connected.', 'Tell the user to open the Browser screen; nothing was done.'),
        step: { name, label: 'Browser missing', ok: false },
      };
    }

    try {
      switch (call.tool) {
        case 'browser_open': {
          let decision = checkNavigation(call.args.url, { confirmedOrigins });
          if (!decision.allow && decision.reason === 'private-network' && decision.origin && confirmPrivateOrigin) {
            if (await confirmPrivateOrigin(decision.origin)) {
              confirmedOrigins.add(decision.origin);
              decision = checkNavigation(call.args.url, { confirmedOrigins });
            }
          }
          if (!decision.allow) {
            return {
              content: `Browser navigation blocked (${decision.reason})${decision.origin ? `: ${decision.origin}` : ''}.${
                decision.reason === 'private-network'
                  ? ' The user must confirm this origin in the Browser screen (or approve the card).'
                  : ''
              }`,
              step: { name, label: 'Navigation blocked', ok: false },
            };
          }
          return renderBrowser(name, await browser.open(decision.url));
        }
        case 'browser_snapshot':
          return renderBrowser(name, await browser.snapshot());
        case 'browser_click': {
          const problem = refProblem(call.args.ref);
          if (problem) return { content: problem, step: { name, label: 'Stale ref', ok: false } };
          const item = cachedPressables.get(call.args.ref);
          if (!item) {
            return {
              content: 'That element is not in the latest snapshot; take a snapshot first.',
              step: { name, label: 'Unknown ref', ok: false },
            };
          }
          const guard = guardAction({ buttonText: item.text ?? item.label });
          if (!guard.ok) {
            browserStore.takeOver(true);
            return takeover(name, guard.detail);
          }
          return renderBrowser(name, await browser.click(call.args.ref));
        }
        case 'browser_type': {
          const problem = refProblem(call.args.ref);
          if (problem) return { content: problem, step: { name, label: 'Stale ref', ok: false } };
          const field = cachedInputs.get(call.args.ref);
          if (!field) {
            return {
              content: 'That field is not in the latest snapshot; take a snapshot first.',
              step: { name, label: 'Unknown ref', ok: false },
            };
          }
          const guard = guardAction({
            fields: [
              {
                type: field.type,
                autocomplete: field.autocomplete,
                name: field.name,
                placeholder: field.placeholder,
                label: field.label,
              },
            ],
          });
          if (!guard.ok) {
            browserStore.takeOver(true);
            return takeover(name, guard.detail);
          }
          return renderBrowser(name, await browser.type(call.args.ref, call.args.text, call.args.submit));
        }
        case 'browser_press':
          return renderBrowser(name, await browser.press(call.args.key));
        case 'browser_scroll':
          return renderBrowser(name, await browser.scroll(call.args.dx, call.args.dy));
        case 'browser_wait':
          return renderBrowser(name, await browser.wait(call.args.ms));
        case 'browser_screenshot': {
          const shot = await browser.screenshot();
          return {
            content: shot.note ?? 'Screenshot captured and attached.',
            step: { name, label: 'Screenshot', ok: true },
            ...(shot.image ? { images: [shot.image] } : {}),
          };
        }
        case 'browser_upload':
          return {
            content: 'File uploads are started from the Browser screen by you, not by the agent.',
            step: { name, label: 'Upload needs you', ok: false },
          };
        case 'browser_back':
          return renderBrowser(name, await browser.back());
        case 'browser_close':
          await browser.close();
          pageGeneration = -1;
          cachedInputs.clear();
          cachedPressables.clear();
          return { content: 'Browser closed.', step: { name, label: 'Browser closed', ok: true } };
      }
      return {
        content: toolError('failed', 'Unknown browser tool.', 'Use a browser tool from the schema.'),
        step: { name, label: 'Unknown tool', ok: false },
      };
    } catch (error) {
      return {
        content: toolError(
          'failed',
          `${name} failed: ${(error as Error)?.message ?? 'unknown error'}.`,
          'Do not claim it worked; report the error to the user.',
        ),
        step: { name, label: 'Browser error', ok: false },
      };
    }
  };

  const runInner = async (call: ToolCall): Promise<ToolRunResult> => {
    let args: any = {};
    try {
      args = call.arguments ? JSON.parse(call.arguments) : {};
    } catch {
      return {
        content: toolError(
          'invalid_arguments',
          'The arguments were not valid JSON.',
          'Retry the call with valid JSON that matches the tool schema (check quotes and commas).',
        ),
        step: { name: call.name, label: 'Invalid arguments', ok: false },
      };
    }

    if (mode === 'plan') {
      const parsed = call.name.startsWith('mcp__') ? parseMcpToolName(call.name) : null;
      const cfg = parsed ? mcpServers.find((item) => item.id === parsed.serverId) : undefined;
      const cached = parsed && cfg ? findCachedTool(cfg, parsed.tool) : undefined;
      const mutates = MUTATING_TOOLS.has(call.name) || (parsed !== null && cached?.readOnlyHint !== true);
      if (mutates) {
        return {
          content: toolError(
            'blocked',
            `PLAN mode: "${call.name}" changes something, so it was not run.`,
            'Inspect with read-only tools; switch this agent to BUILD or AUTO mode to act.',
          ),
          step: { name: call.name, label: 'Blocked in PLAN mode', ok: false },
        };
      }
    }

    // Stop loops: an identical call in the same turn returns the previous result
    // instead of running again and burning another full model round.
    const callKey = `${call.name}:${call.arguments ?? ''}`;
    const prior = seenCalls.get(callKey) ?? 0;
    if (prior >= 1 && !['test_mcp_server'].includes(call.name)) {
      return {
        content: `You already called ${call.name} with these exact arguments in this turn. Do not repeat it. Use the result you already have and continue or answer.`,
        step: { name: call.name, label: 'Repeated call skipped', ok: false },
      };
    }
    seenCalls.set(callKey, prior + 1);

    try {
      if ((TERMINAL_TOOL_NAMES as readonly string[]).includes(call.name)) {
        // Enforce at execution time too: definitions/prompt may be stale in an
        // in-flight turn after the user turns the computer off or edits access.
        if (state.settings.terminalEnabled === false) {
          return {
            content: toolError(
              'blocked',
              'The on-device computer is turned off, so no shell command was run.',
              'Tell the user plainly; they can turn "On-device computer" on in Settings > Advanced if they want shell access.',
            ),
            step: { name: call.name, label: 'Computer off', ok: false },
          };
        }
        if (agent.terminalAccess !== true) {
          return {
            content: toolError(
              'blocked',
              'This helper does not have shell access, so no shell command was run.',
              'Tell the user plainly; they can allow shell access for this helper in its plan settings.',
            ),
            step: { name: call.name, label: 'No shell access', ok: false },
          };
        }
        return await runTerminal(call.name as TerminalToolName, call.arguments ?? '');
      }
      if ((APP_TOOL_NAMES as readonly string[]).includes(call.name)) {
        if (state.settings.terminalEnabled === false) {
          return {
            content: toolError(
              'blocked',
              'The on-device computer is turned off, so no app action was run.',
              'Tell the user plainly; they can turn "On-device computer" on in Settings > Advanced if they want shell access.',
            ),
            step: { name: call.name, label: 'Computer off', ok: false },
          };
        }
        if (agent.terminalAccess !== true) {
          return {
            content: toolError(
              'blocked',
              'This helper does not have shell access, so it cannot manage local apps.',
              'Tell the user plainly; they can allow shell access for this helper in its plan settings.',
            ),
            step: { name: call.name, label: 'No shell access', ok: false },
          };
        }
        return await runAppTool(call.name as AppToolName, call.arguments ?? '');
      }
      if ((BROWSER_TOOL_NAMES as readonly string[]).includes(call.name)) {
        if (
          state.settings.terminalEnabled === false ||
          state.settings.terminalBrowserAutomation === false
        ) {
          return {
            content: toolError(
              'blocked',
              'Browser automation is turned off, so the browser action was not run.',
              'Tell the user plainly; they can enable the on-device computer and browser automation in Settings > Advanced.',
            ),
            step: { name: call.name, label: 'Browser off', ok: false },
          };
        }
        return await runBrowser(call.name as BrowserToolName, call.arguments ?? '');
      }
      if (call.name === 'update_plan' && runControl) {
        const res = runControl.onUpdatePlan(args ?? {});
        if (!res.ok) {
          return {
            content: toolError('invalid_arguments', res.error ?? res.message, 'Pass a non-empty items array with id, title, and status.'),
            step: { name: call.name, label: 'Plan update failed', ok: false },
          };
        }
        return {
          content: res.message,
          step: { name: call.name, label: res.message, ok: true },
        };
      }
      if (call.name === 'complete_task' && runControl) {
        const res = runControl.onCompleteTask(args ?? {});
        if (!res.ok) {
          return {
            content: toolError('blocked', res.error ?? res.message, 'Finish or update remaining plan items first.'),
            step: { name: call.name, label: 'Task incomplete', ok: false },
          };
        }
        return {
          content: res.message,
          step: {
            name: call.name,
            label: res.blocked ? 'Paused on blocker' : 'Task completed',
            ok: true,
          },
        };
      }
      if (call.name === 'list_workspace') {
        if (agent.memoryMode === 'off') {
          return {
            content: toolError(
              'blocked',
              'Workspace access is disabled for this agent.',
              'Tell the user plainly; they can switch this agent to workspace memory in Settings if they want it to read or write files.',
            ),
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
        } else {
          files = files.filter((file) => !isTempWorkspaceFile(file));
        }
        const label = wantedFolder ? `${wantedFolder}/` : 'workspace';
        const content = files.length
          ? files
              .map((file) => {
                const body = file.binary
                  ? file.textOnDisk
                    ? `${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB text on disk (${file.mime ?? 'text'})`
                    : `${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB ${file.mime ?? 'file'}`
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
            content: toolError(
              'blocked',
              'Workspace access is disabled for this agent.',
              'Tell the user plainly; they can switch this agent to workspace memory in Settings if they want it to read or write files.',
            ),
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
            content: toolError(
              'not_found',
              `No readable file named "${name}".`,
              'Call list_workspace to see what exists, then retry with an exact path.',
            ),
            step: { name: call.name, label: `Missing ${name}`, ok: false },
          };
        }
        if (file.binary && !file.textOnDisk) {
          return {
            content: `${filePath(file)} is a ${file.mime ?? 'binary file'} (${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB). Its bytes cannot be read as text; it is previewed in the chat.`,
            step: { name: call.name, label: `Read ${filePath(file)}`, ok: true },
          };
        }
        const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
        const requestedLimit = Math.floor(Number(args.limit) || 0);
        const limit = Math.max(1, Math.min(requestedLimit > 0 ? requestedLimit : MAX_TOOL_CHARS, MAX_READ_CHARS));
        if (file.binary && file.textOnDisk) {
          // Text on disk is paged through a file handle: bounded memory, UTF-8
          // boundaries respected, and byte offsets reported back to the model.
          if (!file.uri) {
            return {
              content: toolError(
                'not_found',
                `${filePath(file)} has no text bytes on this device (it was restored from a backup without its file).`,
                'Ask the user to re-send or re-import the file.',
              ),
              step: { name: call.name, label: `Missing bytes ${filePath(file)}`, ok: false },
            };
          }
          let handle: ReturnType<File['open']> | undefined;
          try {
            const saved = new File(file.uri);
            if (!saved.exists) throw new Error('the stored file is gone');
            handle = saved.open(FileMode.ReadOnly);
            const source = {
              size: handle.size ?? file.size ?? 0,
              read: async (at: number, length: number) => {
                handle!.offset = at;
                return handle!.readBytes(length);
              },
            };
            const window = await readTextWindow(source, offset, limit);
            const footer =
              window.next === null
                ? ''
                : `\n[showing bytes ${window.from}-${window.to} of ${window.size}; pass offset=${window.next} to continue]`;
            return {
              content: `[${filePath(file)} bytes ${window.from}-${window.to} of ${window.size}]\n${window.text || '(no complete text in this window)'}${footer}`,
              step: { name: call.name, label: `Read ${filePath(file)} ${window.from}-${window.to}`, ok: true },
            };
          } catch (error) {
            return {
              content: toolError(
                'failed',
                `Could not read ${filePath(file)}: ${(error as Error)?.message ?? 'unknown error'}.`,
                'Report the failure to the user; do not guess the contents.',
              ),
              step: { name: call.name, label: `Read failed ${filePath(file)}`, ok: false },
            };
          } finally {
            handle?.close();
          }
        }
        const body = [
          ...file.rows.map(([key, value]) => `${key}: ${value}`),
          file.notes ? `Notes: ${file.notes}` : '',
        ]
          .filter(Boolean)
          .join('\n') || 'The file is empty.';
        if (offset === 0 && body.length <= limit) {
          return {
            content: body,
            step: { name: call.name, label: `Read ${filePath(file)}`, ok: true },
          };
        }
        const end = Math.min(body.length, offset + limit);
        const page = body.slice(offset, end);
        const footer =
          end < body.length ? `\n[showing chars ${offset}-${end} of ${body.length}; pass offset=${end} to continue]` : '';
        return {
          content: `[${filePath(file)} chars ${offset}-${end} of ${body.length}]\n${page}${footer}`,
          step: { name: call.name, label: `Read ${filePath(file)} ${offset}-${end}`, ok: true },
        };
      }

      if (call.name === 'write_workspace_file') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content: toolError(
              'blocked',
              'Workspace writes are disabled.',
              'Tell the user you could not save and ask them to enable "Agents can write" in Settings.',
            ),
            step: { name: call.name, label: 'Write blocked', ok: false },
          };
        }
        const rawName = normalizePath(String(args.name ?? 'notes.md')) || 'notes.md';
        const scoped = scopedWritePath(agent.id, rawName);
        if (!scoped) {
          return {
            content: toolError(
              'blocked',
              `"${rawName}" is outside your folder (${agentFolder(agent)}/).`,
              'Write inside your own folder, or ask Senku (the general agent) to write there.',
            ),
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
        const notesText = typeof args.notes === 'string' ? args.notes.slice(0, 4000) : '';
        if (!rows.length && !notesText.trim()) {
          return {
            content: 'No rows or notes were supplied, so nothing needed to be written. Continue with your reply without retrying this call.',
            step: { name: call.name, label: 'No changes to save', ok: true },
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
            step: { name: call.name, label: `Asked to save ${resolvedName}`, ok: true, pending: true },
          };
        }

        const existed = Boolean(fileAtPath(state, resolvedName));
        recordMemory(state, agent, {
          fileName: resolvedName,
          rows,
          notes: args.notes ? String(args.notes).slice(0, 240) : undefined,
        });
        return {
          content: `Saved ${rows.length} row${rows.length === 1 ? '' : 's'} to ${resolvedName}.\n${readBack(state, resolvedName)}`,
          step: { name: call.name, label: `${existed ? 'Updated' : 'Created'} ${resolvedName}`, ok: true },
        };
      }

      if (call.name === 'search_workspace') {
        if (agent.memoryMode === 'off') {
          return {
            content: toolError(
              'blocked',
              'Workspace access is disabled for this agent.',
              'Tell the user plainly; they can switch this agent to workspace memory in Settings if they want it to read or write files.',
            ),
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
        let diskBudget = SEARCH_DISK_BUDGET;
        for (const file of readableFiles(state, agent.id)) {
          if (wantedFolder && pathTopFolder(filePath(file)).toLowerCase() !== wantedFolder) continue;
          if (file.binary && !file.textOnDisk) continue;
          let lines: string[];
          if (file.binary) {
            // Text on disk: search a bounded prefix through a file handle. The
            // whole file is never loaded, and the budget is shared by all files.
            if (!file.uri || diskBudget <= 0) continue;
            const wantedBytes = Math.min(SEARCH_DISK_BYTES, diskBudget);
            let handle: ReturnType<File['open']> | undefined;
            try {
              const saved = new File(file.uri);
              if (!saved.exists) continue;
              handle = saved.open(FileMode.ReadOnly);
              const source = {
                size: handle.size ?? file.size ?? 0,
                read: async (at: number, length: number) => {
                  handle!.offset = at;
                  return handle!.readBytes(length);
                },
              };
              const window = await readTextWindow(source, 0, wantedBytes);
              diskBudget -= wantedBytes;
              lines = window.text.split('\n');
              if (window.next !== null) lines.push(`[search stopped at byte ${window.to} of ${window.size}]`);
            } catch {
              continue;
            } finally {
              handle?.close();
            }
          } else {
            lines = [
              ...file.rows.map(([k, v]) => `${k}: ${v}`),
              ...(file.notes ? [`Notes: ${file.notes}`] : []),
            ];
          }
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
              toolError(
                'blocked',
                'Workspace writes are disabled.',
                'Tell the user you could not copy and ask them to enable "Agents can write" in Settings.',
              ),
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
          content: `Copied ${filePath(source)} to ${target}.\n${readBack(state, target)}`,
          step: { name: call.name, label: `Copied to ${target}`, ok: true },
        };
      }

      if (call.name === 'move_workspace_file') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content:
              toolError(
                'blocked',
                'Workspace writes are disabled.',
                'Tell the user you could not move it and ask them to enable "Agents can write" in Settings.',
              ),
            step: { name: call.name, label: 'Move blocked', ok: false },
          };
        }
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
          content: `Moved ${before} to ${target}.\n${readBack(state, target)}`,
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
            content: toolError(
              'blocked',
              'Workspace writes (including deletes) are disabled.',
              'Tell the user you could not delete it and ask them to enable "Agents can write" in Settings.',
            ),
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
          content: `Deleted ${filePath(target)}.\n${readBack(state, filePath(target))}`,
          step: { name: call.name, label: `Deleted ${target.name}`, ok: true },
        };
      }

      if (call.name === 'delete_workspace_folder') {
        const rawFolder = normalizePath(String(args.folder ?? '')).replace(/\/+$/, '');
        if (!rawFolder) {
          return {
            content: toolError('invalid_arguments', 'Specify a non-empty folder path to delete.', 'Pass a folder name like "old-notes" or "general/scratch".'),
            step: { name: call.name, label: 'Missing folder', ok: false },
          };
        }
        const folderLower = rawFolder.toLowerCase();
        const ownFolder = agentFolder(agent).toLowerCase();
        if (
          agent.id !== GENERAL_AGENT_ID &&
          !folderLower.startsWith(`${ownFolder}/`)
        ) {
          return {
            content: toolError(
              'blocked',
              `Refused: "${rawFolder}" is outside your folder (${ownFolder}/). Only Senku can delete top-level or other folders.`,
              'Target a subfolder inside your own folder, or ask Senku.',
            ),
            step: { name: call.name, label: 'Folder delete blocked', ok: false },
          };
        }
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content: toolError('blocked', 'Workspace writes (including folder deletes) are disabled.', 'Enable "Agents can write" in Settings to allow workspace changes.'),
            step: { name: call.name, label: 'Folder delete blocked', ok: false },
          };
        }
        if (deleteMode !== 'immediate') {
          return {
            content: toolError(
              'blocked',
              'Deleting an entire folder requires autonomous delete permission (Senku or autoApprove). Delete individual files instead.',
              'Use delete_workspace_file per file, or ask Senku to grant autoApprove.',
            ),
            step: { name: call.name, label: 'Folder delete needs autoApprove', ok: false },
          };
        }
        const removed = deleteWorkspaceFolder(state, rawFolder);
        if (!removed.length) {
          return {
            content: `No files found under "${rawFolder}/".`,
            step: { name: call.name, label: `Empty ${rawFolder}/`, ok: false },
          };
        }
        for (const item of removed) {
          if (item.binary && item.uri) {
            try {
              const saved = new File(item.uri);
              if (saved.exists) saved.delete();
            } catch {
              // Ignore missing/locked local byte cleanup.
            }
          }
        }
        pushAudit(state, agent, 'agent-delete', `Deleted folder ${rawFolder}/ (${removed.length} file(s))`);
        return {
          content: `Deleted folder ${rawFolder}/ (${removed.length} file${removed.length === 1 ? '' : 's'} removed).`,
          step: { name: call.name, label: `Deleted ${rawFolder}/`, ok: true },
        };
      }

      if (call.name === 'view_workspace_image') {
        if (agent.memoryMode === 'off') {
          return {
            content: toolError(
              'blocked',
              'Workspace access is disabled for this agent.',
              'Tell the user plainly; they can switch this agent to workspace memory in Settings if they want it to read or write files.',
            ),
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
            content: toolError(
              'blocked',
              'Workspace writes are disabled.',
              'Tell the user you could not log that and ask them to enable "Agents can write" in Settings.',
            ),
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
        const line = `${localDateISO()}: ${entry}`;
        if (confirmWrites) {
          suggestSave({ fileName: resolvedName, rows: [['Log entry', line]], appendToNotes: line });
          return {
            content: `A save card for ${resolvedName} was shown for approval. Do not claim the entry is logged yet.`,
            step: { name: call.name, label: `Asked to log to ${resolvedName}`, ok: true, pending: true },
          };
        }
        // Append-only: extend notes with the dated line; never overwrite rows/notes.
        const file = ensureFile(state, resolvedName, agent);
        file.notes = file.notes?.trim() ? `${file.notes.trim()}\n${line}` : line;
        file.updatedAt = Date.now();
        return {
          content: `Appended to ${resolvedName}: ${line}\n${readBack(state, resolvedName)}`,
          step: { name: call.name, label: `Logged to ${resolvedName}`, ok: true },
        };
      }

      if (call.name === 'update_self') {
        if (agent.id === GENERAL_AGENT_ID) {
          return {
            content:
              'Refused: Senku (the base helper) has a fixed persona and cannot change itself with update_self. Politely decline the persona change and offer to save the request as a memory preference instead. Do not write a self-change log entry.',
            step: { name: call.name, label: 'Senku persona is fixed', ok: false },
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
        const avatarRes = parseAvatarSvgArg(args.avatarSvg, true);
        if (!avatarRes.ok) {
          return {
            content: JSON.stringify({ ok: false, error: avatarRes.error }),
            step: { name: call.name, label: 'Invalid avatarSvg', ok: false },
          };
        }
        const avatarPatch = avatarRes.value;
        if (!role && !tone && avatarPatch === undefined) {
          return {
            content: 'No role, tone, or avatarSvg change was supplied, so nothing changed. Do not retry this call; reply to the user.',
            step: { name: call.name, label: 'Nothing to change', ok: false },
          };
        }
        const reason = typeof args.reason === 'string' ? args.reason.trim().replace(/\s+/g, ' ').slice(0, 240) : '';
        const changes: string[] = [];
        if (tone) changes.push(`tone: ${tone}`);
        if (role) changes.push(`role: ${role}`);
        if (avatarPatch !== undefined) {
          changes.push(avatarPatch === '' ? 'avatar: reset to default' : 'avatar: updated custom SVG');
        }
        // Self-changes always require explicit user approval via a save card,
        // even in auto mode or when per-save confirmation is off.
        const logLine = `${localDateISO()}: self-change — ${changes.join('; ')}${reason ? `. Reason: ${reason}` : ''}`;
        suggestSave({
          fileName: `${agentFolder(agent)}/learning-log.md`,
          rows: changes.map((c) => ['Self-change', c] as [string, string]),
          appendToNotes: logLine,
          agentPatch: {
            agentId: agent.id,
            tone: tone || undefined,
            role: role || undefined,
            ...(avatarPatch !== undefined ? { avatarSvg: avatarPatch } : {}),
          },
        });
        return {
          content: `A save card proposing this change to yourself (${changes.join('; ')}) was shown to the user for approval. Nothing has changed and no learning-log entry was written yet — wait for approval.`,
          step: { name: call.name, label: 'Asked to refine self', ok: true, pending: true },
        };
      }

      if (call.name === 'download_file') {
        if (!allowWrites || agent.memoryMode === 'off') {
          return {
            content:
              toolError(
                'blocked',
                'Workspace writes are disabled.',
                'Tell the user you could not save the download and ask them to enable "Agents can write" in Settings.',
              ),
            step: { name: call.name, label: 'Download blocked', ok: false },
          };
        }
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
        // Never silently overwrite an existing entry (a download onto notes.md
        // would wipe its rows): refuse and let the model pick a new path.
        if (existing) {
          return {
            content: toolError(
              'invalid_arguments',
              `${saved.path} already exists, so the download would overwrite it.`,
              'Retry with a different path (for example a new file name).',
            ),
            step: { name: call.name, label: 'Path already exists', ok: false },
          };
        }
        const entry: WorkspaceFile = {
          id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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
        state.files.push(entry);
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
          return `${item.id} — ${item.name}; role: ${item.role}; tone: ${item.tone ?? 'none'}; memory: ${item.memoryMode}; mode: ${item.mode ?? 'build'}; autoApprove: ${Boolean(item.autoApprove)}; canManageAgents: ${Boolean(item.canManageAgents)}; terminalAccess: ${Boolean(item.terminalAccess)}; model: ${item.model || 'default'}; ${readsInfo}; files: ${files || 'none'}`;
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
        const avatarRes = parseAvatarSvgArg(args.avatarSvg, true);
        if (!avatarRes.ok) {
          return {
            content: JSON.stringify({ ok: false, error: avatarRes.error }),
            step: { name: call.name, label: 'Invalid avatarSvg', ok: false },
          };
        }
        const changes: string[] = [];
        let pendingRename: string | undefined;
        let pendingTone: string | undefined;
        let pendingRole: string | undefined;
        if (typeof args.name === 'string' && args.name.trim()) {
          const previousName = target.name;
          const nextName = args.name.trim().slice(0, 40);
          if (nextName !== previousName) {
            if (deleteMode !== 'immediate') {
              pendingRename = nextName;
              changes.push(`name: ${previousName} -> ${nextName}`);
            } else {
              target.name = nextName;
              changes.push(`name: ${previousName} -> ${nextName}`);
            }
          }
        }
        if (typeof args.role === 'string' && args.role.trim()) {
          const nextRole = args.role.trim().slice(0, 120);
          if (pendingRename) pendingRole = nextRole;
          else target.role = nextRole;
          changes.push(`role: ${nextRole}`);
        }
        if (typeof args.tone === 'string' && args.tone.trim()) {
          const nextTone = args.tone.trim().slice(0, 60);
          if (pendingRename) pendingTone = nextTone;
          else target.tone = nextTone;
          changes.push(`tone: ${nextTone}`);
        }
        if (pendingRename) {
          suggestSave({
            fileName: `${agentFolder(target)}/context.md`,
            rows: [
              ['Rename helper', `${target.name} -> ${pendingRename}`],
              ...(pendingTone ? [['Tone', pendingTone] as [string, string]] : []),
              ...(pendingRole ? [['Role', pendingRole] as [string, string]] : []),
            ],
            agentPatch: {
              agentId: target.id,
              name: pendingRename,
              ...(pendingTone ? { tone: pendingTone } : {}),
              ...(pendingRole ? { role: pendingRole } : {}),
            },
          });
          return {
            content: `A confirmation card to rename ${target.name} to ${pendingRename}${pendingTone ? ` (tone: ${pendingTone})` : ''} was shown to the user. Nothing has changed yet — wait for the user to approve the card.`,
            step: { name: call.name, label: `Asked to rename ${target.name}`, ok: true, pending: true },
          };
        }
        if (avatarRes.value !== undefined) {
          if (avatarRes.value === '') {
            delete target.avatarSvg;
            changes.push('avatar: reset to default');
          } else {
            target.avatarSvg = avatarRes.value;
            changes.push('avatar: updated custom SVG');
          }
        }
        if (['workspace', 'ask', 'off'].includes(String(args.memoryMode))) {
          target.memoryMode = args.memoryMode as MemoryMode;
          changes.push(`memory: ${target.memoryMode}`);
        }
        if (['plan', 'build', 'auto'].includes(String(args.mode))) {
          target.mode = args.mode as Agent['mode'];
          changes.push(`mode: ${target.mode}`);
        }
        if (typeof args.autoApprove === 'boolean') {
          target.autoApprove = args.autoApprove;
          changes.push(`autoApprove: ${target.autoApprove}`);
        }
        if (typeof args.canManageAgents === 'boolean') {
          target.canManageAgents = args.canManageAgents;
          changes.push(`canManageAgents: ${target.canManageAgents}`);
        }
        if (typeof args.terminalAccess === 'boolean') {
          target.terminalAccess = args.terminalAccess;
          changes.push(`terminalAccess: ${target.terminalAccess}`);
        }
        if (typeof args.knowledge === 'string' && args.knowledge.trim()) {
          const expertise = ensureFile(state, 'expertise.md', target);
          expertise.notes = args.knowledge.trim().slice(0, 4000);
          expertise.updatedAt = Date.now();
          changes.push('updated expertise.md');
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
        // Every agent keeps a standing brief; touching one backfills it.
        ensureFile(state, 'context.md', target);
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
        pushAudit(state, agent, 'agent-update', `Updated ${target.name}: ${changes.join('; ')}`);
        return {
          content: `Updated ${target.name}: ${changes.join('; ')}.`,
          step: { name: call.name, label: `Updated ${target.name}`, ok: true },
        };
      }

      if (call.name === 'create_agent' && manageAgents) {
        const name = String(args.name ?? '').trim().slice(0, 40) || 'New helper';
        const role = String(args.role ?? 'Personal assistant').trim().slice(0, 120);
        const tone = String(args.tone ?? 'Direct and concrete').trim().slice(0, 60);
        const avatarRes = parseAvatarSvgArg(args.avatarSvg, false);
        if (!avatarRes.ok) {
          return {
            content: JSON.stringify({ ok: false, error: avatarRes.error }),
            step: { name: call.name, label: 'Invalid avatarSvg', ok: false },
          };
        }
        const memoryFiles = Array.isArray(args.memoryFiles)
          ? args.memoryFiles
              .map((file: unknown) => String(file).trim())
              .filter((file: string) => /^[\w ./-]+\.md$/i.test(file))
              .slice(0, 6)
          : [];
        const tools = Array.isArray(args.tools)
          ? args.tools
              .map((tool: unknown) => String(tool))
              .filter((tool: string) => ['Workspace memory', 'Photo input'].includes(tool))
          : ['Workspace memory'];
        const memoryMode = ['workspace', 'ask', 'off'].includes(String(args.memoryMode))
          ? (args.memoryMode as MemoryMode)
          : 'workspace';
        const access =
          memoryMode === 'off'
            ? 'No workspace access'
            : memoryMode === 'ask'
              ? 'Reads workspace · asks before saving'
              : 'Reads workspace · writes on request';
        const created = createAgentFromDraft(state, {
          id: uid('draft'),
          name,
          role,
          tone,
          access,
          tools,
          memoryFiles: memoryFiles.length ? memoryFiles : ['notes.md'],
          knowledge:
            typeof args.knowledge === 'string' && args.knowledge.trim()
              ? args.knowledge.trim().slice(0, 4000)
              : undefined,
          description: role,
          status: 'approved',
          createdAt: Date.now(),
          ...(avatarRes.value ? { avatarSvg: avatarRes.value } : {}),
        });
        created.memoryMode = memoryMode;
        if (['plan', 'build', 'auto'].includes(String(args.mode))) {
          created.mode = args.mode as Agent['mode'];
        }
        if (typeof args.autoApprove === 'boolean') created.autoApprove = args.autoApprove;
        if (typeof args.canManageAgents === 'boolean') created.canManageAgents = args.canManageAgents;
        if (typeof args.terminalAccess === 'boolean') created.terminalAccess = args.terminalAccess;
        if (Array.isArray(args.readFiles)) {
          const wanted = new Set(args.readFiles.map((n: unknown) => String(n).trim().toLowerCase()));
          created.reads = state.files
            .filter(
              (file) =>
                file.agent !== created.id &&
                (wanted.has(file.name.toLowerCase()) || wanted.has(filePath(file).toLowerCase())),
            )
            .map((file) => file.id);
        }
        if (Array.isArray(args.readFolders)) {
          created.readFolders = [
            ...new Set(
              (args.readFolders as unknown[])
                .map((n: unknown) => String(n).trim().toLowerCase().replace(/^\/+|\/+$/g, '').split('/')[0])
                .filter(Boolean),
            ),
          ].slice(0, 8);
        }
        pushAudit(state, agent, 'agent-create', `Created ${created.name} (${created.id})`);
        return {
          content: `Created ${created.name} (id: ${created.id}, folder: ${agentFolder(created)}/, memoryMode: ${created.memoryMode}, mode: ${created.mode ?? 'build'}, autoApprove: ${Boolean(created.autoApprove)}, canManageAgents: ${Boolean(created.canManageAgents)}, terminalAccess: ${Boolean(created.terminalAccess)}).`,
          step: { name: call.name, label: `Created ${created.name}`, ok: true },
        };
      }

      if (call.name === 'delete_agent' && manageAgents) {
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
        if (target.id === GENERAL_AGENT_ID) {
          return {
            content: 'Refused: Senku (builder) cannot be deleted.',
            step: { name: call.name, label: 'Cannot delete Senku', ok: false },
          };
        }
        const folder = agentFolder(target).toLowerCase();
        const matchingFiles = state.files.filter(
          (file) => file.agent === target.id || pathTopFolder(filePath(file)).toLowerCase() === folder,
        );
        if (deleteMode !== 'immediate') {
          if (!suggestDelete) {
            return {
              content: 'Delete confirmation is unavailable in this session, so nothing was deleted.',
              step: { name: call.name, label: 'Delete unavailable', ok: false },
            };
          }
          suggestDelete({
            fileId: '',
            path: `${target.name} (${matchingFiles.length} workspace file${matchingFiles.length === 1 ? '' : 's'})`,
            agentId: target.id,
            agentName: target.name,
            filesCount: matchingFiles.length,
          });
          return {
            content: `A delete-confirmation card for helper ${target.name} (${matchingFiles.length} workspace file${matchingFiles.length === 1 ? '' : 's'}) is on screen. Nothing has been deleted yet — wait for the user to tap Delete on the card.`,
            step: { name: call.name, label: `Asked to delete ${target.name}`, ok: true, pending: true },
          };
        }
        matchingFiles.forEach((file) => {
            if (file.binary && file.uri) {
              try {
                const saved = new File(file.uri);
                if (saved.exists) saved.delete();
              } catch {
                // Ignore missing/locked local byte cleanup in headless runs.
              }
            }
          });
        deleteAgent(state, target.id);
        pushAudit(state, agent, 'agent-delete', `Deleted ${target.name} (${target.id})`);
        return {
          content: `Deleted ${target.name} (${target.id}) and its workspace files.`,
          step: { name: call.name, label: `Deleted ${target.name}`, ok: true },
        };
      }

      if (call.name === 'delegate_task' && manageAgents) {
        const key = String(args.agent ?? '').trim().toLowerCase();
        const target = state.agents.find(
          (item) => item.id.toLowerCase() === key || item.name.toLowerCase() === key,
        );
        if (!target) {
          return {
            content: toolError(
              'not_found',
              `No agent matching "${args.agent}".`,
              'Call list_agents for ids, then retry.',
            ),
            step: { name: call.name, label: 'Agent not found', ok: false },
          };
        }
        if (target.id === agent.id) {
          return {
            content: toolError(
              'invalid_arguments',
              'You cannot delegate to yourself.',
              'Do the work yourself, or delegate to a different agent.',
            ),
            step: { name: call.name, label: 'Self-delegation refused', ok: false },
          };
        }
        const task = String(args.task ?? '').trim().slice(0, 2000);
        if (!task) {
          return {
            content: toolError(
              'invalid_arguments',
              'The task is empty.',
              'Send one self-contained instruction with what to do and what to return.',
            ),
            step: { name: call.name, label: 'Empty task', ok: false },
          };
        }
        if (!delegate) {
          return {
            content: toolError(
              'failed',
              'Delegation is not available in this session.',
              'Answer the user yourself; delegation needs the chat UI.',
            ),
            step: { name: call.name, label: 'Delegation unavailable', ok: false },
          };
        }
        return delegate({ agentId: target.id, task });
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
        const avatarRes = parseAvatarSvgArg(args.avatarSvg, false);
        if (!avatarRes.ok) {
          return {
            content: JSON.stringify({ ok: false, error: avatarRes.error }),
            step: { name: call.name, label: 'Invalid avatarSvg', ok: false },
          };
        }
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
          knowledge:
            typeof args.knowledge === 'string' && args.knowledge.trim()
              ? args.knowledge.trim().slice(0, 4000)
              : undefined,
          description: String(args.summary ?? name).slice(0, 240),
          ...(avatarRes.value ? { avatarSvg: avatarRes.value } : {}),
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
        // Validate BEFORE building/persisting the config: a URL carrying
        // user:token@ must never reach the snapshot or the chat.
        try {
          checkedMcpUrl(url, args.allowPrivate === true);
        } catch (error) {
          return {
            content: `Refused: ${(error as Error)?.message ?? 'invalid URL'}. Nothing was saved. Put tokens in Settings > Tool servers, never inside the URL.`,
            step: { name: call.name, label: 'Invalid server URL', ok: false },
          };
        }
        const auth: McpServerConfig['auth'] =
          args.auth === 'bearer' || args.auth === 'x-api-key' ? args.auth : preset?.auth ?? 'none';
        const id = preset
          ? `mcp-${preset.key}`
          : `mcp-${url
              .replace(/^https?:\/\//, '')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 48)}`;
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
          pushAudit(
            state,
            agent,
            'mcp-add',
            `Connected ${cfg.name}; granted: ${cfg.agentIds.join(', ') || 'Senku only'}`,
          );
          const toolLines = cfg.tools
            .map((t) => `${t.name}${t.readOnlyHint ? ' (read-only)' : ' (effectful)'}`)
            .join(', ');
          return {
            content: `Connected ${cfg.name} (${redactUrl(cfg.url)})${cfg.serverInfo ? ` — ${cfg.serverInfo}` : ''}. Tools: ${toolLines || 'none advertised'}. Granted agents: ${cfg.agentIds.join(', ') || 'Senku only (use set_mcp_access to grant others)'}. These tools are callable from your NEXT tool call in this same turn — do not re-add or re-list the server; just call one of them now (namespaced as shown in your tool list).${preset?.oauthOnly ? ' WARNING: this server needs interactive OAuth sign-in in an approved client; SMAR cannot complete that yet — tell the user plainly if tools fail auth.' : ''}${preset?.note ? ` Note: ${preset.note}` : ''}`,
            step: { name: call.name, label: `Connected ${cfg.name}`, ok: true },
          };
        } catch (error) {
          cfg.lastError = ((error as Error)?.message ?? 'connection failed').slice(0, 200);
          mcpServers.push(cfg);
          onMcpChanged?.();
          pushAudit(
            state,
            agent,
            'mcp-add',
            `Saved ${cfg.name} (unreachable); granted: ${cfg.agentIds.join(', ') || 'Senku only'}`,
          );
          return {
            content: `Saved ${cfg.name} (${redactUrl(cfg.url)}) but connecting failed: ${cfg.lastError}. It is kept so the user can add a token in Settings and retry with test_mcp_server. Do not claim its tools work.`,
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
        pushAudit(
          state,
          agent,
          'mcp-access',
          `${cfg.name} granted to: ${cfg.agentIds.join(', ') || 'no ordinary agents (Senku only)'}`,
        );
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
        pushAudit(state, agent, 'mcp-remove', `Removed ${cfg.name} (${cfg.id})`);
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
          if (!allowExternalWrites) {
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

      if (call.name === 'send_notification') {
        if (!allowExternalWrites) return blockedExternal(call.name, 'Notifications');
        const title = String(args.title ?? '').trim().slice(0, 80);
        const body = String(args.body ?? '').trim().slice(0, 240);
        if (!title) {
          return { content: 'A notification needs a title.', step: { name: call.name, label: 'Missing title', ok: false } };
        }
        try {
          await sendNotification(title, body, state.settings.muteAll ?? false, {
            kind: 'alert',
            agentId: agent.id,
          });
          return {
            content: `Notification shown: "${title}".`,
            step: { name: call.name, label: `Notified: ${title}`, ok: true },
          };
        } catch (error) {
          return {
            content: (error as Error)?.message ?? 'The notification could not be shown.',
            step: { name: call.name, label: 'Notification failed', ok: false },
          };
        }
      }

      if (call.name === 'schedule_reminder') {
        if (!allowExternalWrites) return blockedExternal(call.name, 'Reminders');
        const title = String(args.title ?? '').trim().slice(0, 80);
        const body = String(args.body ?? '').trim().slice(0, 240);
        const rawWhen = String(args.when ?? '').trim();
        if (!title) {
          return { content: 'A reminder needs a title.', step: { name: call.name, label: 'Missing title', ok: false } };
        }
        const repeat = args.repeat === 'daily' || args.repeat === 'weekly' ? args.repeat : 'once';
        const when = new Date(rawWhen);
        if (!rawWhen || Number.isNaN(when.getTime())) {
          return {
            content: `"${rawWhen}" is not a valid date. Use ISO 8601, e.g. 2026-12-15T08:00:00.`,
            step: { name: call.name, label: 'Invalid date', ok: false },
          };
        }
        try {
          const id = await scheduleReminder(title, body, when, repeat, state.settings.muteAll ?? false, {
            kind: 'reminder',
            agentId: agent.id,
          });
          (state.reminders ??= []).push({
            id,
            agentId: agent.id,
            title,
            body,
            when: rawWhen,
            repeat,
            createdAt: Date.now(),
          });
          const every = repeat === 'once' ? '' : repeat === 'daily' ? ' every day' : ' every week';
          return {
            content: `Reminder "${title}" scheduled${every} from ${when.toLocaleString()} (id ${id}).`,
            step: { name: call.name, label: `Reminder: ${title}${every}`, ok: true },
          };
        } catch (error) {
          return {
            content: (error as Error)?.message ?? 'The reminder could not be scheduled.',
            step: { name: call.name, label: 'Reminder failed', ok: false },
          };
        }
      }

      if (call.name === 'schedule_daily_job') {
        if (!allowExternalWrites) return blockedExternal(call.name, 'Daily jobs');
        const prompt = String(args.prompt ?? '').trim().slice(0, 500);
        const time = parseTimeOfDay(String(args.time ?? ''));
        if (!prompt) {
          return { content: 'A daily job needs a prompt.', step: { name: call.name, label: 'Missing prompt', ok: false } };
        }
        if (!time) {
          return { content: 'Time must be 24h "HH:MM", e.g. 09:00.', step: { name: call.name, label: 'Invalid time', ok: false } };
        }
        const job: ScheduledJob = {
          id: uid('job'),
          agentId: agent.id,
          prompt,
          hour: time.hour,
          minute: time.minute,
          enabled: true,
          createdAt: Date.now(),
        };
        (state.scheduledJobs ??= []).push(job);
        return {
          content: `Daily job ${job.id} at ${formatJobTime(job)} scheduled. It runs once a day when the phone allows it (never before the time), is retried until it succeeds, and the result lands in this chat.`,
          step: { name: call.name, label: `Daily job at ${formatJobTime(job)}`, ok: true },
        };
      }

      if (call.name === 'list_scheduled_jobs') {
        const jobs = (state.scheduledJobs ?? []).filter((job) => job.agentId === agent.id);
        if (!jobs.length) {
          return { content: 'No daily jobs scheduled.', step: { name: call.name, label: 'No jobs', ok: true } };
        }
        const now = Date.now();
        return {
          content: jobs
            .map((job) => `${job.id} - ${formatJobTime(job)} - ${jobStatus(job, now)}${job.lastResult ? ` - ${job.lastResult}` : ''}`)
            .join('\n'),
          step: { name: call.name, label: `${jobs.length} job(s)`, ok: true },
        };
      }

      if (call.name === 'cancel_scheduled_job') {
        if (!allowExternalWrites) return blockedExternal(call.name, 'Daily jobs');
        const id = String(args.id ?? '').trim();
        const before = (state.scheduledJobs ?? []).length;
        state.scheduledJobs = (state.scheduledJobs ?? []).filter((job) => job.id !== id || job.agentId !== agent.id);
        const removed = before - state.scheduledJobs.length;
        return removed
          ? { content: `Cancelled ${id}.`, step: { name: call.name, label: 'Job cancelled', ok: true } }
          : {
              content: `No job "${id}" belongs to you. See list_scheduled_jobs.`,
              step: { name: call.name, label: 'Job not found', ok: false },
            };
      }

      if (call.name === 'update_scheduled_job') {
        if (!allowExternalWrites) return blockedExternal(call.name, 'Daily jobs');
        const id = String(args.id ?? '').trim();
        const job = (state.scheduledJobs ?? []).find((item) => item.id === id && item.agentId === agent.id);
        if (!job) {
          return {
            content: `No job "${id}" belongs to you. See list_scheduled_jobs.`,
            step: { name: call.name, label: 'Job not found', ok: false },
          };
        }
        if (args.prompt !== undefined) {
          const prompt = String(args.prompt).trim().slice(0, 500);
          if (!prompt) {
            return { content: 'The new prompt is empty; nothing changed.', step: { name: call.name, label: 'Empty prompt', ok: false } };
          }
          job.prompt = prompt;
        }
        if (args.time !== undefined) {
          const time = parseTimeOfDay(String(args.time));
          if (!time) {
            return { content: 'Time must be 24h "HH:MM", e.g. 09:00.', step: { name: call.name, label: 'Invalid time', ok: false } };
          }
          job.hour = time.hour;
          job.minute = time.minute;
        }
        if (args.enabled !== undefined) job.enabled = args.enabled === true;
        // A changed schedule starts a fresh cycle: old attempts do not count.
        job.attempts = 0;
        job.attemptsCycle = undefined;
        job.lastAttemptAt = undefined;
        return {
          content: `Updated ${job.id}: ${formatJobTime(job)} ${job.enabled ? 'on' : 'paused'} - ${job.prompt.slice(0, 80)}`,
          step: { name: call.name, label: `Job ${formatJobTime(job)}`, ok: true },
        };
      }

      if (call.name === 'open_external') {
        const url = String(args.url ?? '').trim();
        if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) {
          return {
            content: toolError(
              'invalid_arguments',
              'Only http(s), mailto or tel links can be opened.',
              'Pass an absolute URL or app link.',
            ),
            step: { name: call.name, label: 'Invalid link', ok: false },
          };
        }
        if (!allowExternalWrites) {
          return {
            content: toolError(
              'blocked',
              'Opening links is disabled (agents cannot act outside the app).',
              'Tell the user the exact URL so they can open it, or ask them to enable "Agents can write" in Settings.',
            ),
            step: { name: call.name, label: 'Open blocked', ok: false },
          };
        }
        const title = typeof args.title === 'string' ? args.title.trim().slice(0, 60) : undefined;
        if (openMode !== 'immediate') {
          if (!suggestOpen) {
            return {
              content: toolError(
                'failed',
                'Link approval is unavailable in this session.',
                'Tell the user the exact URL instead.',
              ),
              step: { name: call.name, label: 'Open unavailable', ok: false },
            };
          }
          suggestOpen({ url, title });
          return {
            content: `An open-link card for ${url} is on screen. Nothing opens until the user taps Open. Do not claim it is opened.`,
            step: { name: call.name, label: 'Asked to open link', ok: true },
          };
        }
        await openExternal?.(url);
        return {
          content: `Opened ${url} on the user's device.`,
          step: { name: call.name, label: `Opened ${url.slice(0, 40)}`, ok: true },
        };
      }

      if (call.name === 'copy_to_clipboard') {
        const text = String(args.text ?? '');
        if (!text.trim()) {
          return {
            content: toolError('invalid_arguments', 'Nothing to copy.', 'Pass the text the user asked for.'),
            step: { name: call.name, label: 'Empty text', ok: false },
          };
        }
        if (!allowExternalWrites) {
          return {
            content: toolError(
              'blocked',
              'Clipboard writes are disabled.',
              'Tell the user to enable "Agents can write" in Settings, or paste the text in chat.',
            ),
            step: { name: call.name, label: 'Clipboard blocked', ok: false },
          };
        }
        const capped = text.slice(0, 20000);
        // A clipboard write is an external side effect: the user approves it on
        // a card (immediate mode is only for tests/headless callers).
        if (clipboardMode !== 'immediate') {
          if (suggestClipboard) {
            suggestClipboard({ text: capped });
            return {
              content: `A copy card for ${capped.length} characters was shown to the user for approval. Do not claim it is copied yet.`,
              step: { name: call.name, label: 'Asked to copy', ok: true, pending: true },
            };
          }
          return {
            content: toolError(
              'blocked',
              'Clipboard writes need the user\'s approval, and no approval card is available here.',
              'Paste the text in chat instead.',
            ),
            step: { name: call.name, label: 'Clipboard blocked', ok: false },
          };
        }
        try {
          await Clipboard.setStringAsync(capped);
        } catch (error) {
          return {
            content: toolError(
              'failed',
              `Clipboard write failed: ${(error as Error)?.message ?? 'unknown error'}`,
              'Tell the user and paste the text in chat instead.',
            ),
            step: { name: call.name, label: 'Clipboard failed', ok: false },
          };
        }
        return {
          content: `Copied ${capped.length} characters to the clipboard.`,
          step: { name: call.name, label: 'Copied to clipboard', ok: true },
        };
      }

      if (call.name === 'read_clipboard') {
        try {
          const text = await Clipboard.getStringAsync();
          return {
            content: text ? clip(text) : 'The clipboard is empty or holds no text.',
            step: {
              name: call.name,
              label: text ? `Read ${text.length} chars from clipboard` : 'Clipboard empty',
              ok: true,
            },
          };
        } catch (error) {
          return {
            content: toolError(
              'failed',
              `Clipboard read failed: ${(error as Error)?.message ?? 'unknown error'}`,
              'Tell the user plainly.',
            ),
            step: { name: call.name, label: 'Clipboard failed', ok: false },
          };
        }
      }

      if (call.name === 'read_calendar') {
        try {
          const permission =
            (await Calendar.getCalendarPermissionsAsync()).granted
              ? { granted: true }
              : await Calendar.requestCalendarPermissionsAsync();
          if (!permission.granted) {
            return {
              content: toolError(
                'blocked',
                'Calendar access is turned off for SMAR.',
                'Ask the user to allow Calendar permission for SMAR in Android Settings → Apps → SMAR → Permissions, then try again. Do not invent events.',
              ),
              step: { name: call.name, label: 'Calendar permission needed', ok: false },
            };
          }
          const days = Math.min(Math.max(Number(args.days) || 7, 1), 30);
          const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 20);
          const start = new Date();
          const end = new Date(start.getTime() + days * 24 * 3600 * 1000);
          const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
          const ids = calendars.map((item) => item.id);
          const events = ids.length ? await Calendar.getEventsAsync(ids, start, end) : [];
          const lines = events
            .slice()
            .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
            .slice(0, limit)
            .map((event) => {
              const when = event.allDay
                ? new Date(event.startDate).toLocaleDateString()
                : new Date(event.startDate).toLocaleString();
              const calendar = calendars.find((item) => item.id === event.calendarId)?.title;
              return `- ${when}: ${event.title || '(untitled)'}${calendar ? ` (${calendar})` : ''}`;
            });
          return {
            content: lines.length
              ? `Upcoming events (next ${days} day${days === 1 ? '' : 's'}):\n${lines.join('\n')}`
              : `No events in the next ${days} days.`,
            step: { name: call.name, label: `Read ${events.length} event(s)`, ok: true },
          };
        } catch (error) {
          const msg = (error as Error)?.message ?? '';
          const looksLikePerm = /permission|denied|calendar|security/i.test(msg);
          return {
            content: toolError(
              'failed',
              looksLikePerm
                ? 'SMAR could not read your calendar because calendar permission is missing or blocked on this phone.'
                : 'SMAR could not read your calendar right now.',
              'Tell the user in plain words to check Calendar permission in device Settings and try again; do not mention internal API errors or invent events.',
            ),
            step: { name: call.name, label: 'Calendar unavailable', ok: false },
          };
        }
      }

      if (call.name === 'current_time') {
        const now = new Date();
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
        const dateStr = now.toLocaleDateString(undefined, {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        });
        const timeStr = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        return {
          content: `Current time: ${timeStr}. Date: ${dateStr} (${tz}). Always state both the local time and the date in your reply.`,
          step: { name: call.name, label: 'Read the clock', ok: true },
        };
      }

      if (call.name === 'start_walk') {
        if (!walk) {
          return {
            content: toolError(
              'failed',
              'Walk tracking is not available in this session.',
              'Tell the user; it needs the app UI and location permission.',
            ),
            step: { name: call.name, label: 'Walk unavailable', ok: false },
          };
        }
        try {
          const status = await walk.start();
          onWalkStarted?.(status);
          return {
            content: status,
            step: { name: call.name, label: 'Walk started', ok: true },
          };
        } catch (error) {
          return {
            content: toolError(
              'failed',
              (error as Error)?.message ?? 'Could not start the walk.',
              'Ask the user to allow location access, then retry.',
            ),
            step: { name: call.name, label: 'Walk failed', ok: false },
          };
        }
      }

      if (call.name === 'walk_status') {
        return {
          content: walk ? walk.status() : 'No walk is running.',
          step: { name: call.name, label: 'Walk status', ok: true },
        };
      }

      if (call.name === 'stop_walk') {
        if (!walk) {
          return {
            content: toolError('failed', 'Walk tracking is not available in this session.', 'Tell the user plainly.'),
            step: { name: call.name, label: 'Walk unavailable', ok: false },
          };
        }
        const summary = await walk.stop();
        if (!summary) {
          return {
            content: 'No walk is running, so there is nothing to stop.',
            step: { name: call.name, label: 'No walk running', ok: false },
          };
        }
        const line = `${new Date().toISOString().slice(0, 10)}: walked ${summary.km.toFixed(2)} km in ${summary.minutes} min (${summary.points} points)`;
        let saved = ' Writes are off, so the walk was not logged - tell the user.';
        if (allowWrites && agent.memoryMode !== 'off') {
          const path = `${agentFolder(agent)}/walk-log.md`;
          const file = ensureFile(state, path, agent);
          // A fresh log starts clean, not with ensureFile's creation note.
          const existing = (file.notes ?? '').trim();
          const base = existing.startsWith('Created when') ? '' : existing;
          file.notes = base ? `${base}\n${line}` : line;
          file.updatedAt = Date.now();
          saved = ` Logged to ${path}.`;
        }
        return {
          content: `Walk finished: ${summary.km.toFixed(2)} km in ${summary.minutes} min.${saved}`,
          step: { name: call.name, label: `Walked ${summary.km.toFixed(2)} km`, ok: true },
        };
      }

      const resolveVisualStore = async (): Promise<Pick<VisualStore, 'get' | 'update'>> => {
        if (params.visualStore) return params.visualStore;
        const isWeb = typeof window !== 'undefined' && typeof (globalThis as any).document !== 'undefined';
        const mod = isWeb
          ? await import('../visual/visualStore.web')
          : await import('../visual/visualStore.native');
        return (mod as any).visualStore;
      };

      const findVisualPart = (visualId: string) => {
        const list = state.messages?.[agent.id] ?? [];
        for (let m = list.length - 1; m >= 0; m -= 1) {
          const msg = list[m];
          for (const part of msg.parts ?? []) {
            if (part.type === 'visual' && part.visualId === visualId) {
              return { msg, part };
            }
          }
        }
        return null;
      };

      if (call.name === 'list_visuals') {
        const sessionFilter = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : null;
        const vstore = await resolveVisualStore();
        const list = state.messages?.[agent.id] ?? [];
        const items: Array<Record<string, unknown>> = [];
        for (let m = list.length - 1; m >= 0; m -= 1) {
          const msg = list[m];
          if (sessionFilter && msg.sessionId && msg.sessionId !== sessionFilter) continue;
          for (const part of msg.parts ?? []) {
            if (part.type !== 'visual') continue;
            let kind: 'declarative' | 'html' | 'unknown' = 'unknown';
            let bytes = 0;
            if (part.status === 'ready' && part.visualId) {
              const src = await vstore.get(part.visualId);
              if (src !== null) {
                bytes = byteSizeOf(src);
                kind = parseDeclarativeVisual(src) ? 'declarative' : 'html';
              }
            }
            items.push({
              visualId: part.visualId,
              title: part.title,
              status: part.status,
              version: part.version ?? 0,
              kind,
              bytes,
              at: msg.at,
            });
          }
        }
        return {
          content: JSON.stringify({ count: items.length, visuals: items.slice(0, 30) }, null, 2),
          step: { name: call.name, label: `Listed ${items.length} visual${items.length === 1 ? '' : 's'}`, ok: true },
        };
      }

      if (call.name === 'read_visual') {
        const visualId = String(args.visualId ?? '').trim();
        if (!visualId) {
          return {
            content: toolError('invalid_arguments', 'visualId is required.', 'Call list_visuals to find the visualId.'),
            step: { name: call.name, label: 'Missing visualId', ok: false },
          };
        }
        const entry = findVisualPart(visualId);
        if (!entry) {
          return {
            content: toolError('not_found', `Visual "${visualId}" was not found in this chat.`, 'Call list_visuals to see available visuals.'),
            step: { name: call.name, label: 'Visual not found', ok: false },
          };
        }
        const vstore = await resolveVisualStore();
        const source = await vstore.get(visualId);
        if (source === null) {
          return {
            content: toolError('not_found', `Visual "${visualId}" has no stored source.`, 'It may have been garbage-collected or expired.'),
            step: { name: call.name, label: 'Visual source missing', ok: false },
          };
        }
        const lines = source.split('\n');
        const startLine = Math.min(Math.max(1, lines.length), Math.max(1, Number(args.startLine ?? 1) || 1));
        const endLine = Math.min(lines.length, Math.max(startLine, Number(args.endLine ?? lines.length) || lines.length));
        const sliced = lines.slice(startLine - 1, endLine).join('\n');
        const kind = parseDeclarativeVisual(source) ? 'declarative' : 'html';
        return {
          content: JSON.stringify(
            {
              visualId,
              title: entry.part.title,
              version: entry.part.version ?? 0,
              kind,
              bytes: byteSizeOf(source),
              totalLines: lines.length,
              startLine,
              endLine,
              state: getVisualState(visualId) ?? {},
              source: sliced,
            },
            null,
            2,
          ),
          step: { name: call.name, label: `Read visual ${entry.part.title}`, ok: true },
        };
      }

      if (call.name === 'check_visual') {
        const visualId = typeof args.visualId === 'string' ? args.visualId.trim() : '';
        let source = typeof args.source === 'string' ? args.source : '';
        let title = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, MAX_TITLE_CHARS) : 'Visual';
        if (!source && visualId) {
          const entry = findVisualPart(visualId);
          if (!entry) {
            return {
              content: toolError('not_found', `Visual "${visualId}" was not found in this chat.`, 'Call list_visuals or pass source directly.'),
              step: { name: call.name, label: 'Visual not found', ok: false },
            };
          }
          title = entry.part.title || title;
          const vstore = await resolveVisualStore();
          source = (await vstore.get(visualId)) ?? '';
        }
        if (!source.trim()) {
          return {
            content: toolError('invalid_arguments', 'Provide either visualId or non-empty source.', 'Pass visualId from list_visuals or draft source.'),
            step: { name: call.name, label: 'Empty visual source', ok: false },
          };
        }
        const bytes = byteSizeOf(source);
        const oversize = bytes > MAX_VISUAL_BYTES;
        const declarative = parseDeclarativeVisual(source);
        const looksJson = source.trim().startsWith('{');
        if (declarative) {
          return {
            content: JSON.stringify({
              ok: !oversize,
              kind: 'declarative',
              bytes,
              oversize,
              blockCount: declarative.blocks.length,
              errors: oversize ? [`Exceeds ${MAX_VISUAL_BYTES} byte limit (${bytes} bytes).`] : [],
            }, null, 2),
            step: { name: call.name, label: oversize ? 'Visual oversize' : 'Declarative visual valid', ok: !oversize },
          };
        }
        if (looksJson) {
          return {
            content: JSON.stringify({
              ok: false,
              kind: 'declarative-invalid',
              bytes,
              oversize,
              errors: ['Source starts with "{" but is not valid declarative smar-ui JSON.'],
            }, null, 2),
            step: { name: call.name, label: 'Invalid declarative JSON', ok: false },
          };
        }
        const lint = lintVisualSource(source);
        const errors: string[] = [];
        if (oversize) errors.push(`Exceeds ${MAX_VISUAL_BYTES} byte limit (${bytes} bytes).`);
        if (!lint.ok) errors.push(`Lint issues: ${lint.issues.join(', ')}`);
        let telemetry: VisualProbeTelemetry | undefined;
        if (errors.length === 0 && params.probeVisual) {
          const doc = buildVisualDocument({
            visualId: visualId || `check-${Date.now()}`,
            title,
            source,
            initialState: visualId ? getVisualState(visualId) : undefined,
            theme: params.themeVars,
          });
          const probeRes = await params.probeVisual(doc);
          telemetry = probeRes.telemetry;
          if (!probeRes.ok) errors.push(...probeRes.errors);
        }
        return {
          content: JSON.stringify({
            ok: errors.length === 0,
            kind: 'html',
            bytes,
            lintIssues: lint.issues,
            errors,
            ...(telemetry ? { telemetry } : {}),
          }, null, 2),
          step: { name: call.name, label: errors.length === 0 ? 'Visual check passed' : 'Visual check failed', ok: errors.length === 0 },
        };
      }

      if (call.name === 'patch_visual') {
        if (state.settings.visualReplies === false) {
          return {
            content: toolError('blocked', 'Visual replies are disabled in settings.', 'Ask the user to enable Visual replies in Settings.'),
            step: { name: call.name, label: 'Visuals disabled', ok: false },
          };
        }
        const visualId = String(args.visualId ?? '').trim();
        if (!visualId) {
          return {
            content: toolError('invalid_arguments', 'visualId is required.', 'Call list_visuals to find the visualId.'),
            step: { name: call.name, label: 'Missing visualId', ok: false },
          };
        }
        const entry = findVisualPart(visualId);
        if (!entry) {
          return {
            content: toolError('not_found', `Visual "${visualId}" was not found in this chat.`, 'Call list_visuals to see editable visuals.'),
            step: { name: call.name, label: 'Visual not found', ok: false },
          };
        }
        const vstore = await resolveVisualStore();
        const currentSource = await vstore.get(visualId);
        if (currentSource === null) {
          return {
            content: toolError('not_found', `Visual "${visualId}" has no stored source.`, 'Emit a new ```smar-ui``` block instead.'),
            step: { name: call.name, label: 'Visual source missing', ok: false },
          };
        }

        let nextSource = currentSource;
        const edits = Array.isArray(args.edits) ? args.edits : null;
        if (edits && edits.length > 0) {
          for (let idx = 0; idx < edits.length; idx += 1) {
            const ed = edits[idx];
            if (!ed || typeof ed.find !== 'string' || typeof ed.replace !== 'string' || !ed.find) {
              return {
                content: toolError('invalid_arguments', `Edit #${idx + 1} must have non-empty string "find" and string "replace".`, 'Call read_visual and retry with exact text.'),
                step: { name: call.name, label: 'Invalid patch edit', ok: false },
              };
            }
            if (!nextSource.includes(ed.find)) {
              return {
                content: toolError(
                  'failed',
                  `Edit #${idx + 1} could not find exact text ${JSON.stringify(ed.find.slice(0, 80))} in visual "${visualId}".`,
                  'Call read_visual to inspect the exact current source and retry.',
                ),
                step: { name: call.name, label: 'Patch target not found', ok: false },
              };
            }
            nextSource = ed.replaceAll
              ? nextSource.split(ed.find).join(ed.replace)
              : nextSource.replace(ed.find, ed.replace);
          }
        } else if (typeof args.source === 'string') {
          nextSource = args.source;
        } else if (typeof args.title !== 'string' || !args.title.trim()) {
          return {
            content: toolError('invalid_arguments', 'Provide edits, source, or title to update the visual.', 'Pass edits: [{find, replace}] or source.'),
            step: { name: call.name, label: 'No visual changes given', ok: false },
          };
        }

        if (!nextSource.trim()) {
          return {
            content: toolError('invalid_arguments', 'Patched visual source cannot be empty.', 'Provide valid HTML/SVG or declarative JSON.'),
            step: { name: call.name, label: 'Empty visual source', ok: false },
          };
        }
        const bytes = byteSizeOf(nextSource);
        if (bytes > MAX_VISUAL_BYTES) {
          return {
            content: toolError('failed', `Patched visual exceeds ${MAX_VISUAL_BYTES} bytes (${bytes} bytes).`, 'Trim unnecessary markup or use declarative JSON.'),
            step: { name: call.name, label: 'Visual oversize', ok: false },
          };
        }

        const nextTitle =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim().slice(0, MAX_TITLE_CHARS)
            : entry.part.title;

        const looksJson = nextSource.trim().startsWith('{');
        const declarative = parseDeclarativeVisual(nextSource);
        if (looksJson && !declarative) {
          return {
            content: toolError('invalid_arguments', 'Patched declarative JSON is invalid or has no supported blocks.', 'Fix JSON syntax or block fields and retry.'),
            step: { name: call.name, label: 'Invalid declarative JSON', ok: false },
          };
        }

        let telemetry: VisualProbeTelemetry | undefined;
        if (!declarative) {
          const lint = lintVisualSource(nextSource);
          if (!lint.ok) {
            return {
              content: toolError('failed', `Patched visual failed pre-render lint: ${lint.issues.join(', ')}.`, 'Fix the lint issues with patch_visual.'),
              step: { name: call.name, label: 'Visual lint failed', ok: false },
            };
          }
          if (params.probeVisual) {
            const doc = buildVisualDocument({
              visualId,
              title: nextTitle,
              source: nextSource,
              initialState: getVisualState(visualId),
              theme: params.themeVars,
            });
            const probeRes = await params.probeVisual(doc);
            telemetry = probeRes.telemetry;
            if (!probeRes.ok) {
              const sampleNote = probeRes.telemetry?.samples?.length
                ? ` Details: ${probeRes.telemetry.samples.join('; ')}`
                : '';
              return {
                content: toolError(
                  'failed',
                  `Post-render check failed (not committed): ${probeRes.errors.join('; ')}.${sampleNote}`,
                  'Call patch_visual again to fix only the reported layout/SVG/contrast/JS issues.',
                ),
                step: { name: call.name, label: 'Visual render check failed', ok: false },
              };
            }
          }
        }

        const put = await vstore.update(visualId, nextSource);
        const nextVersion = (entry.part.version ?? 0) + 1;
        entry.part.status = 'ready';
        delete entry.part.reason;
        entry.part.version = nextVersion;
        if (typeof args.title === 'string' && args.title.trim()) {
          entry.part.title = nextTitle;
        }
        params.onVisualUpdated?.({ visualId, title: nextTitle, version: nextVersion });
        return {
          content: JSON.stringify(
            {
              ok: true,
              visualId,
              title: nextTitle,
              version: nextVersion,
              bytes: put.bytes,
              kind: declarative ? 'declarative' : 'html',
              ...(telemetry ? { telemetry } : {}),
            },
            null,
            2,
          ),
          step: { name: call.name, label: `Patched visual ${nextTitle}`, ok: true },
        };
      }

      return {
        content: toolError(
          'not_found',
          `Unknown tool "${call.name}".`,
          'Use one of the tools listed in your tool definitions.',
        ),
        step: { name: call.name, label: 'Unknown tool', ok: false },
      };
    } catch (error) {
      const message = (error as Error)?.message ?? 'Tool failed.';
      return {
        content: toolError(
          'failed',
          message,
          'Check the arguments and retry once; if it keeps failing, report the exact error to the user.',
        ),
        step: { name: call.name, label: message.slice(0, 60), ok: false },
      };
    }
  };

  /**
   * Oversized tool results go to the workspace instead of being thrown away:
   * the model gets a head plus the path, and can page through the rest with
   * read_workspace_file. Spill files are excluded from the per-turn system
   * prompt injection (see workspaceBlock), so they cost nothing until read.
   */
  const spillIfNeeded = (toolName: string, content: string): string => {
    const expired = pruneTempFiles(state);
    for (const item of expired) {
      if (item.binary && item.uri) {
        try {
          const saved = new File(item.uri);
          if (saved.exists) saved.delete();
        } catch {
          // Ignore missing/locked local byte cleanup.
        }
      }
    }
    if (content.length <= MAX_TOOL_CHARS) return content;
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const path = `temp/tool-output/${agentFolder(agent)}/${toolName}-${stamp}.md`;
      let file = fileAtPath(state, path);
      if (!file) {
        file = {
          id: uid('file'),
          name: pathName(path),
          path,
          owner: agent.name,
          agent: null,
          cover: 'flask',
          rows: [],
          notes: '',
          updatedAt: Date.now(),
        };
        state.files.push(file);
      }
      file.rows = [
        ['Tool', toolName],
        ['Captured', stamp],
        ['Size', `${content.length} chars`],
      ];
      file.notes = content;
      file.updatedAt = Date.now();
      const head = content.slice(0, TOOL_SPILL_HEAD_CHARS);
      const tail = content.slice(-TOOL_SPILL_TAIL_CHARS);
      return `${head}\n… (middle omitted; full output (${content.length} chars) saved to ${filePath(file)}, auto-clears after 24h; read with read_workspace_file offset/limit or search_workspace) …\n${tail}`;
    } catch {
      return clip(content);
    }
  };

  const run = async (call: ToolCall): Promise<ToolRunResult> => {
    const outcome = await runInner(call);
    // A paged read is already bounded, and the file it read already exists:
    // spilling it would just make a copy that the model re-reads forever.
    // PLAN mode and memory-off runs must not create files either.
    if (call.name === 'read_workspace_file' || mode === 'plan' || agent.memoryMode === 'off') return outcome;
    return { ...outcome, content: spillIfNeeded(call.name, outcome.content) };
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



export type AgentKind = 'system' | 'agent';

export type MemoryMode = 'workspace' | 'ask' | 'off';

export interface Agent {
  id: string;
  name: string;
  role: string;
  art: string;
  portrait?: string;
  theme: string;
  time: string;
  unread: number;
  type: AgentKind;
  /** Number of workspace files the agent owns. */
  memory: number;
  memoryMode: MemoryMode;
  /** Voice the spec asked for, shown in the agent sheet. */
  tone?: string;
  /** Optional per-agent model override. */
  model?: string;
  /**
   * Workspace files this agent loads, beyond the ones it owns. Undefined means
   * the default: every root-level shared file. An explicit array replaces
   * that default — the agent then loads only its owned files, this list,
   * and any folder in `readFolders`.
   */
  reads?: string[];
  /**
   * Top-level workspace folders this agent may read in full (e.g. "photos").
   * Read-only: folder grants never permit writes outside the agent's own
   * folder. Empty/undefined = no folder grants.
   */
  readFolders?: string[];
  createdAt: number;
}

export interface WorkspaceFile {
  id: string;
  /** Basename, used for display and lookups. */
  name: string;
  /** Full path inside the workspace, e.g. "photos/fit.jpg". Folders are implicit. */
  path?: string;
  /** Binary entries: mime type, local file URI and byte size. */
  mime?: string;
  uri?: string;
  size?: number;
  binary?: boolean;
  owner: string;
  agent: string | null;
  cover: string;
  rows: [string, string][];
  notes: string;
  updatedAt: number;
  locked?: boolean;
}

export interface Attachment {
  id: string;
  kind: 'image' | 'file';
  name: string;
  type: string;
  /** base64 data URI for images that should be sent to a vision model. */
  dataUri?: string;
  size?: number;
}

export type DraftStatus = 'draft' | 'approved';

export interface Draft {
  id: string;
  name: string;
  role: string;
  tone: string;
  access: string;
  tools: string[];
  memoryFiles: string[];
  description: string;
  status: DraftStatus;
  agentId?: string;
  createdAt: number;
}

export interface Session {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export type Card =
  | { type: 'draft'; draft: Draft }
  | {
      /** Compaction of earlier turns in the session. */
      type: 'summary';
      text: string;
      archivedCount: number;
    }
  | {
      type: 'memory';
      title: string;
      fileId?: string;
      fileName: string;
      rows: [string, string][];
      notes?: string;
      chips?: string[];
      status: 'suggested' | 'saved' | 'dismissed';
    }
  | {
      type: 'info';
      label: string;
      title?: string;
      text: string;
      chips?: string[];
    }
  | {
      /** A downloaded image or file an agent saved into the workspace. */
      type: 'file';
      fileId: string;
      name: string;
      path: string;
      mime: string;
      uri: string;
    }
  | {
      /** A destructive delete waiting for the user's confirmation. */
      type: 'delete';
      fileId: string;
      path: string;
      status: 'suggested' | 'deleted' | 'dismissed';
    };

export interface Message {
  id: string;
  from: 'agent' | 'me';
  kind: 'text' | 'card';
  text?: string;
  attachments?: Attachment[];
  card?: Card;
  at: number;
  /** Optional for seed/migration; falls back to the agent's active session. */
  sessionId?: string;
}

export type ProviderId = 'nvidia' | 'openai' | 'anthropic' | 'google' | 'ollama' | 'custom';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  length: 'Short' | 'Balanced' | 'Detailed';
  defaultAgent: string;
  provider: ProviderId;
  model: string;
  baseUrl: string;
  temperature: number;
  /** Reply output-token cap sent to the model (not the context window). */
  maxTokens: number;
  /**
   * Context budget in tokens: full history is sent until this is exceeded,
   * at which point compaction (summary card) trims older turns. History is
   * never hard-sliced. Default 600,000 (Nemotron VL 120B supports ~1M).
   * Optional for older snapshots.
   */
  contextTokens?: number;
  /** Tool rounds per turn (sequential model->tool hops). Default 25, max 40. Optional for older snapshots. */
  maxRounds?: number;
  topP: number;
  writes: boolean;
  confirm: boolean;
  /** UI blips + haptics gate (see services/sound.ts). Default on, respects silent mode. */
  soundEnabled: boolean;
  agentModels: Record<string, string>;
  customModels: string[];
}

/** One cached tool advertised by an MCP server (tools/list). */
export interface McpToolCache {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
}

/**
 * A remote MCP server the user (via Senku) connected by URL/preset.
 * Secrets are NEVER stored here: tokens live in SecureStore keyed by id
 * (see lib/persistence McpSecretMap), entered only via Settings.
 */
export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  /** Preset key when added from the catalog ("exa", "figma"), else null. */
  preset: string | null;
  enabled: boolean;
  /** Agent ids allowed to use this server's tools. Senku (builder) always can. */
  agentIds: string[];
  /** How the stored secret (if any) is sent: "bearer" | "x-api-key" | "none". */
  auth: 'bearer' | 'x-api-key' | 'none';
  /** Allow LAN/localhost URLs (user's own home bridge). Default off. */
  allowPrivate: boolean;
  /** Cached tools/list from the last successful discovery. */
  tools: McpToolCache[];
  serverInfo?: string;
  lastError?: string;
  addedAt: number;
}

/** A user-visible local notification the agent scheduled (reminder). */
export interface ScheduledReminder {
  id: string;
  /** expo-notifications identifier, when the OS accepted the schedule. */
  notificationId?: string;
  title: string;
  body: string;
  /** Fire time, epoch ms. */
  at: number;
  agentId: string;
  createdAt: number;
  status: 'scheduled' | 'cancelled' | 'fired' | 'failed';
  error?: string;
}

export interface AppState {
  version: number;
  agents: Agent[];
  files: WorkspaceFile[];
  messages: Record<string, Message[]>;
  sessions: Record<string, Session[]>;
  activeSessions: Record<string, string>;
  settings: Settings;
  /** Remote MCP servers connected via Senku/Settings. Optional for old snapshots. */
  mcpServers?: McpServerConfig[];
  /** Ids of message cards the user has dismissed, so they stay dismissed. */
  dismissedCards: string[];
  /** Local reminders scheduled by agents. Optional for old snapshots. */
  reminders?: ScheduledReminder[];
}

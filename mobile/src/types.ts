export type AgentKind = 'system' | 'agent';

export type MemoryMode = 'workspace' | 'ask' | 'off';

export interface Agent {
  id: string;
  name: string;
  role: string;
  art: string;
  portrait?: string;
  /** Optional sanitized custom SVG avatar markup (takes precedence over portrait/initials). */
  avatarSvg?: string;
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
   * Working mode enforced by the tool runner: plan = inspect only,
   * build = normal rules, auto = act without per-save approval (deletes still
   * confirm, folder confinement unchanged). Default: build.
   */
  mode?: 'plan' | 'build' | 'auto';
  /**
   * When true, the agent may perform workspace CRUD (including deletes)
   * without confirmation cards and write in its own scope even if global
   * writes are off. Senku (builder) defaults to true.
   */
  autoApprove?: boolean;
  /**
   * When true, the agent receives agent-management and MCP-management tools
   * (create/update/delete/list/delegate agents). Senku (builder) defaults to true.
   */
  canManageAgents?: boolean;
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
  /** False when the agent spec had no Photo input capability. Undefined = allowed (old snapshots). */
  photoInput?: boolean;
  /**
   * May use the Linux terminal tools (see lib/terminalState). Undefined on old
   * snapshots; normalization defaults Senku to true and everyone else to false.
   */
  terminalAccess?: boolean;
  /** Seed/demo agent that can be removed with "Clear demo data". */
  demo?: boolean;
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
  /**
   * Text stored on disk instead of in `notes`/`rows` (a binary entry with a
   * textual MIME type). Read only through the bounded `read_workspace_file`
   * path; never loaded wholesale into the snapshot. The bytes are device-local
   * like any binary file (backups keep metadata only).
   */
  textOnDisk?: boolean;
  /**
   * Content hash of a disk-backed entry (binary or text-on-disk), used to
   * reconcile a crashed import. Text entries do not store it: their hash is
   * derived from the current content, so an edit can never look like the
   * original import.
   */
  sha256?: string;
  owner: string;
  agent: string | null;
  cover: string;
  rows: [string, string][];
  notes: string;
  updatedAt: number;
  locked?: boolean;
  /** Seed/demo file that can be removed with "Clear demo data". */
  demo?: boolean;
}

export interface Attachment {
  id: string;
  kind: 'image' | 'file';
  name: string;
  type: string;
  /** base64 data URI for images that should be sent to a vision model.
   *  Only old snapshots store this - new photos live on disk (see photoStore). */
  dataUri?: string;
  /** File URI of the photo on disk (preferred over dataUri). */
  uri?: string;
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
  /** Expert domain knowledge Senku researched; becomes the agent's expertise.md. */
  knowledge?: string;
  description: string;
  status: DraftStatus;
  agentId?: string;
  /** Optional sanitized custom SVG avatar markup. */
  avatarSvg?: string;
  createdAt: number;
}

export interface Session {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Seed/demo session that can be removed with "Clear demo data". */
  demo?: boolean;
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
      /** Approved card appends this line to notes instead of merging rows. */
      appendToNotes?: string;
      /** Approved card applies this change to the agent. */
      agentPatch?: { agentId: string; name?: string; tone?: string; role?: string; avatarSvg?: string };
    }
  | {
      type: 'info';
      label: string;
      title?: string;
      text: string;
      chips?: string[];
      /** Full log behind a tap when `text` is only the grouped summary. */
      details?: string[];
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
      /** When set, this confirmation deletes the helper and its files instead of a single file. */
      agentId?: string;
      agentName?: string;
      filesCount?: number;
    }
  | {
      /** Opening an external link/app, waiting for the user's tap. */
      type: 'open';
      url: string;
      title?: string;
      status: 'suggested' | 'opened' | 'dismissed';
    }
  | {
      /** Copying text to the device clipboard, waiting for the user's tap. */
      type: 'clipboard';
      text: string;
      status: 'suggested' | 'copied' | 'dismissed';
    }
  | {
      /** An interactive engine-managed local web app that opens in SMAR Browser. */
      type: 'app';
      appId: string;
      name: string;
      description?: string;
      url?: string;
      port?: number;
      status?: 'running' | 'stopped' | 'crashed';
      agentId?: string;
    };

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'visual'; visualId: string; title: string; height?: number; version?: number;
      status: 'ready' | 'unavailable'; reason?: 'incomplete' | 'oversize' | 'quota' | 'expired' | 'malformed' | 'limit' };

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
  /** Turn state for agent replies. Failed/stopped turns are never sent back to the model. */
  status?: 'streaming' | 'failed' | 'stopped';
  /** Error text for a failed turn (shown in the bubble, not sent to the model). */
  error?: string;
  /**
   * Compact record of the tool calls and results from this turn, replayed to
   * the model on later turns so it remembers what it read and changed.
   */
  trace?: string;
  /**
   * Structured form of `trace`: the actual tool calls and results, replayed as
   * assistant tool_calls + tool messages. Capped; `trace` covers old snapshots.
   */
  toolMessages?: Array<{ id: string; name: string; arguments: string; result: string }>;
  /**
   * Provider reasoning state (structured details/opaque only - never the
   * chain-of-thought text) kept for replay on later turns. Only replayed to
   * the same provider and model that produced it.
   */
  providerState?: {
    provider: string;
    model: string;
    details?: unknown[];
    opaque?: string;
  };
  /** Structured parts of an agent reply; visuals live as blobs, not text. */
  parts?: MessagePart[];
  /** Present only when verification ran and failed after retries (silent on pass). */
  verification?: {
    passed: boolean;
    warnings: string[];
    criteriaCount?: number;
    repairAttempts?: number;
  };
  /** Seed/demo message that can be removed with "Clear demo data". */
  demo?: boolean;
  /** Captured reasoning summary for collapsed thought view. */
  thinking?: string;
  /** Elapsed thinking/working time in ms. */
  thinkingDurationMs?: number;
}

export type ProviderId = 'nvidia' | 'openai' | 'anthropic' | 'google' | 'ollama' | 'custom';

export type ReasoningMode = 'off' | 'auto' | 'low' | 'medium' | 'high';

export type CapabilityPreset = 'fast' | 'balanced' | 'deep' | 'custom';

/** Energy hues for the Omni device layer (rings, flash, dial). */
export type EnergyHue = 'green' | 'red' | 'blue' | 'cyan' | 'lime' | 'violet';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  length: 'Short' | 'Balanced' | 'Detailed';
  defaultAgent: string;
  provider: ProviderId;
  model: string;
  baseUrl: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  writes: boolean;
  confirm: boolean;
  /** UI blips + haptics gate (see services/sound.ts). Default on, respects silent mode. */
  soundEnabled: boolean;
  /** Master mute: no app sound at all, including warnings, haptics and reminder notifications. */
  muteAll: boolean;
  /** Omni device layer: rings, flash, dial, spine, compaction read. Off = plain app. */
  omniEffects: boolean;
  /** Home renders the agent dial instead of the conversation list. */
  deviceMode: boolean;
  /** Energy hue for the device layer. */
  energy: EnergyHue;
  agentModels: Record<string, string>;
  customModels: string[];
  /** Render agent-generated visuals in chat. Off shows compact placeholders. */
  visualReplies: boolean;
  /** Force pre-output test-case & visual verification gates on every chat turn. */
  alwaysVerifyResponses?: boolean;
  /** Optional faster/cheaper model ID for criteria generation & verification judging. */
  verifierModel?: string;
  /** Power-only Linux terminal feature. Off hides the Terminal/Browser UI. */
  terminalEnabled: boolean;
  /** Soft storage budget for the Linux environment, in MB. */
  terminalStorageBudgetMB: number;
  /** Concurrent shell sessions allowed (engine caps at LIMITS.maxSessions). */
  terminalMaxSessions: number;
  /** Agents may drive the in-app browser. */
  terminalBrowserAutomation: boolean;
  /** Keep browser cookies/profile between browser sessions. */
  terminalBrowserProfile: boolean;
  /** Prompt when a Linux engine update is available. */
  terminalEngineAutoUpdatePrompt: boolean;
  /** Record whitebox execution traces (prompts, reasoning, tool calls) locally. */
  whiteboxTraceEnabled?: boolean;
  /** Requested reasoning/thinking effort mode sent to supporting providers. */
  reasoningMode?: ReasoningMode;
  /** Capability preset controlling reasoning, history budget, output, and verifier limits. */
  capabilityPreset?: CapabilityPreset;
  /** Max history token budget for context windowing & compaction (e.g. 9000, 24000, 48000, 64000). */
  historyBudgetTokens?: number;
  /** Max tool-call rounds allowed per turn. */
  maxToolRounds?: number;
  /** Optional custom context window override (tokens) for the active model; 0 = use profile. */
  contextWindowOverride?: number;
  /** Optional fast non-reasoning model ID for background summarization and fallback verification. */
  utilityModel?: string;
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
  /** Daily agent jobs run by the background worker. Optional for old snapshots. */
  scheduledJobs?: ScheduledJob[];
  /** OS reminder notifications scheduled by agents, so the user can see and cancel them. */
  reminders?: ScheduledReminder[];
  /** Recent permission changes (MCP grants, agent updates, self-updates). */
  auditLog?: AuditEntry[];
  /** Ids of message cards the user has dismissed, so they stay dismissed. */
  dismissedCards: string[];
  /** Persistent multi-step task runs. Optional for old snapshots. */
  runs?: TaskRun[];
}

export type RunStatus =
  | 'running'
  | 'waiting_approval'
  | 'waiting_user'
  | 'paused_budget'
  | 'interrupted'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type RunProfileId = 'general' | 'workspace' | 'shell' | 'browser' | 'research' | 'agent_ops';

export interface PlanItem {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'failed' | 'skipped';
  detail?: string;
}

export interface AcceptanceCheck {
  id: string;
  description: string;
  status: 'pending' | 'passed' | 'failed' | 'skipped';
  evidence?: string;
}

export interface TaskRunToolEntry {
  name: string;
  status: 'started' | 'done' | 'failed' | 'unknown';
  effect: 'read' | 'write' | 'destructive' | 'external';
  resultSummary?: string;
}

export interface TaskRun {
  id: string;
  agentId: string;
  sessionId: string;
  goal: string;
  profile?: RunProfileId;
  status: RunStatus;
  createdAt: number;
  updatedAt: number;
  plan: PlanItem[];
  checks: AcceptanceCheck[];
  checkpoint: {
    summary: string;
    facts: string[];
    artifacts: string[];
    lastError?: string;
    nextAction?: string;
  };
  pending?: {
    kind: 'approval' | 'question';
    toolName?: string;
    toolCallId?: string;
    description?: string;
    argsPreview?: string;
  };
  budget: {
    roundsUsed: number;
    roundsMax: number;
    tokensUsed: number;
    tokensMax?: number;
    elapsedMs: number;
    elapsedMaxMs: number;
  };
  toolJournal: Record<string, TaskRunToolEntry>;
}

/** One change to who can use what, recorded so the user can review it. */
export interface AuditEntry {
  id: string;
  at: number;
  actorId: string;
  actorName: string;
  action: 'mcp-add' | 'mcp-access' | 'mcp-remove' | 'agent-create' | 'agent-update' | 'agent-delete' | 'self-update';
  summary: string;
}

/** A reminder notification scheduled on this device (once, daily or weekly). */
export interface ScheduledReminder {
  /** OS-side notification id returned by expo-notifications. */
  id: string;
  agentId: string;
  title: string;
  body: string;
  /** ISO 8601 time the user/agent asked for. */
  when: string;
  repeat: 'once' | 'daily' | 'weekly';
  createdAt: number;
}

/** A recurring agent job: at hour:minute each day, `agent` runs `prompt`.
 *  "Done" means lastDoneAt for the current day-cycle; see lib/jobs.ts. */
export interface ScheduledJob {
  id: string;
  agentId: string;
  prompt: string;
  /** Local time of day, 0-23 / 0-59. */
  hour: number;
  minute: number;
  enabled: boolean;
  /** Epoch ms the job was created; earlier day-cycles are not its business. */
  createdAt?: number;
  /** Epoch ms of the last successful run. */
  lastDoneAt?: number;
  /** Epoch ms of the last attempt (success or failure), for retry cooldown. */
  lastAttemptAt?: number;
  /** Failed/complete attempts within the cycle starting at attemptsCycle. */
  attempts?: number;
  attemptsCycle?: number;
  lastResult?: string;
}

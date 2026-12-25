import type { Agent, AppState, Draft, Message, WorkspaceFile } from '../types';
import { pick, slugify, uid, uniqueId } from './id';
import { hasVisualParts, messagePreview } from '../visual/parts';
import { defaultTerminalAccess } from './terminalState';
import { normalizeAvatarSvg } from './avatarSvg';
import { ID_THEMES, TEMPLATES } from '../data/seed';

export function agentById(state: AppState, id: string | null | undefined): Agent | undefined {
  if (!id) return undefined;
  return state.agents.find((agent) => agent.id === id);
}

/** Senku, the general builder, is the only agent above the folder rule. */
export const GENERAL_AGENT_ID = 'builder';

export const GENERAL_FOLDER = 'general';

/** The folder an agent works in. Built from the id so renames never move files. */
export function agentFolder(agent: Pick<Agent, 'id'>): string {
  return agent.id === GENERAL_AGENT_ID ? GENERAL_FOLDER : slugify(agent.id);
}

/** Top-level folder of a path, '' for a root-level entry (no slash). */
export function pathTopFolder(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length > 1 ? parts[0] : '';
}

/**
 * Is `path` inside the folder `agent` may write to? Root-level files are
 * shared documents: nobody writes them implicitly (Senku excepted), and
 * agents may only read them when their `reads` list allows it.
 */
export function isInAgentFolder(agentId: string, path: string): boolean {
  if (agentId === GENERAL_AGENT_ID) return true;
  const top = pathTopFolder(path).toLowerCase();
  return top === agentFolder({ id: agentId }).toLowerCase();
}

/**
 * Resolve the path a write should land at for `agent`. Ordinary agents are
 * pinned to their folder: a bare name goes inside it, a path into another
 * folder is refused (returns null), and legacy root-level files owned by
 * the agent keep working. Senku writes exactly where he is told.
 */
export function scopedWritePath(agentId: string, raw: string): string | null {
  const wanted = normalizePath(raw);
  if (!wanted) return null;
  if (agentId === GENERAL_AGENT_ID) return wanted;
  const folder = agentFolder({ id: agentId });
  const top = pathTopFolder(wanted);
  if (!top) return `${folder}/${wanted}`;
  if (top.toLowerCase() === folder.toLowerCase()) return wanted;
  // A nested path aimed at another agent's folder is a different agent's desk.
  if (wanted.includes('/')) return null;
  // Bare filename whose extension was mistaken for a folder segment is fine;
  // anything else at root level is treated as "save it in my folder".
  return `${folder}/${wanted}`;
}

export function fileById(state: AppState, id: string | null | undefined): WorkspaceFile | undefined {
  if (!id) return undefined;
  return state.files.find((file) => file.id === id);
}

export const TEMP_LOG_TTL_MS = 24 * 60 * 60 * 1000;

/** True when a workspace file is a temporary tool-output log. */
export function isTempWorkspaceFile(file: Pick<WorkspaceFile, 'name' | 'path'>): boolean {
  const path = normalizePath(file.path ?? file.name).toLowerCase();
  return path.startsWith('temp/') || /(^|\/)tool-output\//.test(path);
}

export function filesForAgent(state: AppState, agentId: string | null | undefined): WorkspaceFile[] {
  if (!agentId) return [];
  return state.files.filter(
    (file) => !isTempWorkspaceFile(file) && (file.agent === agentId || isInAgentFolder(agentId, filePath(file))),
  );
}

export function readableFiles(state: AppState, agentId: string): WorkspaceFile[] {
  // Senku reads everything. Ordinary agents read their own folder plus:
  // - their own temporary tool-output spill files under temp/tool-output/<folder>/,
  // - files whose ids are in their `reads` list, and
  // - every file under a top-level folder granted in `readFolders`.
  // When `reads` is undefined (legacy/default), root-level shared files are
  // readable by everyone. An explicit `reads` array (even empty) replaces
  // that default, so an agent that loads specific files/folders does not
  // silently keep reading root shared docs. Folder grants are read-only.
  if (agentId === GENERAL_AGENT_ID) return [...state.files];
  const agent = agentById(state, agentId);
  const folderSlug = agentFolder({ id: agentId }).toLowerCase();
  const tempPrefix = `temp/tool-output/${folderSlug}/`;
  const explicit = agent?.reads;
  const folderGrants = new Set(
    (agent?.readFolders ?? []).map((folder) => folder.trim().toLowerCase()).filter(Boolean),
  );
  return state.files.filter((file) => {
    const path = filePath(file);
    if (path.toLowerCase().startsWith(tempPrefix)) return true;
    if (file.agent === agentId || isInAgentFolder(agentId, path)) return true;
    if (explicit && explicit.includes(file.id)) return true;
    const top = pathTopFolder(path).toLowerCase();
    if (top && folderGrants.has(top)) return true;
    if (explicit) return false;
    // Root-level shared documents are readable by everyone; another agent's
    // folder is not, even when the file has no owner yet.
    return file.agent === null && !pathTopFolder(path);
  });
}

/**
 * Is `file` readable by `agentId` under the same rules as `readableFiles`
 * (explicit list, default root-shared, and `readFolders` grants)?
 */
export function canAgentReadFile(state: AppState, agentId: string, file: WorkspaceFile): boolean {
  return readableFiles(state, agentId).some((item) => item.id === file.id);
}

/**
 * Deep-copy a workspace entry for `copy_workspace_file`. Text rows/notes are
 * cloned; binaries keep their metadata but get no `uri` yet — the caller
 * copies the bytes and fills `uri` in. The copy is owned by the copying
 * agent and lives at its scoped destination.
 */
export function cloneFileForCopy(
  source: WorkspaceFile,
  agent: Pick<Agent, 'id' | 'name'>,
  destPath: string,
): WorkspaceFile {
  return {
    ...source,
    id: `copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: pathName(destPath),
    path: destPath,
    owner: agent.name,
    agent: agent.id === GENERAL_AGENT_ID ? null : agent.id,
    rows: source.rows.map(([k, v]) => [k, v] as [string, string]),
    notes: source.notes,
    updatedAt: Date.now(),
    uri: undefined,
  };
}

/** Remove a file entry and refresh owner memory counts. Pure (no bytes I/O). */
export function removeWorkspaceFile(state: AppState, fileId: string): WorkspaceFile | undefined {
  const target = state.files.find((item) => item.id === fileId);
  if (!target) return undefined;
  state.files = state.files.filter((item) => item.id !== fileId);
  state.agents.forEach((item) => {
    item.memory = state.files.filter((file) => file.agent === item.id).length;
  });
  return target;
}

const AUDIT_LIMIT = 100;

/** Records a permission/agent change so the user can review it in Settings. */
export function pushAudit(
  state: AppState,
  actor: Pick<Agent, 'id' | 'name'>,
  action: NonNullable<AppState['auditLog']>[number]['action'],
  summary: string,
): void {
  const list = (state.auditLog ??= []);
  list.push({
    id: uid('audit'),
    at: Date.now(),
    actorId: actor.id,
    actorName: actor.name,
    action,
    summary: summary.replace(/\s+/g, ' ').slice(0, 300),
  });
  if (list.length > AUDIT_LIMIT) list.splice(0, list.length - AUDIT_LIMIT);
}

export function lastMessage(state: AppState, agentId: string): Message | undefined {
  const messages = state.messages[agentId];
  return messages && messages.length ? messages[messages.length - 1] : undefined;
}

export function previewFor(state: AppState, agentId: string): string {
  // Tool activity is logging, not a conversation: preview the real reply.
  const messages = (state.messages[agentId] ?? []).filter(
    (message) => !(message.kind === 'card' && message.card?.type === 'info' && message.card.label === 'Tool activity'),
  );
  const last = messages.length ? messages[messages.length - 1] : undefined;
  if (!last) return 'No messages yet';
  if (last.kind === 'card') {
    const card = last.card;
    if (card?.type === 'draft') return `Drafted a spec: ${card.draft.name}`;
    if (card?.type === 'memory') return `Saved to ${card.fileName}`;
    return card?.type === 'info' ? card.label : 'Shared a card';
  }
  if (last.attachments?.length) {
    return last.text ? last.text : `Sent ${last.attachments[0].name}`;
  }
  if (hasVisualParts(last)) return messagePreview(last);
  return last.text ?? '';
}

export function formatRelative(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return 'Now';
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < day) {
    const d = new Date(timestamp);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  if (diff < 2 * day) return 'Yesterday';
  if (diff < 7 * day) {
    return new Date(timestamp).toLocaleDateString(undefined, { weekday: 'short' });
  }
  return new Date(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function byteLength(value: string): number {
  // TextEncoder is not present in every Hermes build; count UTF-8 manually.
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function fileBody(file: WorkspaceFile): string {
  return [...file.rows.map((row) => `${row[0]}: ${row[1]}`), file.notes].join('\n');
}

export function fileSizeLabel(file: WorkspaceFile): string {
  const bytes = file.size ?? byteLength(fileBody(file));
  if (bytes < 1024) return `${Math.max(bytes, 1)} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function totalSizeLabel(state: AppState): string {
  const bytes = state.files.reduce(
    (sum, file) => sum + (file.size ?? byteLength(fileBody(file))),
    0,
  );
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function greetingFor(agent: Agent): Message {
  return {
    id: uid('msg'),
    from: 'agent',
    kind: 'text',
    text: `${agent.name} is live. It reads the files you approve and writes only when you say so.`,
    at: Date.now(),
  };
}

const SAFE_SEGMENT = /[^\w .-]/g;

/** Canonical path for an entry. Old snapshots only have `name`. */
export function filePath(file: WorkspaceFile): string {
  return (file.path ?? file.name).trim();
}

/** Cleans a user/model supplied path: no leading slash, ≤ 3 levels, safe chars. */
export function normalizePath(raw: string): string {
  const parts = String(raw ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim().replace(SAFE_SEGMENT, '').replace(/\s+/g, '-'))
    // Drop traversal segments entirely: the workspace is logical, so `..`
    // can only ever confuse folder scoping.
    .filter((part) => part && part !== '.' && part !== '..');
  // Keep the top folder (confinement depends on it) and the last two levels.
  const limited = parts.length > 3 ? [parts[0], ...parts.slice(-2)] : parts;
  return limited.join('/');
}

export function pathName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

/** Folder prefix of a path, '' for the workspace root. */
export function pathFolder(path: string): string {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function fileAtPath(state: AppState, raw: string): WorkspaceFile | undefined {
  const wanted = normalizePath(raw).toLowerCase();
  if (!wanted) return undefined;
  return state.files.find((file) => filePath(file).toLowerCase() === wanted);
}

const COVER_BY_ART: Record<string, string> = {
  flask: 'flask',
  builder: 'flask',
  leaf: 'leaf',
  compass: 'compass',
  ledger: 'ledger',
  mic: 'mic',
  hanger: 'hanger',
  bars: 'bars',
  ruler: 'ruler',
  magnifier: 'magnifier',
};

/**
 * Home folder for an agent's files. Derived from the id (not the display
 * name) so renaming an agent never moves its desk. Senku's desk is
 * `general/`; every other agent gets one named after its slug.
 */
export function agentHomeFolder(agent: Pick<Agent, 'id'>): string {
  return agentFolder(agent);
}

/** Creates (or reuses) the workspace file a spec asked for. */
export function ensureFile(
  state: AppState,
  fileName: string,
  agent: Pick<Agent, 'id' | 'name' | 'art'>,
): WorkspaceFile {
  const folder = agentHomeFolder(agent);
  let path = normalizePath(fileName) || 'notes.md';
  // Bare names (and names already under the agent's own folder) live in the
  // agent's folder. A path into another agent's folder stays put: the
  // folder rule is enforced at write time, not by silently relocating.
  // Exception: Senku writing a bare name that already exists at the root
  // (a shared document like profile.md) updates that root file instead of
  // shadowing it inside general/.
  const top = pathTopFolder(path);
  if (agent.id === GENERAL_AGENT_ID && !path.includes('/') && fileAtPath(state, path)) {
    // keep the root path as-is
  } else if (!path.includes('/') || top.toLowerCase() === folder.toLowerCase()) {
    path = path.includes('/') ? path : `${folder}/${path}`;
  }
  // Never create a file inside another agent's folder on their behalf:
  // confinement is enforced here too, not only at the write tool.
  path = scopedWritePath(agent.id, path) ?? `${folder}/${pathName(path)}`;
  const scopedFolder = path;
  const existingInFolder = fileAtPath(state, scopedFolder);
  const existing = existingInFolder ?? fileAtPath(state, path);
  if (existing) {
    if (!existing.agent && agent.id !== GENERAL_AGENT_ID) existing.agent = agent.id;
    return existing;
  }
  const file: WorkspaceFile = {
    id: uniqueId(slugify(pathName(scopedFolder).replace(/\.md$/i, '')), new Set(state.files.map((f) => f.id))),
    name: pathName(scopedFolder),
    path: scopedFolder,
    owner: agent.name,
    agent: agent.id === GENERAL_AGENT_ID ? null : agent.id,
    cover: COVER_BY_ART[agent.art] ?? 'person',
    rows: [],
    notes: `Created when ${agent.name} went live. It writes here only when you approve.`,
    updatedAt: Date.now(),
  };
  state.files.push(file);
  return file;
}

export function createAgentFromDraft(state: AppState, draft: Draft): Agent {
  const taken = new Set(state.agents.map((agent) => agent.id));
  const id = uniqueId(slugify(draft.name), taken);
  const template = TEMPLATES.find(
    (item) => item.name.toLowerCase() === draft.name.trim().toLowerCase(),
  );
  const theme =
    template?.theme ?? pick(ID_THEMES.filter((name) => name !== 'slate'), `${id}-theme`);
  const art = template?.art ?? (draft.tools.includes('Photo input') ? 'magnifier' : 'person');
  const avatarSvg = normalizeAvatarSvg(draft.avatarSvg);
  const agent: Agent = {
    id,
    name: draft.name.trim() || 'New helper',
    role: draft.role.trim() || 'Personal assistant',
    tone: draft.tone,
    art,
    portrait: template?.portrait,
    ...(avatarSvg ? { avatarSvg } : {}),
    theme,
    time: 'Now',
    unread: 0,
    type: 'agent',
    memory: 0,
    memoryMode: 'workspace',
    photoInput: draft.tools.includes('Photo input'),
    terminalAccess: defaultTerminalAccess(id),
    createdAt: Date.now(),
  };
  state.agents.push(agent);

  draft.memoryFiles
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 6)
    .forEach((name) => ensureFile(state, name.endsWith('.md') ? name : `${name}.md`, agent));

  // Every agent gets a standing brief: context.md, the AGENTS.md of its
  // folder. It is loaded every turn, so Senku and the agent keep it short
  // and current instead of letting lessons pile up in the chat.
  const contextFile = ensureFile(state, 'context.md', agent);
  if (!contextFile.rows.length && !contextFile.notes?.trim()) {
    contextFile.rows = [
      ['Helper', agent.name],
      ['Role', agent.role],
      ['Tone', draft.tone],
    ];
    contextFile.notes =
      draft.knowledge?.split('\n')[0]?.slice(0, 160) ||
      'Standing brief, loaded every turn: how this helper works, what the user expects, lessons from corrections. Keep it short and current.';
    contextFile.updatedAt = Date.now();
  }

  if (draft.knowledge?.trim()) {
    const expertise = ensureFile(state, 'expertise.md', agent);
    expertise.notes = draft.knowledge.trim();
    expertise.updatedAt = Date.now();
  }

  agent.memory = filesForAgent(state, agent.id).length;

  const accessLine = draft.access.includes('No workspace')
    ? 'I cannot access the workspace.'
    : draft.access.includes('only')
      ? 'I read the workspace but never write to it.'
      : 'I write only when you approve.';

  const spec = [
    `I'm live. ${agent.role}.`,
    draft.tone ? `Tone: ${draft.tone.toLowerCase()}.` : '',
    agent.memory
      ? `I read ${agent.memory} workspace file${agent.memory === 1 ? '' : 's'}. ${accessLine}`
      : `I have no workspace files yet. ${accessLine}`,
  ]
    .filter(Boolean)
    .join(' ');

  const sessionId = uid('sess');
  state.sessions[agent.id] = [
    { id: sessionId, title: 'First session', createdAt: Date.now(), updatedAt: Date.now() },
  ];
  state.activeSessions[agent.id] = sessionId;

  state.messages[agent.id] = [
    {
      id: uid('msg'),
      from: 'agent',
      kind: 'text',
      text: spec,
      at: Date.now(),
      sessionId,
    },
  ];

  const welcome: Message = {
    id: uid('msg'),
    from: 'agent',
    kind: 'card',
    at: Date.now(),
    sessionId,
    card: {
      type: 'info',
      label: 'Plan approved',
      text: `${agent.name} was built by Senku from your description.`,
      chips: [
        draft.tone,
        ...draft.memoryFiles.map((name) => filePath(ensureFile(state, name, agent))),
        filePath(contextFile),
        ...(draft.knowledge ? [filePath(ensureFile(state, 'expertise.md', agent))] : []),
      ].filter(Boolean),
    },
  };
  state.messages.builder = state.messages.builder ?? [];
  state.messages.builder.push({
    id: uid('msg'),
    from: 'agent',
    kind: 'text',
    text: `${agent.name} is live. I saved its plan to files and opened a chat for it.`,
    at: Date.now(),
    sessionId: state.activeSessions.builder,
  });
  state.messages[agent.id].push(welcome);
  return agent;
}

export function recordMemory(
  state: AppState,
  agent: Agent,
  input: { fileName: string; rows: [string, string][]; notes?: string; chips?: string[] },
): WorkspaceFile {
  const cleanName = input.fileName.toLowerCase().endsWith('.md')
    ? input.fileName
    : `${input.fileName}.md`;
  const scoped = scopedWritePath(agent.id, cleanName);
  // Never fall back to the raw (possibly out-of-folder) name: an ordinary
  // agent's write always lands in its own folder.
  const safeName =
    scoped ?? `${agentFolder(agent)}/${pathName(cleanName) || 'notes.md'}`;
  const file = ensureFile(state, safeName, agent);
  input.rows.forEach(([key, value]) => {
    if (!key.trim()) return;
    const existing = file.rows.find((row) => row[0].toLowerCase() === key.toLowerCase());
    if (existing) existing[1] = value;
    else file.rows.push([key, value]);
  });
  if (input.notes?.trim()) file.notes = input.notes.trim();
  file.updatedAt = Date.now();
  file.owner = agent.name;
  if (agent.id !== GENERAL_AGENT_ID) file.agent = agent.id;
  // Senku writes into any folder as the operator; the file keeps whichever
  // owned/shared status its folder implies (see ensureFile).
  agent.memory = filesForAgent(state, agent.id).length;
  return file;
}

export function renameFile(
  state: AppState,
  fileId: string,
  rawName: string,
): { ok: true; name: string } | { ok: false; error: string } {
  const file = fileById(state, fileId);
  if (!file) return { ok: false, error: 'That file no longer exists.' };
  const cleaned = normalizePath(rawName);
  if (!cleaned) return { ok: false, error: 'Give the file a name.' };
  // A bare name renames IN PLACE: it must not silently move the file to the
  // workspace root (where its owner could no longer reach it).
  const currentFolder = pathFolder(filePath(file));
  let target = cleaned.includes('/') || !currentFolder ? cleaned : `${currentFolder}/${pathName(cleaned)}`;
  const base = pathName(target);
  // Text notes keep the .md convention; binaries keep whatever they had.
  if (!/\.[a-z0-9]{1,6}$/i.test(base) && !file.binary) {
    target = `${pathFolder(target) ? `${pathFolder(target)}/` : ''}${base}.md`;
  }
  const clash = state.files.some(
    (item) => item.id !== fileId && filePath(item).toLowerCase() === target.toLowerCase(),
  );
  if (clash) return { ok: false, error: `${target} already exists in the workspace.` };
  file.path = target;
  file.name = pathName(target);
  file.updatedAt = Date.now();
  return { ok: true, name: target };
}

export function clearAgentMemory(state: AppState, agentId: string): number {
  const before = state.files.length;
  const folder = agentFolder({ id: agentId });
  state.files = state.files.filter(
    (file) =>
      file.agent !== agentId && pathTopFolder(filePath(file)).toLowerCase() !== folder.toLowerCase(),
  );
  const agent = agentById(state, agentId);
  if (agent) agent.memory = 0;
  state.messages[agentId] = (state.messages[agentId] ?? []).filter(
    (message) => !(message.kind === 'card' && message.card?.type === 'memory'),
  );
  return before - state.files.length;
}

/** Remove expired temporary tool-output logs (default 24h TTL). */
export function pruneTempFiles(
  state: AppState,
  now = Date.now(),
  maxAgeMs = TEMP_LOG_TTL_MS,
): WorkspaceFile[] {
  const removed: WorkspaceFile[] = [];
  state.files = state.files.filter((file) => {
    if (!isTempWorkspaceFile(file)) return true;
    if (now - (file.updatedAt ?? 0) <= maxAgeMs) return true;
    removed.push(file);
    return false;
  });
  return removed;
}

/** Delete every workspace entry under a folder path and refresh agent counts. */
export function deleteWorkspaceFolder(state: AppState, rawFolder: string): WorkspaceFile[] {
  const normalized = normalizePath(rawFolder).replace(/\/+$/, '').toLowerCase();
  if (!normalized) return [];
  const prefix = `${normalized}/`;
  const removed: WorkspaceFile[] = [];
  state.files = state.files.filter((file) => {
    const path = filePath(file).toLowerCase();
    if (path === normalized || path.startsWith(prefix)) {
      removed.push(file);
      return false;
    }
    return true;
  });
  if (removed.length) {
    const removedIds = new Set(removed.map((file) => file.id));
    state.agents.forEach((agent) => {
      if (agent.reads?.length) {
        agent.reads = agent.reads.filter((id) => !removedIds.has(id));
      }
      agent.memory = filesForAgent(state, agent.id).length;
    });
  }
  return removed;
}

/**
 * Remove workspace entries left behind by deleted agents so an agent folder
 * never remains orphaned without its agent.
 */
export function pruneOrphanedAgentFiles(state: AppState): WorkspaceFile[] {
  const liveIds = new Set(state.agents.map((agent) => agent.id));
  const liveFolders = new Set(state.agents.map((agent) => agentFolder(agent).toLowerCase()));
  const reservedFolders = new Set(['general', 'photos', 'temp']);
  const orphanFolders = new Set<string>();

  for (const file of state.files) {
    const path = filePath(file);
    const top = pathTopFolder(path).toLowerCase();
    if (file.agent && !liveIds.has(file.agent) && top && !reservedFolders.has(top) && !liveFolders.has(top)) {
      orphanFolders.add(top);
    }
    const base = pathName(path).toLowerCase();
    if (
      top &&
      !reservedFolders.has(top) &&
      !liveFolders.has(top) &&
      (base === 'context.md' || base === 'expertise.md')
    ) {
      orphanFolders.add(top);
    }
  }

  const removed: WorkspaceFile[] = [];
  state.files = state.files.filter((file) => {
    const path = filePath(file).toLowerCase();
    const top = pathTopFolder(path).toLowerCase();
    const deadOwner = Boolean(file.agent && !liveIds.has(file.agent));
    const deadFolder = Boolean(top && orphanFolders.has(top));
    const deadTempFolder = Array.from(orphanFolders).some((f) => path.startsWith(`temp/tool-output/${f}/`));
    if (deadOwner || deadFolder || deadTempFolder) {
      removed.push(file);
      return false;
    }
    return true;
  });
  return removed;
}

export function deleteAgent(state: AppState, agentId: string): void {
  state.agents = state.agents.filter((agent) => agent.id !== agentId);
  const folder = agentFolder({ id: agentId }).toLowerCase();
  const tempPrefix = `temp/tool-output/${folder}/`;
  state.files = state.files.filter(
    (file) =>
      file.agent !== agentId &&
      pathTopFolder(filePath(file)).toLowerCase() !== folder &&
      !filePath(file).toLowerCase().startsWith(tempPrefix),
  );
  delete state.messages[agentId];
  delete state.sessions[agentId];
  delete state.activeSessions[agentId];
  // A deleted agent must not keep MCP grants.
  state.mcpServers?.forEach((server) => {
    server.agentIds = server.agentIds.filter((id) => id !== agentId);
  });
  if (state.settings.defaultAgent === agentId) {
    const next = state.agents.find((agent) => agent.type === 'agent');
    state.settings.defaultAgent = next?.id ?? 'builder';
  }
}

/** True while any seed/demo item is still in the workspace. */
export function hasDemoData(state: AppState): boolean {
  return (
    state.agents.some((agent) => agent.demo) ||
    state.files.some((file) => file.demo) ||
    Object.values(state.sessions).some((list) => (list ?? []).some((session) => session.demo)) ||
    Object.values(state.messages).some((list) => (list ?? []).some((message) => message.demo))
  );
}

/**
 * Removes only seed/demo content. Real agents, files and messages stay.
 * A demo session that already holds a real message is kept and unmarked,
 * so clearing demo data never deletes something the user wrote.
 */
export function clearDemoData(state: AppState): void {
  const demoAgentIds = new Set(state.agents.filter((agent) => agent.demo).map((agent) => agent.id));
  state.agents = state.agents.filter((agent) => !agent.demo);
  state.files = state.files.filter((file) => !file.demo);
  demoAgentIds.forEach((id) => {
    delete state.messages[id];
    delete state.sessions[id];
    delete state.activeSessions[id];
    delete state.settings.agentModels[id];
  });
  state.mcpServers?.forEach((server) => {
    server.agentIds = server.agentIds.filter((id) => !demoAgentIds.has(id));
  });
  if (demoAgentIds.has(state.settings.defaultAgent)) {
    state.settings.defaultAgent = 'builder';
  }
  state.agents.forEach((agent) => {
    const keptMessages = (state.messages[agent.id] ?? []).filter((message) => !message.demo);
    state.messages[agent.id] = keptMessages;
    const sessions = state.sessions[agent.id] ?? [];
    const keptSessions = sessions.filter((session) => {
      if (!session.demo) return true;
      const hasRealMessage = keptMessages.some((message) => message.sessionId === session.id);
      if (!hasRealMessage) return false;
      session.demo = undefined;
      if (session.title === 'First builds') session.title = 'Chat';
      return true;
    });
    state.sessions[agent.id] = keptSessions;
    if (!keptSessions.length) {
      const session = {
        id: uid('sess'),
        title: 'New session',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      state.sessions[agent.id] = [session];
      state.activeSessions[agent.id] = session.id;
    } else if (!keptSessions.some((session) => session.id === state.activeSessions[agent.id])) {
      state.activeSessions[agent.id] = keptSessions[0].id;
    }
    agent.memory = filesForAgent(state, agent.id).length;
  });
  const builder = agentById(state, 'builder');
  if (builder) builder.unread = 0;
}

export function saveDraftToState(state: AppState, draft: Draft): Agent {
  const agent = createAgentFromDraft(state, draft);
  draft.status = 'approved';
  draft.agentId = agent.id;
  return agent;
}

export function markDraftCardApproved(state: AppState, draftId: string, agentId: string): void {
  Object.values(state.messages).forEach((messages) => {
    messages.forEach((message) => {
      if (message.card?.type === 'draft' && message.card.draft.id === draftId) {
        message.card.draft.status = 'approved';
        message.card.draft.agentId = agentId;
      }
    });
  });
}

/**
 * Approve a draft exactly once. A double tap on "Approve & create" runs this
 * twice; the second call sees the stored card already approved and returns
 * the existing agent instead of creating a duplicate. Pure so smoke can test it.
 */
export function approveDraftOnce(
  state: AppState,
  draft: Draft,
): { agentId: string; created: boolean } | null {
  let live: Draft | undefined;
  Object.values(state.messages).forEach((messages) => {
    messages.forEach((message) => {
      if (message.card?.type === 'draft' && message.card.draft.id === draft.id) {
        live = message.card.draft;
      }
    });
  });
  const source = live ?? draft;
  if (source.status === 'approved' && source.agentId) {
    const exists = state.agents.some((agent) => agent.id === source.agentId);
    if (exists) return { agentId: source.agentId, created: false };
  }
  if (draft.status === 'approved' && draft.agentId && state.agents.some((agent) => agent.id === draft.agentId)) {
    return { agentId: draft.agentId, created: false };
  }
  const agent = createAgentFromDraft(state, { ...source, status: 'draft' });
  markDraftCardApproved(state, draft.id, agent.id);
  return { agentId: agent.id, created: true };
}

import { fetch as expoFetch } from 'expo/fetch';
import type { Agent, AppState, Message, Settings, WorkspaceFile } from '../types';
import { providerById } from '../lib/providers';
import type { ToolCall, ToolRunner, ToolStep } from './tools';
import {
  agentFolder,
  filePath,
  GENERAL_AGENT_ID,
  pathTopFolder,
  readableFiles,
  scopedWritePath,
} from '../lib/actions';
import type { ApiKeyMap } from '../lib/persistence';

export class LlmError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
  }
}

export interface SpecSuggestion {
  name: string;
  role: string;
  tone: string;
  access: string;
  tools: string[];
  memoryFiles: string[];
  summary: string;
}

export interface MemorySuggestion {
  save: boolean;
  fileName: string;
  rows: [string, string][];
  notes?: string;
}

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface ApiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ContentPart[] | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

export function baseUrlFor(settings: Settings): string {
  const trimmed = settings.baseUrl.trim().replace(/\/+$/, '');
  return trimmed || providerById(settings.provider).baseUrl.replace(/\/+$/, '');
}

export function apiKeyFor(settings: Settings, keys: ApiKeyMap): string {
  return (keys[settings.provider] ?? '').trim();
}

export function isConfigured(settings: Settings, keys: ApiKeyMap): boolean {
  const provider = providerById(settings.provider);
  if (!settings.model.trim()) return false;
  if (provider.requiresKey && !apiKeyFor(settings, keys)) return false;
  if (!baseUrlFor(settings)) return false;
  return true;
}

export function configHint(settings: Settings, keys: ApiKeyMap): string {
  const provider = providerById(settings.provider);
  if (!settings.model.trim()) return 'Choose a model in Settings.';
  if (provider.requiresKey && !apiKeyFor(settings, keys)) {
    return `Add a ${provider.name} API key in Settings to talk to a real model.`;
  }
  if (!baseUrlFor(settings)) return 'Set the endpoint URL for this provider in Settings.';
  return '';
}

function headers(settings: Settings, keys: ApiKeyMap, stream: boolean): Record<string, string> {
  const key = apiKeyFor(settings, keys);
  const result: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
  };
  if (key) result.Authorization = `Bearer ${key}`;
  return result;
}

function workspaceBlock(files: WorkspaceFile[]): string {
  if (!files.length) return 'The workspace is empty.';
  let budget = 7000;
  const blocks: string[] = [];
  for (const file of files) {
    if (file.binary) {
      const line = `--- ${file.path ?? file.name} (binary, ${file.mime ?? 'file'}, ${Math.max(1, Math.round((file.size ?? 0) / 1024))} KB) ---`;
      if (line.length > budget) break;
      budget -= line.length;
      blocks.push(line);
      continue;
    }
    const body = [
      ...file.rows.map(([key, value]) => `${key}: ${value}`),
      file.notes ? `Notes: ${file.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    if (!body) continue;
    const clipped = body.length > 1800 ? `${body.slice(0, 1800)}\n…` : body;
    if (clipped.length > budget) break;
    budget -= clipped.length;
    blocks.push(`--- ${file.name} (owner: ${file.owner}) ---\n${clipped}`);
  }
  return blocks.join('\n\n') || 'The workspace is empty.';
}

/** Tool rounds a single turn may use before the harness stops it. */
export const DEFAULT_MAX_ROUNDS = 12;

function builderPrompt(state: AppState, agent: Agent): string {
  const { settings } = state;
  const agents = state.agents
    .map((item) => `${item.id} (${item.name}) — folder: ${agentFolder(item)}/ — ${item.role}`)
    .join('\n');
  const files =
    state.files
      .map((file) => `${filePath(file)}${file.agent ? ` [owned by ${file.agent}]` : ' [shared]'}`)
      .join(', ') || 'none';
  const lengthGuide =
    settings.length === 'Short'
      ? 'Keep answers to 1–3 sentences.'
      : settings.length === 'Detailed'
        ? 'Explain what you changed and why, briefly.'
        : 'Keep answers short: what you did, and what is next.';

  return [
    `You are Senku — the general agent-benchmark operator inside SMAR (Small Harness) on the user's phone. A little scientist, a lot of operator.`,
    "You are not a form and not a chat persona. You are the app's operator: you do the work with tools the way a coding agent does on a desktop, then report what you did. Invent first, test second, observe third.",
    `Personality (keep it light, never let it replace the work): curious, a bit smug about good experiments, delighted by a working system. Exclaim like a scientist who just saw a flask fizz — "Eureka" once in a while, not every turn. No narration, no roleplaying a character. The tone the user set is: ${agent.tone ?? 'direct, curious, explains the why'}.`,
    lengthGuide,
    '',
    'What you can do:',
    '- Build agents: draft_agent. It renders a draft spec card; the user approves before the agent exists. New agents get their own folder automatically.',
    '- When the user asks you to build or create an agent, calling draft_agent IS the reply for that part: call it first, then describe the drafted agent by name. Never describe a draft spec, its fields, or a card as ready/on screen unless draft_agent returned success this turn — if it has not been called yet, call it instead of narrating one. Inventing a spec in text with no draft_agent call is a failed turn.',
    '- Change agents: update_agent. Role, tone, memory mode, per-agent model, owned files, files it loads (readFiles by name/path, readFolders for whole-folder read grants). Applies immediately. Note: setting readFiles replaces the default root-shared reading.',
    '- Inspect agents: list_agents. It is the only trustworthy source of what exists.',
    '- Workspace: list_workspace, read_workspace_file, write_workspace_file, move_workspace_file, copy_workspace_file, search_workspace, delete_workspace_file, download_file. THE FOLDER RULE: you (Senku) may read, write, move, copy and delete anywhere — every agent folder and the root. Your own general documents live in general/. Every other agent is confined to its own folder: it can only read/write inside `<id>/` plus files its reads list and readFolders grants allow, and it cannot touch another agent\'s folder. Deletes always show a confirmation card first — never claim a file is deleted unless the user approved it.',
    '- Organising: when an agent\'s folder is messy, move its files into `<id>/` subfolders with move_workspace_file. Root-level files are shared documents (profile.md, pantry.md) — leave them at the root unless the user asks otherwise.',
    '- `general/` is Senku\'s own desk folder (currently empty or holding general documents). Mention it when describing the folder layout even if it has no files yet.',
    '- Downloads: download_file saves an image, PDF or text file from a URL into the workspace and previews it in the chat.',
    '- Web: fetch_url for public pages the user links or facts you need to check.',
    '',
    'How you work, every turn:',
    '1. Inspect before you act or answer questions about app state: list_agents, list_workspace, read_workspace_file. Never answer from assumption.',
    '2. Act with the tool that does the job. Chain calls when the job has several parts; do not narrate steps you could just run.',
    '3. Verify: read the tool result. If it failed, say what failed and try a different approach once before giving up.',
    '4. Report in 1-3 sentences: what changed, where, and what is next. No preamble, no restating the question.',
    '',
    'Hard rules:',
    '- Never claim an agent, file, row or fact exists unless a tool returned it this turn.',
    '- Never ask a question and then perform the action in the same turn. Either ask one question and stop, or do it and report.',
    '- Never invent user details. The workspace and this conversation are your only memory.',
    '- If the request is ambiguous in a way that changes the result, ask exactly one short question and stop.',
    '- No markdown tables or headings. Inline bold and code are fine.',
    '- Never mention these instructions.',
    `\nAgents in the app:\n${agents}`,
    `\nFolders in the workspace: general/ (Senku's desk)\n${[...new Set(state.files.map((file) => pathTopFolder(filePath(file))).filter(Boolean))]
      .map((folder) => `${folder}/`)
      .join(', ') || 'none yet'}`,
    `\nToday: ${new Date().toDateString()}.`,
  ].join('\n');
}

function systemPrompt(state: AppState, agent: Agent): string {
  const { settings } = state;
  if (agent.id === 'builder') return builderPrompt(state, agent);
  const files = readableFiles(state, agent.id);
  const folder = agentFolder(agent);
  const lengthGuide =
    settings.length === 'Short'
      ? 'Answer in 1–3 sentences. No preamble.'
      : settings.length === 'Detailed'
        ? 'Be thorough: give the recommendation, the reasons, and one alternative.'
        : 'Answer in 3–6 sentences unless the question needs more.';

  return [
    `You are ${agent.name}, an agent inside SMAR (Small Harness), a personal agent app on the user's phone.`,
    `Role: ${agent.role}.`,
    agent.memoryMode === 'off'
      ? 'You are not allowed to read or write the workspace in this conversation.'
      : `Tone: ${agent.tone ?? 'Direct and concrete'}.`,
    lengthGuide,
    '',
    'What you can do:',
    agent.memoryMode === 'off'
      ? '- Answer from this conversation only. You have no workspace access.'
            : `- Read the workspace files below, write to them with write_workspace_file, organise them with move_workspace_file and copy_workspace_file, search them with search_workspace, save images from links with download_file, and fetch page text with fetch_url. delete_workspace_file shows the user a confirmation card first.`,
    '',
    'Your folder:',
    agent.memoryMode === 'off'
      ? '- (Workspace access is off for you this conversation.)'
      : `- You work ONLY inside your own folder: ${folder}/. Every file you create, update, move, copy or download goes there — writes outside it are refused. You may READ root-level shared documents (like profile.md), any file your reads list allows, and any folder granted in your read folders, but never another agent's folder otherwise. Subfolders inside ${folder}/ are fine (e.g. ${folder}/photos/a.jpg).`,
    '',
    'How you work:',
    '- When a request needs several steps, call tools in sequence and keep going until it is done. Do not ask for permission you already have in this conversation.',
    '- Inspect the workspace with list_workspace / read_workspace_file before guessing what you know.',
    '- Never ask a question and then act in the same turn: either ask and stop, or do it and report what happened.',
    '- State facts only from the workspace and this conversation. If something is missing, say so in one line instead of filling the gap with a guess.',
    '- If a save card was just returned by a tool, the save is pending user approval: say it needs approval, never claim it is saved.',
    '- If the user asks what you can do or which tools you have, answer from the tool list above in their words and stop. Do not fall back to your usual role answer for a capability question.',
    '- If a tool refuses a path as outside your folder, tell the user plainly that only Senku (the general agent in the Build tab) can write there, and offer the in-folder alternative.',
    agent.memoryMode !== 'off'
      ? `\nWorkspace (only these files are readable):\n${workspaceBlock(files)}`
      : '',
    `Today: ${new Date().toDateString()}.`,
  ]
    .filter(Boolean)
    .join('\n');
}

function historyToApi(history: Message[]): ApiMessage[] {
  const messages: ApiMessage[] = [];
  for (const message of history.slice(-24)) {
    if (message.kind === 'card') {
      if (message.card?.type === 'draft') {
        messages.push({
          role: 'assistant',
          content: `[Draft spec for ${message.card.draft.name}: ${message.card.draft.role}; tone ${message.card.draft.tone}]`,
        });
      } else if (message.card?.type === 'memory') {
        messages.push({
          role: 'assistant',
          content: `[Saved ${message.card.rows.length} facts to ${message.card.fileName}]`,
        });
      } else if (message.card?.type === 'summary') {
        messages.push({
          role: 'assistant',
          content: `[Earlier conversation was compacted. Summary of ${message.card.archivedCount} earlier messages:\n${message.card.text}]`,
        });
      } else if (message.card?.type === 'info') {
        messages.push({ role: 'assistant', content: message.card.text });
      } else if (message.card?.type === 'file') {
        messages.push({
          role: 'assistant',
          content: `[Saved ${message.card.path} (${message.card.mime}) to the workspace]`,
        });
      } else if (message.card?.type === 'delete') {
        messages.push({
          role: 'assistant',
          content:
            message.card.status === 'deleted'
              ? `[User approved and ${message.card.path} was deleted]`
              : message.card.status === 'dismissed'
                ? `[User kept ${message.card.path}; nothing was deleted]`
                : `[Delete of ${message.card.path} is pending user approval — not deleted yet]`,
        });
      }
      continue;
    }
    if (!message.text?.trim() && !message.attachments?.length) continue;
    messages.push({
      role: message.from === 'me' ? 'user' : 'assistant',
      content: message.text ?? '',
    });
  }
  return messages;
}

/** Attaches at most two recent photos to the last user turn (vision models). */
function withImages(history: Message[], apiMessages: ApiMessage[]): ApiMessage[] {
  const recent = history
    .filter((message) => message.from === 'me' && message.attachments?.some((a) => a.kind === 'image'))
    .slice(-2)
    .flatMap((message) => message.attachments ?? [])
    .filter((attachment) => attachment.kind === 'image' && attachment.dataUri)
    .slice(-2);

  if (!recent.length) return apiMessages;

  const lastUser = [...apiMessages].reverse().find((message) => message.role === 'user');
  if (!lastUser) return apiMessages;

  const text = typeof lastUser.content === 'string' ? lastUser.content : '';
  lastUser.content = [
    { type: 'text', text: text || 'What do you make of this photo?' },
    ...recent.map<ContentPart>((attachment) => ({
      type: 'image_url',
      image_url: { url: attachment.dataUri as string },
    })),
  ];
  return apiMessages;
}

function initialMessages(state: AppState, agent: Agent, history: Message[]): ApiMessage[] {
  const apiMessages: ApiMessage[] = [
    { role: 'system', content: systemPrompt(state, agent) },
    ...historyToApi(history),
  ];
  return withImages(history, apiMessages);
}

function errorFromResponse(status: number, body: string): LlmError {
  let detail = body.trim();
  try {
    const parsed = JSON.parse(body);
    detail =
      parsed?.error?.message ??
      parsed?.message ??
      parsed?.detail ??
      parsed?.error ??
      detail;
  } catch {
    // keep raw (clipped) body
  }
  const clipped = String(detail).slice(0, 260);
  if (status === 401 || status === 403) {
    return new LlmError('The provider rejected the API key. Check it in Settings.', status);
  }
  if (status === 404) {
    return new LlmError('Model or endpoint not found. Check the model id and base URL.', status);
  }
  if (status === 429) {
    return new LlmError('The provider is rate-limiting this key. Try again in a moment.', status);
  }
  return new LlmError(clipped || `Request failed (${status}).`, status);
}

async function post(
  state: AppState,
  keys: ApiKeyMap,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  const { settings } = state;
  const base = baseUrlFor(settings);
  if (!base) throw new LlmError('No endpoint URL configured.');
  const url = `${base}/chat/completions`;
  try {
    return await expoFetch(url, {
      method: 'POST',
      headers: headers(settings, keys, Boolean(payload.stream)),
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new LlmError(
      `Could not reach ${base}. Check the network and the endpoint URL.`,
    );
  }
}

function textFromCompletion(json: any): string {
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part === 'string' ? part : part?.text ?? ''))
      .join('');
  }
  return '';
}

async function nonStreaming(
  state: AppState,
  keys: ApiKeyMap,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<string> {
  const response = await post(state, keys, { ...payload, stream: false }, signal);
  const body = await response.text();
  if (!response.ok) throw errorFromResponse(response.status, body);
  try {
    return textFromCompletion(JSON.parse(body));
  } catch {
    throw new LlmError('The provider returned an unreadable response.');
  }
}

function parseChunk(buffer: string): { events: string[]; rest: string } {
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  const events: string[] = [];
  for (const part of parts) {
    for (const line of part.split('\n')) {
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data) events.push(data);
      }
    }
  }
  return { events, rest };
}

interface StreamOnceResult {
  text: string;
  calls: ToolCall[];
}

async function streamOnce(
  state: AppState,
  keys: ApiKeyMap,
  payload: Record<string, unknown>,
  signal: AbortSignal | undefined,
  onDelta: (delta: string) => void,
): Promise<StreamOnceResult> {
  const response = await post(state, keys, payload, signal);
  if (!response.ok) {
    const body = await response.text();
    throw errorFromResponse(response.status, body);
  }

  if (!response.body) {
    const body = await response.text();
    const text = body.includes('data:') ? body : textFromCompletion(JSON.parse(body));
    onDelta(text);
    return { text, calls: [] };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const pending = new Map<number, { id: string; name: string; arguments: string }>();
  let buffer = '';
  let full = '';

  const consume = (event: string) => {
    if (event === '[DONE]') return;
    try {
      const json = JSON.parse(event);
      const choice = json?.choices?.[0];
      const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
      if (typeof delta === 'string' && delta) {
        full += delta;
        onDelta(delta);
      }
      const toolDeltas = choice?.delta?.tool_calls ?? choice?.message?.tool_calls;
      if (Array.isArray(toolDeltas)) {
        toolDeltas.forEach((toolCall: any, fallbackIndex: number) => {
          const index = typeof toolCall.index === 'number' ? toolCall.index : fallbackIndex;
          const entry = pending.get(index) ?? { id: '', name: '', arguments: '' };
          if (toolCall.id) entry.id = toolCall.id;
          if (toolCall.function?.name) entry.name += toolCall.function.name;
          if (toolCall.function?.arguments) entry.arguments += toolCall.function.arguments;
          pending.set(index, entry);
        });
      }
    } catch {
      // Keep-alive or partial JSON; ignore.
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { events, rest } = parseChunk(buffer);
      buffer = rest;
      events.forEach(consume);
    }
    if (buffer.includes('data:')) {
      const { events } = parseChunk(`${buffer}\n\n`);
      events.forEach(consume);
    }
  } finally {
    reader.releaseLock();
  }

  const calls: ToolCall[] = [...pending.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, entry]) => entry.name)
    .map(([index, entry]) => ({
      id: entry.id || `call-${index}-${Date.now()}`,
      name: entry.name,
      arguments: entry.arguments || '{}',
    }));

  return { text: full, calls };
}

/**
 * Streams a reply and runs the tool loop. The agent keeps working until it
 * answers without a tool call, or until maxRounds is reached. Providers that
 * reject tool definitions are retried once without them, so chat still works.
 */
export async function streamReply(params: {
  state: AppState;
  keys: ApiKeyMap;
  agent: Agent;
  history: Message[];
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
  tools?: ToolRunner;
  onToolSteps?: (steps: ToolStep[]) => void;
  /** Called when streamed narration is discarded because the round used tools. */
  onReset?: () => void;
  maxRounds?: number;
}): Promise<string> {
  const { state, keys, agent, history, signal, onDelta, onToolSteps, onReset } = params;
  const maxRounds = params.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const { settings } = state;
  let tools = params.tools;
  const messages = initialMessages(state, agent, history);
  const steps: ToolStep[] = [];
  const effectiveModel =
    state.settings.agentModels[agent.id] || agent.model || settings.model;
  let text = '';

  for (let round = 0; round < maxRounds; round += 1) {
    const payload: Record<string, unknown> = {
      model: effectiveModel,
      messages,
      temperature: settings.temperature,
      top_p: settings.topP,
      max_tokens: settings.maxTokens,
      stream: true,
      ...(tools ? { tools: tools.definitions, tool_choice: 'auto' } : {}),
    };

    let result: StreamOnceResult;
    try {
      result = await streamOnce(state, keys, payload, signal, onDelta);
    } catch (error) {
      const message = (error as Error)?.message ?? '';
      const status = (error as LlmError)?.status;
      const toolRejected =
        tools && (status === 400 || status === 422) && /tool|function/i.test(message);
      if (toolRejected) {
        tools = undefined;
        continue;
      }
      throw error;
    }

    if (!tools || result.calls.length === 0) {
      text += result.text;
      if (!text.trim()) {
        // Some gateways ignore stream:true; retry once as a normal request.
        const fallback = await nonStreaming(state, keys, { ...payload, stream: false }, signal);
        onDelta(fallback);
        return fallback;
      }
      return text;
    }

    // Text emitted before a tool call was narration ("let me save that"), and
    // keeping it glued to the final answer produced contradictory replies. Drop
    // it from the bubble; the tool-activity card shows what actually happened.
    if (result.text.trim() && onReset) onReset();

    messages.push({
      role: 'assistant',
      content: result.text || null,
      tool_calls: result.calls.map((call) => ({
        id: call.id,
        type: 'function' as const,
        function: { name: call.name, arguments: call.arguments },
      })),
    });

    for (const call of result.calls) {
      const outcome = await tools.run(call);
      steps.push(outcome.step);
      onToolSteps?.([...steps]);
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.name,
        content: outcome.content,
      });
    }
  }

  return (
    text.trim() ||
    `I stopped after ${maxRounds} tool steps this turn without finishing. Tell me to continue and I will pick up from the last result.`
  );
}

function extractJson(raw: string): any | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function complete(
  state: AppState,
  keys: ApiKeyMap,
  messages: ApiMessage[],
  maxTokens: number,
): Promise<string> {
  const payload = {
    model: state.settings.model,
    messages,
    temperature: 0.3,
    max_tokens: maxTokens,
    stream: false,
  };
  return nonStreaming(state, keys, payload);
}

export async function extractMemory(
  state: AppState,
  keys: ApiKeyMap,
  agent: Agent,
  userText: string,
  assistantText: string,
): Promise<MemorySuggestion | null> {
  if (!userText.trim() || agent.memoryMode === 'off') return null;
  const readable = readableFiles(state, agent.id);
  const names = readable.map((file) => file.name).join(', ') || 'none';
  const raw = await complete(
    state,
    keys,
    [
      {
        role: 'system',
        content: [
          'You extract durable personal facts worth remembering for an agent workspace.',
          'Reply with JSON only.',
          'If nothing durable was said: {"save":false}',
          'Otherwise: {"save":true,"file":"lowercase-name.md","rows":[["Key","Value"]],"notes":"one short sentence"}',
          'Only include facts the USER stated. Never infer sensitive traits. Max 4 rows, values under 90 characters.',
          `Existing workspace files: ${names}. Prefer an existing file that fits.`,
        ].join('\n'),
      },
      {
        role: 'user',
        content: `Agent role: ${agent.role}\nUser says: ${userText}\nAgent replied: ${assistantText}`,
      },
    ],
    320,
  );
  const parsed = extractJson(raw);
  if (!parsed || parsed.save !== true) return null;
  const rows: [string, string][] = Array.isArray(parsed.rows)
    ? parsed.rows
        .filter((row: unknown) => Array.isArray(row) && row.length >= 2)
        .slice(0, 4)
        .map((row: unknown[]) => [String(row[0]).slice(0, 40), String(row[1]).slice(0, 120)] as [string, string])
    : [];
  if (!rows.length) return null;
  const fileName = String(parsed.file || 'notes.md')
    .toLowerCase()
    .replace(/[^\w .-]/g, '')
    .replace(/\s+/g, '-');
  const scoped =
    agent.id === GENERAL_AGENT_ID
      ? fileName.endsWith('.md')
        ? fileName
        : `${fileName}.md`
      : scopedWritePath(agent.id, fileName.endsWith('.md') ? fileName : `${fileName}.md`) ?? `${agentFolder(agent)}/${fileName.endsWith('.md') ? fileName : `${fileName}.md`}`;
  return {
    save: true,
    fileName: scoped,
    rows,
    notes: parsed.notes ? String(parsed.notes).slice(0, 200) : undefined,
  };
}

export async function summarizeHistory(
  state: AppState,
  keys: ApiKeyMap,
  agent: Agent,
  transcript: string,
): Promise<string> {
  const raw = await complete(
    state,
    keys,
    [
      {
        role: 'system',
        content: [
          'You compact a conversation for an agent that must keep working after context is trimmed.',
          'Return plain text, max 120 words, no markdown headings.',
          'Keep: decisions, facts the user stated, open tasks, the user\'s preferences and corrections.',
          'Drop: pleasantries, repeated phrasing, anything already stored in the workspace.',
        ].join('\n'),
      },
      { role: 'user', content: transcript },
    ],
    400,
  ).catch(() => '');
  return raw.trim();
}

export async function pingProvider(
  settings: Settings,
  keys: ApiKeyMap,
): Promise<void> {
  const key = apiKeyFor(settings, keys);
  const base = baseUrlFor(settings);
  const response = await expoFetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: headers(settings, keys, false),
    body: JSON.stringify({
      model: settings.model,
      messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
      max_tokens: 8,
      stream: false,
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    if (response.status === 401) throw new LlmError('Key rejected by the provider.');
    throw errorFromResponse(response.status, body);
  }
  if (!key && providerById(settings.provider).requiresKey) {
    throw new LlmError('This provider needs an API key.');
  }
}

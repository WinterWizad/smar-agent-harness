/**
 * Whitebox flight recorder for end-to-end SMAR turn inspection.
 *
 * Captures the exact built prompt, advertised tool names, per-round model
 * reasoning/chain-of-thought, raw tool call arguments & outputs, verification
 * gate decisions, and final outcome into a bounded JSONL ring buffer so
 * testers and developers can diagnose harness weaknesses.
 */

export const WHITEBOX_MAX_TURNS = 50;
export const WHITEBOX_MAX_BYTES = 8 * 1024 * 1024;
export const WHITEBOX_FILENAME = 'smar-whitebox-traces.jsonl';

export interface WhiteboxToolCallRecord {
  id: string;
  name: string;
  rawArgs: string;
  parsedArgs?: unknown;
}

export interface WhiteboxToolResultRecord {
  id: string;
  name: string;
  ok: boolean;
  durationMs: number;
  rawOutput: string;
  truncated?: boolean;
}

export interface WhiteboxRoundRecord {
  roundIndex: number;
  durationMs: number;
  finishReason?: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  reasoningText?: string;
  hasReasoningDetails?: boolean;
  hasReasoningOpaque?: boolean;
  assistantText: string;
  toolCalls: WhiteboxToolCallRecord[];
  toolResults: WhiteboxToolResultRecord[];
}

export interface WhiteboxPromptSnapshot {
  systemPrompt: string;
  messages: Array<{ role: string; content: string; name?: string; toolCallId?: string }>;
  toolNames: string[];
  estimatedRequestTokens?: number;
  reasoningMode?: string;
  effectiveReasoningMode?: string;
  tokenBudget?: number;
  idleTimeoutMs?: number;
}

export interface WhiteboxVerificationRecord {
  triggered: boolean;
  reason?: string;
  expectVisual?: boolean;
  criteria?: string[];
  attempts?: Array<{
    attempt: number;
    passed: boolean;
    feedback?: string;
    repaired?: boolean;
  }>;
  finalVerdict?: 'pass' | 'repaired' | 'exhausted' | 'skipped' | 'error';
  totalDurationMs?: number;
}

export interface WhiteboxTurnRecord {
  turnId: string;
  timestamp: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  provider: string;
  model: string;
  mode: string;
  userText: string;
  promptSnapshot?: WhiteboxPromptSnapshot;
  rounds: WhiteboxRoundRecord[];
  verification?: WhiteboxVerificationRecord;
  finalOutcome: {
    status: 'done' | 'stopped' | 'failed';
    replyText: string;
    error?: string;
    totalDurationMs: number;
  };
}

export interface WhiteboxStoreAdapter {
  readText: () => Promise<string>;
  writeText: (text: string) => Promise<void>;
  remove: () => Promise<void>;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._\-+/=]{12,}/gi, 'Bearer [redacted-secret]'],
  [/\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[redacted-key]'],
  [/("(?:api[_-]?key|authorization|token|secret|password)"\s*:\s*)"[^"]*"/gi, '$1"[redacted-secret]"'],
];

/** Scrub accidental credentials or bearer tokens while keeping prompt/tool text intact. */
export function redactWhiteboxSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Deep-scrub string fields inside a WhiteboxTurnRecord before persistence. */
export function sanitizeWhiteboxTurn(turn: WhiteboxTurnRecord): WhiteboxTurnRecord {
  const scrub = (value: unknown): unknown => {
    if (typeof value === 'string') return redactWhiteboxSecrets(value);
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === 'object') {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        copy[k] = scrub(v);
      }
      return copy;
    }
    return value;
  };
  return scrub(turn) as WhiteboxTurnRecord;
}

/** Trim JSONL lines to the last `maxTurns` and at most `maxBytes` UTF-16/ASCII chars. */
export function trimWhiteboxLines(
  lines: string[],
  maxTurns = WHITEBOX_MAX_TURNS,
  maxBytes = WHITEBOX_MAX_BYTES,
): string[] {
  const bounded = lines.length > maxTurns ? lines.slice(lines.length - maxTurns) : [...lines];
  let total = bounded.reduce((sum, line) => sum + line.length + 1, 0);
  while (bounded.length > 1 && total > maxBytes) {
    const removed = bounded.shift()!;
    total -= removed.length + 1;
  }
  if (bounded.length === 1 && total > maxBytes) {
    return [bounded[0].slice(0, maxBytes)];
  }
  return bounded;
}

export function createMemoryWhiteboxStore(initial = ''): WhiteboxStoreAdapter {
  let data = initial;
  return {
    readText: async () => data,
    writeText: async (text: string) => {
      data = text;
    },
    remove: async () => {
      data = '';
    },
  };
}

function getNativeWhiteboxStore(): WhiteboxStoreAdapter {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
    const dir = fs.documentDirectory;
    if (!dir) return createMemoryWhiteboxStore();
    const path = `${dir}${WHITEBOX_FILENAME}`;
    return {
      readText: async () => {
        const info = await fs.getInfoAsync(path);
        if (!info.exists) return '';
        return await fs.readAsStringAsync(path, { encoding: fs.EncodingType.UTF8 });
      },
      writeText: async (text: string) => {
        await fs.writeAsStringAsync(path, text, { encoding: fs.EncodingType.UTF8 });
      },
      remove: async () => {
        const info = await fs.getInfoAsync(path);
        if (info.exists) await fs.deleteAsync(path, { idempotent: true });
      },
    };
  } catch {
    return createMemoryWhiteboxStore();
  }
}

let defaultStore: WhiteboxStoreAdapter | null = null;
function resolveStore(adapter?: WhiteboxStoreAdapter): WhiteboxStoreAdapter {
  if (adapter) return adapter;
  if (!defaultStore) defaultStore = getNativeWhiteboxStore();
  return defaultStore;
}

export async function appendWhiteboxTurn(
  turn: WhiteboxTurnRecord,
  adapter?: WhiteboxStoreAdapter,
): Promise<void> {
  const store = resolveStore(adapter);
  const safe = sanitizeWhiteboxTurn(turn);
  const serialized = JSON.stringify(safe);
  const existing = await store.readText();
  const lines = existing
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  lines.push(serialized);
  const trimmed = trimWhiteboxLines(lines);
  await store.writeText(trimmed.join('\n') + '\n');
}

export async function readWhiteboxTurns(adapter?: WhiteboxStoreAdapter): Promise<WhiteboxTurnRecord[]> {
  const store = resolveStore(adapter);
  const raw = await store.readText();
  if (!raw.trim()) return [];
  const turns: WhiteboxTurnRecord[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      turns.push(JSON.parse(trimmed) as WhiteboxTurnRecord);
    } catch {
      // Skip malformed line without breaking export.
    }
  }
  return turns;
}

export async function clearWhiteboxTurns(adapter?: WhiteboxStoreAdapter): Promise<void> {
  const store = resolveStore(adapter);
  await store.remove();
}

export function formatWhiteboxBundle(params: {
  turns: WhiteboxTurnRecord[];
  diagnostics: string;
  auditEntries?: unknown[];
  exportedAt?: number;
}): string {
  return JSON.stringify(
    {
      schema: 'smar-whitebox-v1',
      exportedAt: new Date(params.exportedAt ?? Date.now()).toISOString(),
      turnCount: params.turns.length,
      diagnostics: params.diagnostics,
      auditEntries: params.auditEntries ?? [],
      turns: params.turns,
    },
    null,
    2,
  );
}

import type {
  AcceptanceCheck,
  AppState,
  PlanItem,
  RunProfileId,
  RunStatus,
  TaskRun,
  TaskRunToolEntry,
} from '../types';

export const MAX_PLAN_ITEMS = 12;
export const MAX_HISTORY_RUNS = 20;
export const MAX_ACTIVE_RUNS = 20;
export const DEFAULT_RUN_ELAPSED_MAX_MS = 10 * 60 * 1000;
export const MAX_RUN_CONTINUATIONS = 4;

const TERMINAL_RUN_STATUSES = new Set<RunStatus>(['completed', 'failed', 'cancelled']);

export function isTerminalRunStatus(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

/**
 * Classifies a tool call's side-effect level for the run's toolJournal so resume
 * logic can distinguish safe reads from writes, deletes, or external actions.
 */
export function toolEffectForName(name: string): TaskRunToolEntry['effect'] {
  const lower = (name || '').toLowerCase();
  if (/delete|remove|drop|kill|close/.test(lower)) return 'destructive';
  if (
    /write|append|save|create|update|propose|schedule|reminder|edit|install|download|clipboard/.test(lower)
  ) {
    return 'write';
  }
  if (/fetch|http|browser_|terminal_|mcp__|open_external|run_/.test(lower)) {
    return 'external';
  }
  return 'read';
}

export interface RunProfileSpec {
  id: RunProfileId;
  label: string;
  guidance: string;
  verificationHint: string;
}

const RUN_PROFILES: Record<RunProfileId, RunProfileSpec> = {
  general: {
    id: 'general',
    label: 'General',
    guidance: 'Answer directly for simple questions; create a plan via update_plan only if multiple steps are needed.',
    verificationHint: 'Ensure the final answer directly addresses the request.',
  },
  workspace: {
    id: 'workspace',
    label: 'Workspace',
    guidance: 'Use list_workspace and read_workspace_file before editing; read back written files to verify contents.',
    verificationHint: 'Verify created or updated files exist and match the requested content.',
  },
  shell: {
    id: 'shell',
    label: 'Shell',
    guidance: 'Use terminal_start/terminal_read/terminal_wait inside Linux. Check exit codes and verify generated output files.',
    verificationHint: 'Verify non-zero exit codes are resolved and target outputs exist on disk.',
  },
  browser: {
    id: 'browser',
    label: 'Browser',
    guidance: 'Use browser_open, browser_snapshot, browser_click, browser_type. Pause for user takeover on login, OTP, or payment.',
    verificationHint: 'Confirm the target page state or extracted data via browser_snapshot.',
  },
  research: {
    id: 'research',
    label: 'Research',
    guidance: 'Gather facts with web_search and fetch_url, cross-check sources, and save structured findings if requested.',
    verificationHint: 'Cite only observed sources and tool results.',
  },
  agent_ops: {
    id: 'agent_ops',
    label: 'Agent Ops',
    guidance: 'Inspect existing agents/MCP servers before creating, updating, or deleting them.',
    verificationHint: 'Confirm agent or MCP state reflects the requested change.',
  },
};

export function runProfileSpec(profile: RunProfileId | undefined): RunProfileSpec {
  return RUN_PROFILES[profile ?? 'general'] ?? RUN_PROFILES.general;
}

export function inferRunProfile(
  goal: string,
  caps?: { terminalAccess?: boolean; browserEnabled?: boolean; canManageAgents?: boolean },
): RunProfileId {
  const g = (goal || '').toLowerCase();
  if (!g) return 'general';
  if (
    caps?.terminalAccess &&
    /\b(shell|bash|linux|terminal|command|script|python|node|compile|build|pdf|pdflatex|apt|pip|npm|git|curl|ffmpeg)\b/.test(g)
  ) {
    return 'shell';
  }
  if (
    caps?.browserEnabled &&
    /\b(browser|website|webpage|web page|open https?:|navigate|click|login|sign in|fill form|scrape|screenshot)\b/.test(g)
  ) {
    return 'browser';
  }
  if (
    caps?.canManageAgents &&
    /\b(agent|helper|mcp|server|rename agent|delete agent|create agent|subagent)\b/.test(g)
  ) {
    return 'agent_ops';
  }
  if (/\b(search|look up|research|compare|find online|web|article|news|price|fetch)\b/.test(g)) {
    return 'research';
  }
  if (/\b(file|folder|workspace|note|notes|log|wardrobe|pantry|budget|markdown|\.md|save|write|organize|clean up)\b/.test(g)) {
    return 'workspace';
  }
  return 'general';
}

export function createTaskRun(input: {
  id?: string;
  agentId: string;
  sessionId: string;
  goal: string;
  profile?: RunProfileId;
  roundsMax: number;
  tokensMax?: number;
  elapsedMaxMs?: number;
  now?: number;
}): TaskRun {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? `run-${now}-${Math.random().toString(36).slice(2, 7)}`,
    agentId: input.agentId,
    sessionId: input.sessionId,
    goal: (input.goal || '').trim().slice(0, 400),
    profile: input.profile ?? 'general',
    status: 'running',
    createdAt: now,
    updatedAt: now,
    plan: [],
    checks: [],
    checkpoint: {
      summary: '',
      facts: [],
      artifacts: [],
    },
    budget: {
      roundsUsed: 0,
      roundsMax: Math.max(1, input.roundsMax || 48),
      tokensUsed: 0,
      ...(input.tokensMax ? { tokensMax: input.tokensMax } : {}),
      elapsedMs: 0,
      elapsedMaxMs: input.elapsedMaxMs ?? DEFAULT_RUN_ELAPSED_MAX_MS,
    },
    toolJournal: {},
  };
}

/**
 * Normalizes persisted runs on boot/snapshot load:
 * - Any run left 'running' across a crash/force-stop becomes 'interrupted' with
 *   its checkpoint intact so the user can tap Continue.
 * - Keeps all active/paused runs and up to MAX_HISTORY_RUNS recent finished runs.
 */
export function normalizeRuns(runs: TaskRun[] | undefined): TaskRun[] {
  if (!Array.isArray(runs)) return [];
  const cleaned = runs
    .filter((item): item is TaskRun => Boolean(item && item.id && item.agentId && item.sessionId))
    .map((run) => {
      const status: RunStatus = run.status === 'running' ? 'interrupted' : run.status ?? 'interrupted';
      return {
        ...run,
        goal: typeof run.goal === 'string' ? run.goal : '',
        profile: run.profile ?? 'general',
        status,
        createdAt: typeof run.createdAt === 'number' ? run.createdAt : Date.now(),
        updatedAt: typeof run.updatedAt === 'number' ? run.updatedAt : Date.now(),
        plan: Array.isArray(run.plan) ? run.plan.slice(0, MAX_PLAN_ITEMS) : [],
        checks: Array.isArray(run.checks) ? run.checks : [],
        checkpoint: {
          summary: run.checkpoint?.summary ?? '',
          facts: Array.isArray(run.checkpoint?.facts) ? run.checkpoint.facts : [],
          artifacts: Array.isArray(run.checkpoint?.artifacts) ? run.checkpoint.artifacts : [],
          ...(run.checkpoint?.lastError ? { lastError: run.checkpoint.lastError } : {}),
          ...(run.checkpoint?.nextAction ? { nextAction: run.checkpoint.nextAction } : {}),
        },
        budget: {
          roundsUsed: run.budget?.roundsUsed ?? 0,
          roundsMax: run.budget?.roundsMax ?? 48,
          tokensUsed: run.budget?.tokensUsed ?? 0,
          ...(run.budget?.tokensMax ? { tokensMax: run.budget.tokensMax } : {}),
          elapsedMs: run.budget?.elapsedMs ?? 0,
          elapsedMaxMs: run.budget?.elapsedMaxMs ?? DEFAULT_RUN_ELAPSED_MAX_MS,
        },
        toolJournal: run.toolJournal && typeof run.toolJournal === 'object' ? run.toolJournal : {},
      };
    });

  const active = cleaned.filter((r) => !isTerminalRunStatus(r.status));
  const finished = cleaned
    .filter((r) => isTerminalRunStatus(r.status))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_HISTORY_RUNS);
  return [...active, ...finished].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function upsertRunInState(state: AppState, run: TaskRun): void {
  const list = (state.runs ?? (state.runs = [])).slice();
  const idx = list.findIndex((item) => item.id === run.id);
  const copy = JSON.parse(JSON.stringify(run)) as TaskRun;
  if (idx >= 0) {
    list[idx] = copy;
  } else {
    list.unshift(copy);
  }
  // Do NOT normalize live runs here: a run upserted while still 'running' must
  // stay running in the UI. Only boot/load (normalizeRuns) converts stale runs.
  const running = list.filter((item) => item.status === 'running');
  const otherActive = list
    .filter((item) => item.status !== 'running' && !isTerminalRunStatus(item.status))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(0, MAX_ACTIVE_RUNS - running.length));
  const finished = list
    .filter((item) => isTerminalRunStatus(item.status))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_HISTORY_RUNS);
  state.runs = [...running, ...otherActive, ...finished].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Extends a resumed run's allowance when its previous budget was exhausted. */
export function extendRunBudget(
  run: TaskRun,
  extra: { rounds: number; tokens?: number; elapsedMaxMs?: number },
): void {
  const rounds = Math.max(1, Math.round(extra.rounds || 1));
  if (run.budget.roundsUsed >= run.budget.roundsMax) {
    run.budget.roundsMax = run.budget.roundsUsed + rounds;
  }
  if (run.budget.elapsedMs >= run.budget.elapsedMaxMs) {
    run.budget.elapsedMaxMs = run.budget.elapsedMs + (extra.elapsedMaxMs ?? DEFAULT_RUN_ELAPSED_MAX_MS);
  }
  if (run.budget.tokensMax && run.budget.tokensUsed >= run.budget.tokensMax) {
    run.budget.tokensMax = run.budget.tokensUsed + Math.max(1, extra.tokens ?? 32000);
  }
}

/** Plan items that still block completion (unfinished or failed). */
export function blockingPlanItems(run: TaskRun): PlanItem[] {
  return run.plan.filter(
    (item) => item.status === 'pending' || item.status === 'in_progress' || item.status === 'failed',
  );
}

export function latestSessionRun(
  runs: TaskRun[] | undefined,
  agentId: string,
  sessionId: string,
): TaskRun | undefined {
  if (!runs?.length) return undefined;
  return runs
    .filter((r) => r.agentId === agentId && r.sessionId === sessionId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

export function applyUpdatePlan(
  run: TaskRun,
  input: {
    items?: Array<{ id?: string; title?: string; status?: string; detail?: string }>;
    checkpoint_summary?: string;
    facts?: string[];
    artifacts?: string[];
    next_action?: string;
  },
): { ok: boolean; error?: string; message: string } {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      ok: false,
      error: 'items must be a non-empty array of plan steps.',
      message: 'Failed to update plan: items must be a non-empty array.',
    };
  }
  const validStatuses = new Set<PlanItem['status']>(['pending', 'in_progress', 'done', 'failed', 'skipped']);
  const nextPlan: PlanItem[] = input.items.slice(0, MAX_PLAN_ITEMS).map((item, idx) => {
    const rawStatus = (item.status ?? 'pending') as PlanItem['status'];
    return {
      id: String(item.id ?? idx + 1).trim() || String(idx + 1),
      title: String(item.title ?? `Step ${idx + 1}`).trim().slice(0, 160),
      status: validStatuses.has(rawStatus) ? rawStatus : 'pending',
      ...(item.detail ? { detail: String(item.detail).trim().slice(0, 240) } : {}),
    };
  });
  run.plan = nextPlan;
  if (typeof input.checkpoint_summary === 'string' && input.checkpoint_summary.trim()) {
    run.checkpoint.summary = input.checkpoint_summary.trim().slice(0, 600);
  }
  if (Array.isArray(input.facts)) {
    const merged = new Set([...run.checkpoint.facts, ...input.facts.map((f) => String(f).trim()).filter(Boolean)]);
    run.checkpoint.facts = Array.from(merged).slice(-16);
  }
  if (Array.isArray(input.artifacts)) {
    const merged = new Set([...run.checkpoint.artifacts, ...input.artifacts.map((a) => String(a).trim()).filter(Boolean)]);
    run.checkpoint.artifacts = Array.from(merged).slice(-24);
  }
  if (typeof input.next_action === 'string') {
    run.checkpoint.nextAction = input.next_action.trim().slice(0, 240) || undefined;
  }
  run.updatedAt = Date.now();
  const doneCount = nextPlan.filter((i) => i.status === 'done' || i.status === 'skipped').length;
  return {
    ok: true,
    message: `Plan updated (${doneCount}/${nextPlan.length} done).`,
  };
}

export function applyCompleteTask(
  run: TaskRun,
  input: {
    summary?: string;
    checks?: Array<{ id?: string; description?: string; status?: string; evidence?: string }>;
    artifacts?: string[];
    blocker?: string;
  },
): { ok: boolean; error?: string; completed: boolean; blocked: boolean; message: string } {
  const blocker = typeof input.blocker === 'string' ? input.blocker.trim() : '';
  const validCheckStatuses = new Set<AcceptanceCheck['status']>(['pending', 'passed', 'failed', 'skipped']);
  if (Array.isArray(input.checks)) {
    run.checks = input.checks.slice(0, 12).map((c, idx) => {
      const status = (c.status ?? 'passed') as AcceptanceCheck['status'];
      return {
        id: String(c.id ?? idx + 1),
        description: String(c.description ?? `Check ${idx + 1}`).trim().slice(0, 200),
        status: validCheckStatuses.has(status) ? status : 'passed',
        ...(c.evidence ? { evidence: String(c.evidence).trim().slice(0, 240) } : {}),
      };
    });
  }
  if (Array.isArray(input.artifacts)) {
    const merged = new Set([...run.checkpoint.artifacts, ...input.artifacts.map((a) => String(a).trim()).filter(Boolean)]);
    run.checkpoint.artifacts = Array.from(merged).slice(-24);
  }
  if (typeof input.summary === 'string' && input.summary.trim()) {
    run.checkpoint.summary = input.summary.trim().slice(0, 800);
  }

  if (blocker) {
    run.checkpoint.lastError = blocker.slice(0, 400);
    run.checkpoint.nextAction = 'Answer the blocker or tap Continue once it is resolved.';
    run.status = 'waiting_user';
    run.updatedAt = Date.now();
    return {
      ok: true,
      completed: false,
      blocked: true,
      message: `Task paused on blocker: ${blocker}`,
    };
  }

  const unfinished = blockingPlanItems(run);
  if (unfinished.length > 0) {
    const names = unfinished.map((item) => `[${item.id}] ${item.title} (${item.status})`).join(', ');
    return {
      ok: false,
      completed: false,
      blocked: false,
      error: `Cannot complete task while plan items remain unfinished or failed: ${names}. Finish them or mark them done/skipped via update_plan first.`,
      message: `Cannot complete task: unfinished plan items (${names}).`,
    };
  }

  const failedChecks = run.checks.filter((c) => c.status === 'failed');
  if (failedChecks.length > 0) {
    const names = failedChecks.map((c) => c.description).join(', ');
    return {
      ok: false,
      completed: false,
      blocked: false,
      error: `Cannot complete task with failed acceptance checks: ${names}. Resolve them first or report a blocker.`,
      message: `Cannot complete task: failed checks (${names}).`,
    };
  }

  run.status = 'completed';
  run.checkpoint.nextAction = undefined;
  run.checkpoint.lastError = undefined;
  run.updatedAt = Date.now();
  return {
    ok: true,
    completed: true,
    blocked: false,
    message: `Task completed${run.checkpoint.summary ? `: ${run.checkpoint.summary}` : '.'}`,
  };
}

export function setRunPending(
  run: TaskRun,
  pending: NonNullable<TaskRun['pending']>,
): void {
  run.pending = pending;
  run.status = pending.kind === 'approval' ? 'waiting_approval' : 'waiting_user';
  run.updatedAt = Date.now();
}

export function clearRunPending(run: TaskRun): void {
  run.pending = undefined;
  if (run.status === 'waiting_approval' || run.status === 'waiting_user') {
    run.status = 'interrupted';
  }
  run.updatedAt = Date.now();
}

export function recordToolStart(run: TaskRun, call: { id: string; name: string }): void {
  run.toolJournal[call.id] = {
    name: call.name,
    status: 'started',
    effect: toolEffectForName(call.name),
  };
  run.updatedAt = Date.now();
}

export function recordToolEnd(
  run: TaskRun,
  call: { id: string; name: string; arguments?: string },
  ok: boolean,
  summary: string,
): void {
  run.toolJournal[call.id] = {
    name: call.name,
    status: ok ? 'done' : 'failed',
    effect: toolEffectForName(call.name),
    resultSummary: summary.slice(0, 240),
  };
  if (ok && /write_workspace_file|append_workspace_log|download_file/i.test(call.name)) {
    try {
      const parsed = call.arguments ? JSON.parse(call.arguments) : {};
      const candidate = String(
        parsed.path ?? parsed.name ?? parsed.file ?? parsed.fileName ?? parsed.filename ?? '',
      ).trim();
      if (candidate && !run.checkpoint.artifacts.includes(candidate)) {
        run.checkpoint.artifacts = [...run.checkpoint.artifacts, candidate].slice(-24);
      }
    } catch {
      // Ignore malformed args.
    }
  }
  run.updatedAt = Date.now();
}

export interface RunStallTracker {
  consecutiveAllFailed: number;
  lastErrorSignature: string;
  consecutiveSameError: number;
}

export function createRunStallTracker(): RunStallTracker {
  return {
    consecutiveAllFailed: 0,
    lastErrorSignature: '',
    consecutiveSameError: 0,
  };
}

export function evaluateRunStall(
  tracker: RunStallTracker,
  info: { hadToolCalls: boolean; allToolsFailed: boolean; errorSignature?: string },
): { stalled: boolean; reason?: string } {
  if (!info.hadToolCalls) {
    tracker.consecutiveAllFailed = 0;
    tracker.consecutiveSameError = 0;
    tracker.lastErrorSignature = '';
    return { stalled: false };
  }
  if (info.allToolsFailed) {
    tracker.consecutiveAllFailed += 1;
    const sig = (info.errorSignature ?? '').trim().slice(0, 160);
    if (sig && sig === tracker.lastErrorSignature) {
      tracker.consecutiveSameError += 1;
    } else {
      tracker.lastErrorSignature = sig;
      tracker.consecutiveSameError = sig ? 1 : 0;
    }
    if (tracker.consecutiveSameError >= 3) {
      return { stalled: true, reason: `Repeated identical tool error 3 times: ${sig}` };
    }
    if (tracker.consecutiveAllFailed >= 4) {
      return { stalled: true, reason: '4 consecutive rounds where all tool calls failed.' };
    }
  } else {
    tracker.consecutiveAllFailed = 0;
    tracker.consecutiveSameError = 0;
    tracker.lastErrorSignature = '';
  }
  return { stalled: false };
}

/**
 * Formats a compact run-state block for continuation or resumed turns so the
 * model sees its goal, profile guidance, plan progress, facts, artifacts,
 * interrupted side-effecting tools, and remaining budget.
 */
export function formatRunContextBlock(run: TaskRun): string {
  const spec = runProfileSpec(run.profile);
  const lines: string[] = [
    '<task_run>',
    `Goal: ${run.goal}`,
    `Profile: ${spec.label} — ${spec.guidance}`,
    `Status: ${run.status} (rounds ${run.budget.roundsUsed}/${run.budget.roundsMax})`,
  ];
  if (run.plan.length > 0) {
    lines.push('Plan:');
    for (const item of run.plan) {
      lines.push(`- [${item.status}] ${item.id}: ${item.title}${item.detail ? ` (${item.detail})` : ''}`);
    }
  }
  const inFlightEffects = Object.values(run.toolJournal ?? {}).filter(
    (entry) => entry.status === 'started' && entry.effect !== 'read',
  );
  if (inFlightEffects.length > 0) {
    lines.push(
      `Interrupted side-effecting tools (inspect workspace/terminal/browser state before re-running): ${inFlightEffects
        .map((e) => `${e.name} (${e.effect})`)
        .join(', ')}`,
    );
  }
  if (run.checkpoint.summary) {
    lines.push(`Checkpoint summary: ${run.checkpoint.summary}`);
  }
  if (run.checkpoint.facts.length > 0) {
    lines.push(`Known facts: ${run.checkpoint.facts.join(' | ')}`);
  }
  if (run.checkpoint.artifacts.length > 0) {
    lines.push(`Artifacts: ${run.checkpoint.artifacts.join(', ')}`);
  }
  if (run.checkpoint.nextAction) {
    lines.push(`Next action: ${run.checkpoint.nextAction}`);
  }
  if (run.checkpoint.lastError) {
    lines.push(`Last error: ${run.checkpoint.lastError}`);
  }
  lines.push(`Verification hint: ${spec.verificationHint}`);
  lines.push('</task_run>');
  return lines.join('\n');
}

/**
 * Decides whether a model response with no tool calls should be accepted,
 * auto-continued (unfinished plan items remain), or paused.
 */
export function evaluateNoToolResponse(
  run: TaskRun,
  info: {
    text: string;
    stepsCount: number;
    completeCalled: boolean;
    continuationsUsed: number;
    maxContinuations?: number;
  },
): { action: 'accept' } | { action: 'continue'; prompt: string } | { action: 'pause'; reason: string } {
  if (info.completeCalled || run.status === 'completed' || run.status === 'waiting_user') {
    return { action: 'accept' };
  }
  if (run.plan.length === 0) {
    return { action: 'accept' };
  }
  const unfinished = blockingPlanItems(run);
  if (unfinished.length === 0) {
    return { action: 'accept' };
  }
  const limit = info.maxContinuations ?? MAX_RUN_CONTINUATIONS;
  if (info.continuationsUsed >= limit) {
    return {
      action: 'pause',
      reason: `Unfinished plan items remain (${unfinished.map((i) => i.title).join(', ')}).`,
    };
  }
  const remainingList = unfinished.map((i) => `- [${i.status}] ${i.id}: ${i.title}`).join('\n');
  return {
    action: 'continue',
    prompt: [
      'You have not completed the active task plan yet. Remaining plan items:',
      remainingList,
      'Execute the next step now using your tools, update the plan with update_plan, and call complete_task once all items are done or skipped.',
    ].join('\n'),
  };
}

// Module-level active run registry so runs survive ChatScreen unmount / tab switches.
interface ActiveRunHandle {
  run: TaskRun;
  abortController: AbortController;
}

const activeRuns = new Map<string, ActiveRunHandle>();
const runListeners = new Set<() => void>();

function notifyRunListeners(): void {
  runListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore listener errors.
    }
  });
}

export function registerActiveRun(run: TaskRun, abortController: AbortController): void {
  activeRuns.set(run.id, { run, abortController });
  notifyRunListeners();
}

export function unregisterActiveRun(runId: string): void {
  if (activeRuns.delete(runId)) {
    notifyRunListeners();
  }
}

export function getActiveRun(runId: string): ActiveRunHandle | undefined {
  return activeRuns.get(runId);
}

export function getActiveRunForSession(agentId: string, sessionId: string): ActiveRunHandle | undefined {
  for (const entry of activeRuns.values()) {
    if (entry.run.agentId === agentId && entry.run.sessionId === sessionId) {
      return entry;
    }
  }
  return undefined;
}

export function abortActiveRun(runId: string): boolean {
  const entry = activeRuns.get(runId);
  if (!entry) return false;
  entry.abortController.abort();
  return true;
}

export function subscribeActiveRuns(listener: () => void): () => void {
  runListeners.add(listener);
  return () => {
    runListeners.delete(listener);
  };
}

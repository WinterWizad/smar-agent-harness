import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import type { AppState, Message, ScheduledJob } from '../types';
import {
  loadApiKeys,
  loadMcpSecrets,
  loadSnapshot,
  saveSnapshot,
  type ApiKeyMap,
  type McpSecretMap,
} from '../lib/persistence';
import { activeSessionId, sessionMessages } from '../lib/sessions';
import { formatJobTime, isJobDue, MAX_ATTEMPTS, recordAttempt } from '../lib/jobs';
import { isConfigured, streamReply } from './llm';
import { createToolRunner } from './tools';
import { sendNotification } from './notifications';
import { uid } from '../lib/id';

/**
 * Daily agent jobs, run by Android's WorkManager through expo-background-task.
 *
 * Honest limits (see Expo docs): the OS decides WHEN - minimum 15 minutes,
 * then "sometime after", delayed by Doze/battery savers; each run has roughly
 * ten minutes; only one background worker exists per app. So a job is
 * "eventually that day", not cron. Results land in the agent's chat and a
 * notification is posted.
 */

export const SCHEDULER_TASK = 'smar-daily-jobs';

const JOB_DEADLINE_MS = 7 * 60_000;

/** Runs one job as a normal agent turn and returns a short result line. */
async function runJob(
  job: ScheduledJob,
  state: AppState,
  keys: ApiKeyMap,
  secrets: McpSecretMap,
): Promise<string> {
  const agent = state.agents.find((item) => item.id === job.agentId);
  if (!agent) return 'the agent no longer exists';
  const sessionId = activeSessionId(state, agent.id);
  const history = sessionMessages(state, agent.id);
  const at = Date.now();
  const userMessage: Message = { id: uid('msg'), from: 'me', kind: 'text', text: job.prompt, at, sessionId };
  const placeholder: Message = { id: uid('msg'), from: 'agent', kind: 'text', text: '', at: at + 1, sessionId };
  state.messages[agent.id] = [...(state.messages[agent.id] ?? []), userMessage, placeholder];

  const runner = createToolRunner({
    state,
    agent,
    allowWrites: state.settings.writes,
    allowExternalWrites: false,
    // Nobody is watching to approve cards in the background.
    confirmWrites: false,
    suggestSave: () => {},
    manageAgents: false,
    mcpSecrets: secrets,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JOB_DEADLINE_MS);
  try {
    const reply = await streamReply({
      state,
      keys,
      agent,
      history: [...history, userMessage, placeholder],
      signal: controller.signal,
      onDelta: (delta) => {
        placeholder.text = (placeholder.text ?? '') + delta;
      },
      tools: runner,
      maxRounds: 6,
    });
    placeholder.text = reply || placeholder.text || 'No reply.';
    return placeholder.text.replace(/\s+/g, ' ').slice(0, 140);
  } finally {
    clearTimeout(timer);
  }
}

// Global scope: required so the worker also exists when the OS starts the
// app headlessly (no React tree at all).
TaskManager.defineTask(SCHEDULER_TASK, async () => {
  try {
    const state = await loadSnapshot();
    if (!state) return BackgroundTask.BackgroundTaskResult.Success;
    const jobs = state.scheduledJobs ?? [];
    const now = Date.now();
    // Retry-first queue: everything unfinished for its cycle gets a try on
    // every wake, not just at the exact time. Two per wake max to fit the
    // OS's ~10 minute window.
    const due = jobs.filter((job) => isJobDue(job, now)).slice(0, 2);
    if (!due.length) return BackgroundTask.BackgroundTaskResult.Success;

    const keys = await loadApiKeys();
    if (!isConfigured(state.settings, keys)) {
      await sendNotification('SMAR daily job skipped', 'No model API key is configured.').catch(() => {});
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    const secrets = await loadMcpSecrets();
    const lines: string[] = [];
    for (const job of due) {
      let outcome: { ok: true; result: string } | { ok: false; result: string };
      try {
        const result = await runJob(job, state, keys, secrets);
        outcome = { ok: true, result: `done: ${result}` };
      } catch (error) {
        outcome = { ok: false, result: `failed: ${(error as Error)?.message ?? 'unknown error'}` };
      }
      Object.assign(job, recordAttempt(job, Date.now(), outcome));
      const agent = state.agents.find((item) => item.id === job.agentId)?.name ?? job.agentId;
      lines.push(`${agent} ${formatJobTime(job)} - ${outcome.ok ? 'done' : `attempt ${job.attempts}/${MAX_ATTEMPTS} failed`}`);
    }
    await saveSnapshot(state);
    await sendNotification('SMAR daily job', lines.join('\n').slice(0, 240)).catch(() => {});
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Registers the worker with the OS; safe to call repeatedly. */
export async function registerScheduler(): Promise<void> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) return;
    await BackgroundTask.registerTaskAsync(SCHEDULER_TASK, { minimumInterval: 15 });
  } catch {
    // Web or an OS without background work: jobs simply do not run there.
  }
}

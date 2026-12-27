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
      maxRounds: 18,
    });
    const finalText = (reply || placeholder.text || '').trim();
    if (!finalText) throw new Error('The model returned an empty reply.');
    placeholder.text = finalText;
    placeholder.status = undefined;
    placeholder.error = undefined;
    return finalText.replace(/\s+/g, ' ').slice(0, 140);
  } catch (error) {
    // Never save error text as a normal agent message. Mark the turn failed so
    // the job is retried with real bookkeeping and the chat stays clean.
    placeholder.text = '';
    placeholder.status = (error as Error)?.name === 'AbortError' ? 'stopped' : 'failed';
    placeholder.error = (error as Error)?.message ?? 'Job failed.';
    throw error;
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
      await sendNotification('SMAR daily job skipped', 'No model API key is configured.', state.settings.muteAll ?? false).catch(() => {});
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    const secrets = await loadMcpSecrets();
    const runStarted = Date.now();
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
    // Merge into a fresh snapshot: the app may have saved new messages while
    // the job was running (last-write-wins used to drop one side's changes).
    const fresh = await loadSnapshot();
    if (fresh) {
      const merged: AppState = { ...fresh };
      merged.messages = { ...fresh.messages };
      for (const [agentId, list] of Object.entries(state.messages)) {
        const existing = [...(merged.messages[agentId] ?? [])];
        const known = new Set(existing.map((message) => message.id));
        for (const message of list) {
          if (!known.has(message.id)) existing.push(message);
        }
        merged.messages[agentId] = existing;
      }
      const filesById = new Map(fresh.files.map((file) => [file.id, file]));
      for (const file of state.files) {
        const old = filesById.get(file.id);
        if (!old || file.updatedAt >= old.updatedAt) filesById.set(file.id, file);
      }
      merged.files = [...filesById.values()];
      const freshJobs = new Map((fresh.scheduledJobs ?? []).map((job) => [job.id, job]));
      for (const job of state.scheduledJobs ?? []) {
        const target = freshJobs.get(job.id);
        if (target) {
          Object.assign(target, {
            lastAttemptAt: job.lastAttemptAt,
            attempts: job.attempts,
            attemptsCycle: job.attemptsCycle,
            lastDoneAt: job.lastDoneAt,
            lastResult: job.lastResult,
          });
        } else {
          freshJobs.set(job.id, job);
        }
      }
      merged.scheduledJobs = [...freshJobs.values()];
      // Reminders created by a job must not vanish; keep existing ones and add
      // only the new ids from this run so a cancel in the app is not undone.
      const freshReminders = new Map((fresh.reminders ?? []).map((reminder) => [reminder.id, reminder]));
      for (const reminder of state.reminders ?? []) {
        if (reminder.createdAt >= runStarted && !freshReminders.has(reminder.id)) {
          freshReminders.set(reminder.id, reminder);
        }
      }
      merged.reminders = [...freshReminders.values()];
      await saveSnapshot(merged);
    } else {
      await saveSnapshot(state);
    }
    await sendNotification('SMAR daily job', lines.join('\n').slice(0, 240), state.settings.muteAll ?? false).catch(() => {});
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

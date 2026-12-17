import type { ScheduledJob } from '../types';

/**
 * Daily-job bookkeeping: the job is DONE for the day or it is not.
 *
 * The user's priority is "the work gets done today", not "at 09:00 sharp":
 * the background worker wakes whenever the phone lets it (≥15 min apart), so
 * every wake retries anything that is still unfinished, with a cooldown and
 * an attempt cap to avoid hammering a broken job. A job missed entirely
 * yesterday is still due this morning (catch-up) until it succeeds.
 */

/** One retry no sooner than this after the previous attempt. */
export const RETRY_COOLDOWN_MS = 45 * 60_000;
/** After this many failed attempts in one day-cycle, wait for the next cycle. */
export const MAX_ATTEMPTS = 3;

/** Midnight (local) of the day `at` falls on. */
export function dayStart(at: number): number {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * The due moment of the cycle `now` belongs to: today's time once it has
 * passed, otherwise yesterday's (so a missed run stays due past midnight).
 */
export function jobDueAt(job: Pick<ScheduledJob, 'hour' | 'minute'>, now: number): number {
  // Build times with Date setters, not fixed milliseconds, so DST changes
  // do not shift a job by an hour.
  const todayDate = new Date(now);
  todayDate.setHours(job.hour, job.minute, 0, 0);
  const today = todayDate.getTime();
  if (now >= today) return today;
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  yesterdayDate.setHours(job.hour, job.minute, 0, 0);
  return yesterdayDate.getTime();
}

/** Is it time for a (re)try? Pure - the worker calls this on every wake. */
export function isJobDue(job: ScheduledJob, now: number): boolean {
  if (!job.enabled) return false;
  const dueAt = jobDueAt(job, now);
  if (now < dueAt) return false;
  // A cycle that started before the job existed is not its business
  // (otherwise a job created at 08:59 would instantly run "yesterday's").
  if (job.createdAt && dueAt < job.createdAt) return false;
  if (job.lastDoneAt && job.lastDoneAt >= dueAt) return false; // already done this cycle
  // Attempt cap applies per cycle: attempts made for a previous cycle do not count.
  if (job.attemptsCycle === dueAt && (job.attempts ?? 0) >= MAX_ATTEMPTS) return false;
  if (job.lastAttemptAt && now - job.lastAttemptAt < RETRY_COOLDOWN_MS) return false;
  return true;
}

export type JobStatus = 'done' | 'pending' | 'retrying' | 'failed' | 'off';

/** Short status for the agent and Settings. Pure. */
export function jobStatus(job: ScheduledJob, now: number): JobStatus {
  if (!job.enabled) return 'off';
  const dueAt = jobDueAt(job, now);
  if (job.lastDoneAt && job.lastDoneAt >= dueAt) return 'done';
  if (job.createdAt && dueAt < job.createdAt) return 'pending';
  const attempts = job.attemptsCycle === dueAt ? job.attempts ?? 0 : 0;
  if (attempts >= MAX_ATTEMPTS) return 'failed';
  if (attempts > 0) return 'retrying';
  return 'pending';
}

/** "HH:MM" (24h) → { hour, minute }, or null when malformed. */
export function parseTimeOfDay(raw: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** 08:05-style label for a job. */
export function formatJobTime(job: Pick<ScheduledJob, 'hour' | 'minute'>): string {
  return `${String(job.hour).padStart(2, '0')}:${String(job.minute).padStart(2, '0')}`;
}

/** Records one attempt; returns the updated job fields. Pure. */
export function recordAttempt(
  job: ScheduledJob,
  now: number,
  outcome: { ok: true; result: string } | { ok: false; result: string },
): Partial<ScheduledJob> {
  const dueAt = jobDueAt(job, now);
  const attempts = (job.attemptsCycle === dueAt ? job.attempts ?? 0 : 0) + 1;
  return {
    lastAttemptAt: now,
    attempts,
    attemptsCycle: dueAt,
    lastResult: outcome.result,
    ...(outcome.ok ? { lastDoneAt: now } : {}),
  };
}

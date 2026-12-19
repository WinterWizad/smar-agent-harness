/**
 * Terminal feature state: per-agent shell access and the terminal settings
 * that survive snapshot migration. Pure helpers so the store, the seed, and
 * the smoke checks share one rule.
 */
import type { Settings } from '../types';
import { LIMITS } from '../services/terminal/protocol';

/** Senku (the builder) is the general operator; it gets shell access by default. */
export const GENERAL_TERMINAL_AGENT_ID = 'builder';

/** Shell access default: Senku on, every ordinary agent off until the user opts in. */
export function defaultTerminalAccess(agentId: string): boolean {
  return agentId === GENERAL_TERMINAL_AGENT_ID;
}

/** Engine-enforced ceiling for concurrent sessions (protocol LIMITS). */
export const MAX_TERMINAL_SESSIONS = LIMITS.maxSessions;

export const TERMINAL_SETTING_BOUNDS = {
  storageBudgetMB: { min: 512, max: 16384, default: 2048 },
  maxSessions: { min: 1, max: MAX_TERMINAL_SESSIONS, default: MAX_TERMINAL_SESSIONS },
} as const;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/**
 * Fill and clamp the terminal settings of a snapshot that may predate them.
 * Booleans default to on when absent: an old snapshot is not a user choice to
 * disable the feature. Explicit `false` is always preserved.
 */
export function normalizeTerminalSettings(settings: Settings): Settings {
  return {
    ...settings,
    terminalEnabled: settings.terminalEnabled !== false,
    terminalStorageBudgetMB: clampInt(
      settings.terminalStorageBudgetMB,
      TERMINAL_SETTING_BOUNDS.storageBudgetMB.min,
      TERMINAL_SETTING_BOUNDS.storageBudgetMB.max,
      TERMINAL_SETTING_BOUNDS.storageBudgetMB.default,
    ),
    terminalMaxSessions: clampInt(
      settings.terminalMaxSessions,
      TERMINAL_SETTING_BOUNDS.maxSessions.min,
      TERMINAL_SETTING_BOUNDS.maxSessions.max,
      TERMINAL_SETTING_BOUNDS.maxSessions.default,
    ),
    terminalBrowserAutomation: settings.terminalBrowserAutomation !== false,
    terminalBrowserProfile: settings.terminalBrowserProfile !== false,
    terminalEngineAutoUpdatePrompt: settings.terminalEngineAutoUpdatePrompt !== false,
  };
}

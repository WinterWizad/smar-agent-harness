/**
 * Browser session state on the Power side.
 *
 * The Browser screen owns one controller (page lease, control, action queue)
 * and folds the WebView runtime's results into the small state the chrome
 * renders. Pure reducers keep the rules testable:
 *
 *  - URLs are only ever http(s), normalised, credential-free and capped; an
 *    untrusted result URL never replaces a good one;
 *  - the page generation is monotonic: a result can move it forward, never
 *    back, and a new generation invalidates the previous snapshot;
 *  - a snapshot is replaced wholesale, never merged;
 *  - notes are single-line and capped; an error is cleared by the next success.
 */
import type { BrowserActionResult } from './client';
import type { RawSnapshot } from './snapshot';

export interface BrowserSessionState {
  url: string;
  generation?: number;
  snapshot?: RawSnapshot;
  note?: string;
  error?: string;
}

export const EMPTY_BROWSER_SESSION: BrowserSessionState = { url: '' };

const MAX_URL = 2048;
const MAX_NOTE = 200;
const MAX_ERROR = 300;

function singleLine(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Normalises an http(s) URL; anything else returns undefined. */
export function safeBrowserUrl(value: unknown): string | undefined {
  const text = String(value ?? '').trim();
  if (!text || text.length > MAX_URL || /[\u0000-\u001f\u007f]/.test(text)) return undefined;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function generationOf(result: BrowserActionResult, previous?: number): number | undefined {
  const value = Number(result.generation);
  if (!Number.isInteger(value) || value < 0) return previous;
  return previous === undefined ? value : Math.max(previous, value);
}

/**
 * Folds one runtime result into the session. `requestedUrl` is the validated
 * address the user asked for; the runtime's reported URL wins only when safe.
 */
export function reduceBrowserResult(
  previous: BrowserSessionState,
  result: BrowserActionResult,
  requestedUrl?: string,
): BrowserSessionState {
  const generation = generationOf(result, previous.generation);
  const reported = safeBrowserUrl(result.url);
  const url = reported ?? safeBrowserUrl(requestedUrl) ?? previous.url;
  // A new page generation makes the old observation stale; never merge.
  const generationChanged = generation !== undefined && generation !== previous.generation;
  const snapshot = result.observation ?? (generationChanged ? undefined : previous.snapshot);
  const note = singleLine(result.note, MAX_NOTE);
  return {
    url,
    ...(generation === undefined ? {} : { generation }),
    ...(snapshot ? { snapshot } : {}),
    ...(note ? { note } : {}),
  };
}

/** The page was closed: nothing from it survives. */
export function reduceBrowserClosed(): BrowserSessionState {
  return { ...EMPTY_BROWSER_SESSION };
}

/** The runtime or RPC failed; the session stays as it was. */
export function reduceBrowserError(previous: BrowserSessionState, error: unknown): BrowserSessionState {
  const message = singleLine(error instanceof Error ? error.message : error, MAX_ERROR);
  return { ...previous, error: message || 'The browser failed.' };
}

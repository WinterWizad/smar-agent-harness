/**
 * Browser tools <-> engine RPC.
 *
 * The tool contract validates what the model asked for; this maps that
 * validated call onto the single `browser.action` RPC and validates what the
 * engine returns. Pure functions only.
 */
import type { Validation } from '../terminal/contract';
import type { BrowserToolCall } from './contract';

export const BROWSER_ACTIONS = [
  'open',
  'snapshot',
  'click',
  'type',
  'press',
  'scroll',
  'wait',
  'screenshot',
  'back',
  'close',
] as const;
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

export interface BrowserRpcParams {
  action: BrowserAction;
  args: Record<string, unknown>;
}

export interface BrowserRpcResult {
  generation?: number;
  url?: string;
  note?: string;
  observation?: Record<string, unknown>;
  image?: string;
  closed?: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * One validated tool call -> the engine request. Uploads return null: their
 * bytes come from Power's picker and go through the inbox bridge, not the page.
 */
export function browserRpcParams(call: BrowserToolCall): BrowserRpcParams | null {
  switch (call.tool) {
    case 'browser_open':
      return { action: 'open', args: { url: call.args.url } };
    case 'browser_snapshot':
      return { action: 'snapshot', args: {} };
    case 'browser_click':
      return { action: 'click', args: { ref: call.args.ref } };
    case 'browser_type':
      return {
        action: 'type',
        args: { ref: call.args.ref, text: call.args.text, ...(call.args.submit ? { submit: true } : {}) },
      };
    case 'browser_press':
      return { action: 'press', args: { key: call.args.key } };
    case 'browser_scroll':
      return { action: 'scroll', args: { dx: call.args.dx, dy: call.args.dy } };
    case 'browser_wait':
      return { action: 'wait', args: { ms: call.args.ms } };
    case 'browser_screenshot':
      return { action: 'screenshot', args: {} };
    case 'browser_upload':
      return null;
    case 'browser_back':
      return { action: 'back', args: {} };
    case 'browser_close':
      return { action: 'close', args: {} };
  }
}

/** Validates one engine browser result before the runner uses it. */
export function validateBrowserResult(raw: unknown): Validation<BrowserRpcResult> {
  if (!isObject(raw)) return { ok: false, error: 'The browser result is not an object.' };
  const errors: string[] = [];
  let generation: number | undefined;
  if (raw.generation !== undefined) {
    generation = Number(raw.generation);
    if (!Number.isInteger(generation) || generation < 0) errors.push('generation is invalid.');
  }
  let url: string | undefined;
  if (raw.url !== undefined) {
    url = String(raw.url).trim();
    if (!url || url.length > 2048) errors.push('url is invalid.');
  }
  const note = raw.note === undefined ? undefined : String(raw.note).trim().slice(0, 200);
  let image: string | undefined;
  if (raw.image !== undefined) {
    image = String(raw.image);
    if (!/^data:image\/[a-z0-9.+-]+;base64,/.test(image)) errors.push('image is not an image data URI.');
  }
  if (raw.observation !== undefined && !isObject(raw.observation)) {
    errors.push('observation is not an object.');
  }
  if (raw.closed !== undefined && typeof raw.closed !== 'boolean') errors.push('closed is not a boolean.');
  if (errors.length) return { ok: false, error: errors.join(' ') };
  return {
    ok: true,
    value: {
      ...(generation !== undefined ? { generation } : {}),
      ...(url ? { url } : {}),
      ...(note ? { note } : {}),
      ...(raw.observation !== undefined ? { observation: raw.observation as Record<string, unknown> } : {}),
      ...(image !== undefined ? { image } : {}),
      ...(raw.closed !== undefined ? { closed: raw.closed as boolean } : {}),
    },
  };
}

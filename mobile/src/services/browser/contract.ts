/**
 * Browser tool contract: argument schemas and validation for the agent's
 * in-app browser tools. Pure logic; the runner enforces page generation and
 * the sensitive-action policy on top of these parsed values.
 */
import { LIMITS } from '../terminal/protocol';
import { safeEntryName } from '../terminal/bridgeManifest';

export const BROWSER_TOOL_NAMES = [
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_press',
  'browser_scroll',
  'browser_wait',
  'browser_screenshot',
  'browser_upload',
  'browser_back',
  'browser_close',
] as const;
export type BrowserToolName = (typeof BROWSER_TOOL_NAMES)[number];

/** Tools that can change something outside the page view. */
const EFFECTFUL_BROWSER_TOOLS = new Set<BrowserToolName>([
  'browser_click',
  'browser_type',
  'browser_press',
  'browser_upload',
]);

export function isEffectfulBrowserTool(name: BrowserToolName): boolean {
  return EFFECTFUL_BROWSER_TOOLS.has(name);
}

export const MAX_BROWSER_URL_CHARS = 2048;
export const MAX_BROWSER_TEXT_CHARS = 4000;
export const MAX_BROWSER_KEY_CHARS = 32;
export const MAX_BROWSER_SCROLL = 1_000_000;

export interface OpenArgs {
  url: string;
}
export interface ClickArgs {
  ref: string;
}
export interface TypeArgs {
  ref: string;
  text: string;
  submit?: boolean;
}
export interface PressArgs {
  key: string;
}
export interface ScrollArgs {
  dx: number;
  dy: number;
}
export interface WaitArgs {
  ms: number;
}
/** Metadata only: the bytes come from Power's picker, never from the model. */
export interface UploadFileArgs {
  name: string;
  mime?: string;
}
export interface UploadArgs {
  files: UploadFileArgs[];
}

export type BrowserToolCall =
  | { tool: 'browser_open'; args: OpenArgs }
  | { tool: 'browser_snapshot'; args: Record<string, never> }
  | { tool: 'browser_click'; args: ClickArgs }
  | { tool: 'browser_type'; args: TypeArgs }
  | { tool: 'browser_press'; args: PressArgs }
  | { tool: 'browser_scroll'; args: ScrollArgs }
  | { tool: 'browser_wait'; args: WaitArgs }
  | { tool: 'browser_screenshot'; args: Record<string, never> }
  | { tool: 'browser_upload'; args: UploadArgs }
  | { tool: 'browser_back'; args: Record<string, never> }
  | { tool: 'browser_close'; args: Record<string, never> };

export type BrowserValidation<T> = { ok: true; value: T } | { ok: false; error: string };

class ArgsError extends Error {}

function fail(message: string): never {
  throw new ArgsError(message);
}

function asObject(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    try {
      return asObject(JSON.parse(raw));
    } catch {
      fail('Arguments are not valid JSON.');
    }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('Arguments must be a JSON object.');
  return raw as Record<string, unknown>;
}

function requiredString(args: Record<string, unknown>, field: string, max: number): string {
  const value = String(args[field] ?? '').trim();
  if (!value) fail(`${field} is required.`);
  if (value.length > max) fail(`${field} is too long (max ${max} characters).`);
  if (/[\u0000-\u001f\u007f]/.test(value)) fail(`${field} contains control characters.`);
  return value;
}

function elementRef(value: unknown): string {
  const ref = String(value ?? '').trim();
  if (!ref) fail('ref is required.');
  if (!/^e\d{1,6}:\d{1,6}$/.test(ref)) fail('ref must be an element ref from the latest snapshot.');
  return ref;
}

function uploadMime(value: unknown): string | undefined {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return undefined;
  if (text.length > 100 || !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(text)) {
    fail('mime is invalid.');
  }
  return text;
}

function uploadFiles(value: unknown): UploadFileArgs[] {
  if (!Array.isArray(value) || !value.length) fail('files is required.');
  if (value.length > LIMITS.batchMaxFiles) fail(`At most ${LIMITS.batchMaxFiles} files per upload.`);
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(`File ${index + 1} is invalid.`);
    const entry = item as Record<string, unknown>;
    const name = safeEntryName(entry.name);
    if (!name) fail(`File ${index + 1} has an unsafe name.`);
    const mime = uploadMime(entry.mime);
    return { name, ...(mime ? { mime } : {}) };
  });
}

function boundedInt(value: unknown, field: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) fail(`${field} must be a number.`);
  return Math.min(max, Math.max(min, Math.floor(number)));
}

/**
 * Validate and normalize one browser tool call. Unknown tools and bad
 * arguments are returned as errors, never thrown at the model.
 */
export function parseBrowserCall(name: string, raw: unknown): BrowserValidation<BrowserToolCall> {
  try {
    switch (name) {
      case 'browser_open': {
        const args = asObject(raw);
        const url = requiredString(args, 'url', MAX_BROWSER_URL_CHARS);
        return { ok: true, value: { tool: name, args: { url } } };
      }
      case 'browser_click': {
        const args = asObject(raw);
        return { ok: true, value: { tool: name, args: { ref: elementRef(args.ref) } } };
      }
      case 'browser_type': {
        const args = asObject(raw);
        const text = String(args.text ?? '');
        if (text.length > MAX_BROWSER_TEXT_CHARS) fail(`text is too long (max ${MAX_BROWSER_TEXT_CHARS} characters).`);
        return {
          ok: true,
          value: {
            tool: name,
            args: { ref: elementRef(args.ref), text, ...(args.submit === true ? { submit: true } : {}) },
          },
        };
      }
      case 'browser_press': {
        const args = asObject(raw);
        return { ok: true, value: { tool: name, args: { key: requiredString(args, 'key', MAX_BROWSER_KEY_CHARS) } } };
      }
      case 'browser_scroll': {
        const args = asObject(raw);
        return {
          ok: true,
          value: {
            tool: name,
            args: {
              dx: boundedInt(args.dx, 'dx', -MAX_BROWSER_SCROLL, MAX_BROWSER_SCROLL, 0),
              dy: boundedInt(args.dy, 'dy', -MAX_BROWSER_SCROLL, MAX_BROWSER_SCROLL, 0),
            },
          },
        };
      }
      case 'browser_wait': {
        const args = asObject(raw);
        return {
          ok: true,
          value: { tool: name, args: { ms: boundedInt(args.ms, 'ms', 0, LIMITS.browserWaitMaxMs, 1000) } },
        };
      }
      case 'browser_upload':
        return { ok: true, value: { tool: name, args: { files: uploadFiles(asObject(raw).files) } } };
      case 'browser_snapshot':
      case 'browser_screenshot':
      case 'browser_back':
      case 'browser_close':
        asObject(raw);
        return { ok: true, value: { tool: name, args: {} } };
      default:
        return { ok: false, error: `Unknown browser tool "${String(name)}".` };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof ArgsError ? error.message : `Invalid arguments: ${(error as Error)?.message ?? 'unknown error'}`,
    };
  }
}

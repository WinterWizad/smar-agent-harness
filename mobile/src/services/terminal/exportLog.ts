/**
 * Session log export.
 *
 * Produces the text a user copies or shares from the Terminal tab: a small
 * header (session, status, cursor, time), a note on what gap markers mean, and
 * the scrollback itself unchanged so `[output missing: seq X-Y]` markers stay
 * in place. Long logs are capped from the front (the newest output is what
 * matters) and the cut is announced. Control characters are stripped; newlines
 * and tabs are kept. Pure, so it is smoke-tested.
 */
import { utf8Encode } from '../../lib/utf8';
import { gapSummary } from './scrollback';

export interface SessionExportInput {
  sessionId?: string;
  label?: string;
  text: string;
  status?: string;
  exitCode?: number;
  cursor?: number;
  exportedAt?: number;
  maxChars?: number;
}

export interface SessionExport {
  text: string;
  lines: number;
  bytes: number;
  truncated: boolean;
  gaps: number;
  empty: boolean;
}

export const MAX_EXPORT_CHARS = 64_000;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function clean(value: string): string {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '');
}

function stamp(at: number | undefined): string {
  const value = Number(at);
  if (!Number.isFinite(value) || value <= 0) return 'unknown';
  try {
    return new Date(value).toISOString();
  } catch {
    return 'unknown';
  }
}

export function buildSessionExport(input: SessionExportInput): SessionExport {
  const max = Math.max(1, Math.floor(Number(input.maxChars) || MAX_EXPORT_CHARS));
  const body = clean(input.text);
  const truncated = body.length > max;
  const kept = truncated ? body.slice(body.length - max) : body;
  const gaps = gapSummary(kept).gaps;
  const status = String(input.status ?? '').trim();
  const header = [
    'SMAR terminal log',
    `session: ${input.sessionId ?? 'none'}${input.label ? ` (${input.label})` : ''}`,
    ...(status ? [`status: ${status}${input.exitCode !== undefined ? ` · exit ${input.exitCode}` : ''}`] : []),
    ...(input.cursor !== undefined ? [`cursor: ${input.cursor}`] : []),
    `exported: ${stamp(input.exportedAt)}`,
    'Gap markers ([output missing: seq X-Y]) mean the engine trimmed older output.',
    '---',
  ];
  const text = `${header.join('\n')}\n${
    truncated ? `[export truncated: ${body.length - max} chars omitted]\n` : ''
  }${kept || 'No output yet.'}\n`;
  return {
    text,
    lines: text.split('\n').length - 1,
    bytes: utf8Encode(text).length,
    truncated,
    gaps,
    empty: !kept,
  };
}

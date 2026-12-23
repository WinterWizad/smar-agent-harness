import { FENCE_TAG, MAX_VISUAL_BYTES, MAX_TITLE_CHARS, MAX_VISUALS_PER_MESSAGE } from './contract';
import type { VisualUnavailableReason } from './contract';

export type TextSegment = { kind: 'text'; text: string };
export type VisualSegment = {
  kind: 'visual';
  title: string;
  source: string;
  ok: boolean;
  reason?: VisualUnavailableReason;
};
export type Segment = TextSegment | VisualSegment;

export interface ParseOptions {
  streaming?: boolean;
}

function byteLength(s: string): number {
  try {
    return new TextEncoder().encode(s).length;
  } catch {
    return unescape(encodeURIComponent(s)).length;
  }
}

function decodeTitle(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'");
}

function parseTitle(info: string): string {
  const m = info.match(/title\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const raw = m ? (m[1] ?? m[2] ?? '') : '';
  const title = decodeTitle(raw).trim();
  if (!title) return 'Visual';
  return title.slice(0, MAX_TITLE_CHARS);
}

function openFenceInfo(line: string): { marker: string; info: string } | null {
  const m = line.match(/^(`{3,})(.*)$/);
  if (!m) return null;
  const marker = m[1];
  const info = m[2].trim();
  const first = info.split(/\s+/)[0]?.toLowerCase();
  if (first !== FENCE_TAG.toLowerCase()) return null;
  return { marker, info };
}

export function parseVisualSegments(text: string, opts: ParseOptions = {}): Segment[] {
  const streaming = !!opts.streaming;
  const lines = text.split('\n');
  const segments: Segment[] = [];
  let textBuf: string[] = [];

  const flushText = () => {
    if (textBuf.length === 0) return;
    const joined = textBuf.join('\n');
    if (joined.length > 0) segments.push({ kind: 'text', text: joined });
    textBuf = [];
  };

  let i = 0;
  while (i < lines.length) {
    const open = openFenceInfo(lines[i]);
    if (!open) {
      textBuf.push(lines[i]);
      i += 1;
      continue;
    }
    flushText();
    const openLen = open.marker.length;
    const body: string[] = [];
    let closed = false;
    let j = i + 1;
    while (j < lines.length) {
      const line = lines[j];
      const closeMatch = line.match(/^(`{3,})\s*$/);
      if (closeMatch && closeMatch[1].length >= openLen) {
        closed = true;
        break;
      }
      body.push(line);
      j += 1;
    }

    const title = parseTitle(open.info);
    const source = body.join('\n');

    if (!closed) {
      if (streaming) {
        segments.push({ kind: 'visual', title, source, ok: false, reason: 'incomplete' });
        i = lines.length;
        break;
      }
      textBuf.push(lines.slice(i).join('\n'));
      i = lines.length;
      break;
    }

    let ok = true;
    let reason: VisualUnavailableReason | undefined;
    const visualCount = segments.filter((s) => s.kind === 'visual').length;
    if (visualCount >= MAX_VISUALS_PER_MESSAGE) {
      ok = false;
      reason = 'limit';
    } else if (byteLength(source) > MAX_VISUAL_BYTES) {
      ok = false;
      reason = 'oversize';
    }
    segments.push({ kind: 'visual', title, source, ok, reason });

    i = j + 1;
  }

  flushText();
  return segments;
}
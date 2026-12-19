/**
 * Scrollback rules for the terminal viewer.
 *
 * The renderer already injects explicit `[output missing: seq X-Y]` markers
 * and counts dropped characters. This module turns that text into styled
 * segments, summarises the viewer state and decides when auto-follow should
 * pause because the user scrolled up. Pure, so the screen stays thin.
 */

export interface ScrollbackSegment {
  kind: 'text' | 'gap';
  text: string;
  /** For gap segments: the missing sequence range. */
  from?: number;
  to?: number;
}

const GAP_PATTERN = /\[output missing: seq (\d+)-(\d+)\]/g;

/** Splits rendered output into plain text and gap-marker segments. */
export function splitGapMarkers(text: string): ScrollbackSegment[] {
  const source = String(text ?? '');
  if (!source) return [];
  const segments: ScrollbackSegment[] = [];
  let last = 0;
  GAP_PATTERN.lastIndex = 0;
  for (let match = GAP_PATTERN.exec(source); match; match = GAP_PATTERN.exec(source)) {
    if (match.index > last) segments.push({ kind: 'text', text: source.slice(last, match.index) });
    const from = Number(match[1]);
    const to = Number(match[2]);
    segments.push({ kind: 'gap', text: match[0], from, to });
    last = match.index + match[0].length;
  }
  if (last < source.length) segments.push({ kind: 'text', text: source.slice(last) });
  return segments;
}

/** Counts gap markers and the total missing sequence numbers. */
export function gapSummary(text: string): { gaps: number; missing: number } {
  let gaps = 0;
  let missing = 0;
  for (const segment of splitGapMarkers(text)) {
    if (segment.kind !== 'gap') continue;
    gaps += 1;
    missing += Math.max(0, (segment.to ?? 0) - (segment.from ?? 0));
  }
  return { gaps, missing };
}

export interface ViewerStatus {
  text: string;
  tone: 'ok' | 'warning';
}

/** One-line state of the viewer: cursor, gaps and dropped characters. */
export function viewerStatus(input: { cursor?: number; droppedChars?: number; gaps?: number }): ViewerStatus {
  const cursor = Math.max(0, Math.floor(Number(input.cursor) || 0));
  const droppedChars = Math.max(0, Math.floor(Number(input.droppedChars) || 0));
  const gaps = Math.max(0, Math.floor(Number(input.gaps) || 0));
  if (cursor <= 0) return { text: 'Waiting for output', tone: 'ok' };
  const parts = [`seq ${cursor}`];
  if (gaps > 0) parts.push(`${gaps} gap${gaps === 1 ? '' : 's'}`);
  if (droppedChars > 0) parts.push(`${droppedChars} chars dropped`);
  if (gaps === 0 && droppedChars === 0) parts.push('up to date');
  return { text: parts.join(' · '), tone: gaps > 0 || droppedChars > 0 ? 'warning' : 'ok' };
}

export const FOLLOW_THRESHOLD_PX = 24;

/** Auto-follow continues while the user is (nearly) at the bottom. */
export function followsAfterScroll(distanceFromBottom: number, threshold = FOLLOW_THRESHOLD_PX): boolean {
  const distance = Math.max(0, Number(distanceFromBottom) || 0);
  return distance <= Math.max(0, threshold);
}

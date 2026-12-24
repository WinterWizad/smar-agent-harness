/**
 * Plain-language copy for tool steps in the everyday Chat view. Labels coming
 * from the tool runner can contain file paths, helper names, browser notes or
 * internal error codes; none of those should reach the user-facing summary.
 * Unmatched labels are genericized rather than echoed back.
 */

/** True when a token looks like a workspace path rather than a helper name. */
function looksLikePath(value: string): boolean {
  return /[\\/]/.test(value) || /\.[a-z0-9]{1,6}\b/i.test(value);
}

const SHELL_ACCESS_COPY: Record<string, string> = {
  USER_IN_CONTROL: 'Paused: you were in control',
  PERMISSION_DENIED: 'Shell access was denied',
  NOT_FOUND: 'Shell session not found',
  ENGINE_MISSING: 'Shell unavailable',
  ENGINE_ERROR: 'Shell error',
};

export function plainToolStep(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/^[\u00b7\u00d7\u2022-]\s*/, '')
    .replace(/\s*\u00d7\d+$/, '')
    .replace(/\bmcp__\w+__/gi, '')
    .trim();
  if (!cleaned) return 'Used a tool';
  const lower = cleaned.toLowerCase();

  // Internal/access codes (USER_IN_CONTROL, ENGINE_MISSING, ...).
  const code = cleaned.match(/\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/)?.[1];
  if (code) return SHELL_ACCESS_COPY[code] ?? 'Tool action was blocked';

  if (lower.includes('web') || lower.includes('search') || lower.includes('exa')) {
    if (lower.startsWith('searched "') || lower.startsWith('searched the workspace')) {
      return 'Searched the workspace';
    }
    return lower.startsWith('fetched') ? 'Fetched a web page' : 'Searched the web';
  }
  if (lower.includes('browser')) {
    return lower.startsWith('browser closed') || lower === 'closed'
      ? 'Closed the browser'
      : 'Used the browser';
  }
  if (lower.includes('context') || lower.includes('memory')) {
    const match = cleaned.match(/([A-Za-z0-9_-]+)'s context/i);
    if (match) return `Read ${match[1]}'s context`;
    return 'Read helper context';
  }

  // Shell/session activity, before the generic "read" rule catches "Read s1".
  if (
    /^(?:started|waited|input|closed)\s+\S+$/.test(lower) ||
    /^terminal_\w+\b/.test(lower) ||
    /^(?:read)\s+s\d+\b/.test(lower) ||
    /\bsessions?\b/.test(lower) ||
    /^(?:user must take over|engine (?:missing|error))$/.test(lower)
  ) {
    if (lower.startsWith('engine missing')) return 'Shell unavailable';
    if (lower.startsWith('user must take over')) return 'Paused for you to take over';
    if (lower.startsWith('closed')) return 'Closed a shell session';
    if (lower.startsWith('started')) return 'Started a shell session';
    if (lower.startsWith('list')) return 'Listed shell sessions';
    return 'Used the shell';
  }

  // Helper creation/management.
  if (/^(?:drafted|proposed|draft)\b/.test(lower)) return 'Planned a helper';
  if (/^updated\b/.test(lower)) {
    const target = cleaned.replace(/^updated\s+/i, '').trim();
    return !target || looksLikePath(target) ? 'Updated a file' : 'Updated a helper';
  }
  if (/^(?:asked to delete|deleted)\b/.test(lower)) return 'Deleted a file';
  if (/^(?:asked to save|asked to log to|logged to|saved to)\b/.test(lower)) {
    return lower.startsWith('asked') ? 'Asked to save a note' : 'Saved a note';
  }
  if (/^created\b/.test(lower)) return 'Saved a file';
  if (/^(?:copied to|moved to)\b/.test(lower)) {
    return lower.startsWith('copied') ? 'Copied a file' : 'Moved a file';
  }
  if (/^(?:downloaded|fetched)\b/.test(lower)) {
    return lower.startsWith('fetched') ? 'Fetched a web page' : 'Downloaded a file';
  }
  if (/^(?:asked to open|opened|open link)\b/.test(lower)) return 'Opened a link';
  if (/^(?:asked to copy|copied to clipboard|clipboard)\b/.test(lower)) return 'Used the clipboard';
  if (/^(?:notified|reminder|daily job|job\b|cancelled|no jobs)/.test(lower)) {
    return 'Updated a reminder or job';
  }
  if (/^(?:listed|viewed)\b/.test(lower)) {
    if (lower.includes('image')) return 'Looked at an image';
    return 'Listed items';
  }
  if (/^(?:read|list|view|looked at)\b/.test(lower)) {
    if (lower.includes('clock')) return 'Read the clock';
    if (lower.includes('event') || lower.includes('calendar')) return 'Checked the calendar';
    return 'Looked at a file';
  }
  if (/^walk(?:ed|ing)?\b/.test(lower)) return 'Tracked a walk';
  if (/^(?:missing|invalid|nothing|empty|write blocked|copy blocked|move blocked|delete blocked|download blocked|outside your folder|path taken|path already exists|agent not found|server not found|unknown ref|stale ref|navigation blocked|blocked in plan mode|repeated call skipped|workspace blocked|mcp |invalid avatar|invalid link|invalid date|invalid time|tool action)/.test(lower)) {
    return 'A tool step did not complete';
  }
  if (/^refined self$/.test(lower)) return 'Updated its own plan';

  return 'Used a tool';
}

export function summarizeToolWork(items: string[], stepCount: number): string {
  const countLabel = `${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`;
  if (!items.length) return `Worked with tools \u00b7 ${countLabel}`;
  const phrases = items.map((item) => plainToolStep(item));
  const unique = [...new Set(phrases)];
  if (unique.length === 1) return `${unique[0]} \u00b7 ${countLabel}`;
  return `Worked with tools \u00b7 ${countLabel}`;
}

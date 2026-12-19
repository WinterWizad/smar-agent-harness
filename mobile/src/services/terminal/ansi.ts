/**
 * ANSI text preparation for the terminal view.
 *
 * Turns raw PTY output into plain text plus bounded style spans:
 *
 *  - SGR (`ESC [ ... m`) updates the style: bold/dim/italic/underline/inverse,
 *    16/256/true-colour foreground and background, and resets;
 *  - other CSI sequences are consumed and ignored (cursor movement, erase);
 *    `CSI K` clears the line because it is cheap and common;
 *  - OSC (`ESC ] ... BEL` or `ESC \`) is skipped, with a bounded scan;
 *  - `\r` returns to the start of the line and later characters overwrite it
 *    (progress bars show their last state), backspace steps back, tab advances
 *    to the next 8-column stop, and other control characters are dropped;
 *  - work is capped per call: the rest of the input is returned, never lost;
 *  - an escape split across calls is returned as `pending`, and the style is
 *    returned so a stream can thread both into the next call.
 *
 * The current line is per call: a `\r` at a chunk boundary starts a new line.
 * That is documented rather than emulated with a full screen buffer.
 */

export interface AnsiStyle {
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  /** `ansi-<0..15|0..255>` or `#rrggbb`. */
  fg?: string;
  bg?: string;
}

export const DEFAULT_ANSI_STYLE: AnsiStyle = Object.freeze({
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
});

export interface AnsiSegment {
  text: string;
  style: AnsiStyle;
}

export interface AnsiOptions {
  /** Work cap in input code units for this call. */
  maxChars?: number;
  /** Style carried from the previous call. */
  style?: AnsiStyle;
  /** Incomplete escape carried from the previous call. */
  pending?: string;
}

export interface AnsiResult {
  text: string;
  segments: AnsiSegment[];
  /** Style at the end of the processed input; pass to the next call. */
  style: AnsiStyle;
  /** Incomplete escape at the end; prepend to the next call. */
  pending: string;
  /** Input left because of the work cap; process it next. */
  rest: string;
}

export const ANSI_WORK_CAP = 64 * 1024;
const MAX_ESCAPE_CHARS = 2048;

interface Cell {
  char: string;
  /** Style key (the style object is interned in a map). */
  style: string;
}

function styleKey(style: AnsiStyle): string {
  return `${style.bold ? 1 : 0}${style.dim ? 1 : 0}${style.italic ? 1 : 0}${style.underline ? 1 : 0}${style.inverse ? 1 : 0}|${style.fg ?? ''}|${style.bg ?? ''}`;
}

function applySgr(style: AnsiStyle, params: string): AnsiStyle {
  const next: AnsiStyle = { ...style };
  const parts = params.split(';').map((part) => (part === '' ? 0 : Number(part)));
  for (let index = 0; index < parts.length; index += 1) {
    const code = parts[index];
    if (!Number.isFinite(code)) continue;
    if (code === 0) Object.assign(next, DEFAULT_ANSI_STYLE, { fg: undefined, bg: undefined });
    else if (code === 1) next.bold = true;
    else if (code === 2) next.dim = true;
    else if (code === 3) next.italic = true;
    else if (code === 4) next.underline = true;
    else if (code === 7) next.inverse = true;
    else if (code === 22) {
      next.bold = false;
      next.dim = false;
    } else if (code === 23) next.italic = false;
    else if (code === 24) next.underline = false;
    else if (code === 27) next.inverse = false;
    else if (code >= 30 && code <= 37) next.fg = `ansi-${code - 30}`;
    else if (code === 39) next.fg = undefined;
    else if (code >= 40 && code <= 47) next.bg = `ansi-${code - 40}`;
    else if (code === 49) next.bg = undefined;
    else if (code >= 90 && code <= 97) next.fg = `ansi-${code - 90 + 8}`;
    else if (code >= 100 && code <= 107) next.bg = `ansi-${code - 100 + 8}`;
    else if (code === 38 || code === 48) {
      const slot = code === 38 ? 'fg' : 'bg';
      if (parts[index + 1] === 5 && Number.isFinite(parts[index + 2])) {
        next[slot] = `ansi-${parts[index + 2]}`;
        index += 2;
      } else if (parts[index + 1] === 2) {
        const rgb = [parts[index + 2], parts[index + 3], parts[index + 4]];
        if (rgb.every(Number.isFinite)) {
          next[slot] = `#${rgb
            .map((value) => Math.max(0, Math.min(255, Math.floor(value))).toString(16).padStart(2, '0'))
            .join('')}`;
          index += 4;
        }
      }
    }
  }
  return next;
}

export function prepareAnsi(input: string, options: AnsiOptions = {}): AnsiResult {
  const source = String(options.pending ?? '') + String(input ?? '');
  const cap = Math.max(1, Math.floor(Number(options.maxChars) || ANSI_WORK_CAP));
  const styles = new Map<string, AnsiStyle>();
  const intern = (style: AnsiStyle): string => {
    const key = styleKey(style);
    if (!styles.has(key)) styles.set(key, style);
    return key;
  };

  let style: AnsiStyle = { ...DEFAULT_ANSI_STYLE, ...(options.style ?? {}) };
  let currentKey = intern(style);
  let line: Cell[] = [];
  let column = 0;
  const lines: Cell[][] = [];
  const put = (char: string) => {
    while (line.length < column) line.push({ char: ' ', style: currentKey });
    line[column] = { char, style: currentKey };
    column += 1;
  };

  let index = 0;
  let work = 0;
  while (index < source.length && work < cap) {
    work += 1;
    const code = source.charCodeAt(index);
    if (code === 0x1b) {
      if (index + 1 >= source.length) {
        // Lone ESC at the end: carry it to the next call.
        return finish(source.slice(index));
      }
      const next = source[index + 1];
      if (next === '[') {
        let end = index + 2;
        const bound = Math.min(source.length, index + MAX_ESCAPE_CHARS);
        while (end < bound && source.charCodeAt(end) >= 0x20 && source.charCodeAt(end) <= 0x3f) end += 1;
        while (end < bound && source.charCodeAt(end) >= 0x20 && source.charCodeAt(end) <= 0x2f) end += 1;
        if (end >= source.length) return finish(source.slice(index)); // incomplete CSI
        if (end >= bound) {
          // Pathological escape: drop what was scanned and continue.
          index = bound;
          continue;
        }
        const final = source[end];
        const params = source.slice(index + 2, end);
        if (final === 'm') {
          style = applySgr(style, params);
          currentKey = intern(style);
        } else if (final === 'K') {
          const mode = Number(params || 0);
          if (mode === 0) line.length = Math.min(line.length, column);
          else if (mode === 2) {
            line = [];
            column = 0;
          }
        }
        index = end + 1;
      } else if (next === ']') {
        let end = index + 2;
        const bound = Math.min(source.length, index + MAX_ESCAPE_CHARS);
        while (end < bound) {
          if (source.charCodeAt(end) === 0x07) {
            end += 1;
            break;
          }
          if (source.charCodeAt(end) === 0x1b && source[end + 1] === '\\') {
            end += 2;
            break;
          }
          end += 1;
        }
        index = end;
      } else {
        index += 2;
      }
    } else if (code === 0x0a) {
      lines.push(line);
      line = [];
      column = 0;
      index += 1;
    } else if (code === 0x0d) {
      column = 0;
      index += 1;
    } else if (code === 0x08) {
      column = Math.max(0, column - 1);
      index += 1;
    } else if (code === 0x09) {
      column = (Math.floor(column / 8) + 1) * 8;
      index += 1;
    } else if (code < 0x20 || code === 0x7f) {
      index += 1; // BEL and other controls are dropped
    } else {
      const width = code >= 0xd800 && code <= 0xdbff && index + 1 < source.length ? 2 : 1;
      put(source.slice(index, index + width));
      index += width;
    }
  }

  return finish(source.slice(index));

  function finish(rest: string): AnsiResult {
    lines.push(line);
    const segments: AnsiSegment[] = [];
    lines.forEach((cells, lineIndex) => {
      if (lineIndex > 0) segments.push({ text: '\n', style: DEFAULT_ANSI_STYLE });
      let key = '';
      let text = '';
      for (const cell of cells) {
        if (text && cell.style !== key) {
          segments.push({ text, style: styles.get(key) ?? DEFAULT_ANSI_STYLE });
          text = '';
        }
        key = cell.style;
        text += cell.char;
      }
      if (text) segments.push({ text, style: styles.get(key) ?? DEFAULT_ANSI_STYLE });
    });
    return {
      text: segments.map((segment) => segment.text).join(''),
      segments,
      style,
      pending: rest.startsWith('\u001b') ? rest : '',
      rest: rest.startsWith('\u001b') ? '' : rest,
    };
  }
}

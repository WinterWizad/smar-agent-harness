/**
 * Mobile extra-key row for the terminal.
 *
 * A phone keyboard cannot send Esc, Tab, arrows or Ctrl combinations, so the
 * terminal screen adds a row of keys. Ctrl/Alt are sticky: they modify the next
 * key or typed character and then clear. Pure mapping logic, tested in smoke.
 */

export interface StickyModifiers {
  ctrl: boolean;
  alt: boolean;
}

export interface TerminalKey {
  id: string;
  label: string;
  /** Bytes sent when pressed (before sticky modifiers). */
  sequence: string;
  /** Pressing it toggles a sticky modifier instead of sending bytes. */
  sticky?: keyof StickyModifiers;
}

export const TERMINAL_KEYS: TerminalKey[] = [
  { id: 'esc', label: 'Esc', sequence: '\u001b' },
  { id: 'tab', label: 'Tab', sequence: '\t' },
  { id: 'ctrl', label: 'Ctrl', sequence: '', sticky: 'ctrl' },
  { id: 'alt', label: 'Alt', sequence: '', sticky: 'alt' },
  { id: 'up', label: '↑', sequence: '\u001b[A' },
  { id: 'down', label: '↓', sequence: '\u001b[B' },
  { id: 'left', label: '←', sequence: '\u001b[D' },
  { id: 'right', label: '→', sequence: '\u001b[C' },
  { id: 'pipe', label: '|', sequence: '|' },
  { id: 'dash', label: '-', sequence: '-' },
  { id: 'slash', label: '/', sequence: '/' },
  { id: 'tilde', label: '~', sequence: '~' },
  { id: 'ctrl-c', label: '^C', sequence: '\u0003' },
];

/**
 * Apply sticky Ctrl/Alt to one sequence.
 *
 * Ctrl follows the terminal convention: letters map to 1–26, `[\]^_` map to
 * 27–31, `?` to DEL and space/`@` to NUL. Anything else is left alone. Alt is
 * an ESC prefix. Both can apply at once (Ctrl-Alt-a = ESC + 0x01).
 */
export function applyModifiers(sequence: string, modifiers: StickyModifiers): string {
  if (!sequence) return sequence;
  let out = sequence;
  if (modifiers.ctrl && out.length === 1) {
    const code = out.charCodeAt(0);
    let ctrl: number | null = null;
    if (code === 0x3f) ctrl = 0x7f; // ?
    else if (code >= 0x40 && code <= 0x7e) ctrl = code & 0x1f; // @ A-Z [ \ ] ^ _ ` a-z { | } ~
    else if (code === 0x20) ctrl = 0x00; // space
    if (ctrl !== null) out = String.fromCharCode(ctrl);
  }
  return modifiers.alt ? `\u001b${out}` : out;
}

/** The sticky state after pressing a key (a sticky key toggles, others clear). */
export function nextModifiers(current: StickyModifiers, key: TerminalKey): StickyModifiers {
  if (!key.sticky) return { ctrl: false, alt: false };
  return { ...current, [key.sticky]: !current[key.sticky] };
}

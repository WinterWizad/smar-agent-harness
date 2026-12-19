/**
 * Bounded browser snapshots: what an agent is allowed to see from a page.
 *
 * The automation runtime hands over raw page data (untrusted). This compiler
 * turns it into a small, deterministic text block:
 *
 *  - title, URL, page generation and scroll position are single-line and capped;
 *  - visible text is capped with an explicit omission marker;
 *  - links, buttons, inputs and iframes are capped, with counts of what was
 *    omitted;
 *  - input VALUES are never included (a page can put a secret in any field,
 *    and the client will not leak it into the model context);
 *  - password/card/OTP fields are labelled as requiring the user;
 *  - non-http(s) link targets are not shown;
 *  - refs must look like refs issued by PageRefRegistry, otherwise dropped;
 *  - cross-origin iframes are disclosed as not captured;
 *  - the whole snapshot is hard-capped by maxTotalChars.
 */
import { guardAction, type FieldLike } from './policy';
import { LIMITS } from '../terminal/protocol';

export interface RawSnapshotElement {
  text?: string;
  label?: string;
  name?: string;
  type?: string;
  placeholder?: string;
  autocomplete?: string;
  /** Present but never rendered; used only to say whether the field is filled. */
  value?: string;
  href?: string;
  ref?: string;
  disabled?: boolean;
}

export interface RawSnapshotIframe {
  src?: string;
  /** Same-origin frames contribute to the page text; cross-origin ones cannot be inspected. */
  accessible?: boolean;
}

export interface RawSnapshotScroll {
  x?: number;
  y?: number;
  pageHeight?: number;
  viewportHeight?: number;
}

export interface RawSnapshot {
  title?: string;
  url?: string;
  generation?: number;
  text?: string;
  links?: RawSnapshotElement[];
  buttons?: RawSnapshotElement[];
  inputs?: RawSnapshotElement[];
  iframes?: RawSnapshotIframe[];
  scroll?: RawSnapshotScroll;
}

export interface SnapshotLimits {
  maxTitleChars: number;
  maxUrlChars: number;
  maxTextChars: number;
  maxLinks: number;
  maxButtons: number;
  maxInputs: number;
  maxIframes: number;
  maxFieldChars: number;
  maxHrefChars: number;
  maxTotalChars: number;
}

export const SNAPSHOT_LIMITS: SnapshotLimits = {
  maxTitleChars: 200,
  maxUrlChars: 2048,
  maxTextChars: 12_000,
  maxLinks: 40,
  maxButtons: 40,
  maxInputs: 40,
  maxIframes: 10,
  maxFieldChars: 200,
  maxHrefChars: 512,
  maxTotalChars: LIMITS.browserSnapshotMaxChars,
};

export interface CompiledSnapshot {
  text: string;
  truncated: boolean;
  counts: { links: number; buttons: number; inputs: number; iframes: number };
  omitted: { links: number; buttons: number; inputs: number; iframes: number };
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const REF_SHAPE = /^e\d{1,6}:\d{1,6}$/;

function singleLine(value: unknown, max: number): string {
  const clean = String(value ?? '')
    .replace(CONTROL_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function blockText(value: unknown, max: number): { text: string; omitted: number } {
  const clean = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (clean.length <= max) return { text: clean, omitted: 0 };
  const omitted = clean.length - max;
  return { text: `${clean.slice(0, max)}\n[text truncated: ${omitted} chars omitted]`, omitted };
}

function safeHref(value: unknown, max: number): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const shown = url.toString();
    return shown.length > max ? `${shown.slice(0, max - 1)}…` : shown;
  } catch {
    return null;
  }
}

function refSuffix(ref: unknown): string {
  const clean = String(ref ?? '').trim();
  return REF_SHAPE.test(clean) ? ` ref=${clean}` : '';
}

function elementLabel(item: RawSnapshotElement, max: number): string {
  return singleLine(item.text ?? item.label ?? item.placeholder ?? item.name ?? item.type ?? 'element', max);
}

function scrollLine(scroll: RawSnapshotScroll | undefined): string | null {
  if (!scroll) return null;
  const x = Math.max(0, Math.floor(Number(scroll.x) || 0));
  const y = Math.max(0, Math.floor(Number(scroll.y) || 0));
  const page = Math.max(0, Math.floor(Number(scroll.pageHeight) || 0));
  const viewport = Math.max(0, Math.floor(Number(scroll.viewportHeight) || 0));
  const of = page ? ` of ${page}` : '';
  const view = viewport ? ` (viewport ${viewport})` : '';
  return `Scroll: x=${x} y=${y}${of}${view}`;
}

export function compileSnapshot(raw: RawSnapshot, limits: Partial<SnapshotLimits> = {}): CompiledSnapshot {
  const cap: SnapshotLimits = { ...SNAPSHOT_LIMITS, ...limits };
  const links = raw.links ?? [];
  const buttons = raw.buttons ?? [];
  const inputs = raw.inputs ?? [];
  const iframes = raw.iframes ?? [];

  const lines: string[] = [];
  lines.push(`Page: ${singleLine(raw.title, cap.maxTitleChars) || '(untitled)'}`);
  lines.push(`URL: ${singleLine(raw.url, cap.maxUrlChars) || '(unknown)'}`);
  lines.push(`Generation: ${Math.max(0, Math.floor(Number(raw.generation) || 0))}`);
  const scroll = scrollLine(raw.scroll);
  if (scroll) lines.push(scroll);

  const pageText = blockText(raw.text, cap.maxTextChars);
  lines.push('', 'TEXT', pageText.text || '(no visible text)');

  const shownLinks = links.slice(0, cap.maxLinks);
  if (shownLinks.length) {
    lines.push('', `LINKS (${links.length})`);
    for (const link of shownLinks) {
      const target = safeHref(link.href, cap.maxHrefChars);
      lines.push(`- link "${elementLabel(link, cap.maxFieldChars)}" -> ${target ?? '(target not shown)'}${refSuffix(link.ref)}`);
    }
  }

  const shownButtons = buttons.slice(0, cap.maxButtons);
  if (shownButtons.length) {
    lines.push('', `BUTTONS (${buttons.length})`);
    for (const button of shownButtons) {
      lines.push(
        `- button "${elementLabel(button, cap.maxFieldChars)}"${refSuffix(button.ref)}${button.disabled ? ' (disabled)' : ''}`,
      );
    }
  }

  const shownInputs = inputs.slice(0, cap.maxInputs);
  if (shownInputs.length) {
    lines.push('', `INPUTS (${inputs.length})`);
    for (const input of shownInputs) {
      const field: FieldLike = {
        type: input.type,
        autocomplete: input.autocomplete,
        name: input.name,
        placeholder: input.placeholder,
        label: input.label,
      };
      const guard = guardAction({ fields: [field] });
      const type = singleLine(input.type ?? 'text', 32) || 'text';
      const filled = input.value ? ' value:set' : '';
      const flag = guard.ok ? '' : ` [${guard.reason.toUpperCase()} - YOU MUST FILL]`;
      lines.push(`- input ${type} "${elementLabel(input, cap.maxFieldChars)}"${refSuffix(input.ref)}${filled}${flag}`);
    }
  }

  const shownIframes = iframes.slice(0, cap.maxIframes);
  if (shownIframes.length) {
    lines.push('', `IFRAMES (${iframes.length})`);
    for (const frame of shownIframes) {
      const src = safeHref(frame.src, cap.maxHrefChars) ?? '(source not shown)';
      lines.push(`- iframe ${src}${frame.accessible ? '' : ' [content NOT captured]'}`);
    }
  }

  const assembled = lines.join('\n');
  const omitted = {
    links: links.length - shownLinks.length,
    buttons: buttons.length - shownButtons.length,
    inputs: inputs.length - shownInputs.length,
    iframes: iframes.length - shownIframes.length,
  };
  const anyOmitted =
    pageText.omitted > 0 || omitted.links > 0 || omitted.buttons > 0 || omitted.inputs > 0 || omitted.iframes > 0;
  const totalCapped = assembled.length > cap.maxTotalChars;
  const truncated = totalCapped || anyOmitted;
  const text = totalCapped
    ? `${assembled.slice(0, cap.maxTotalChars)}\n[snapshot truncated: ${assembled.length - cap.maxTotalChars} chars omitted]`
    : assembled;

  return {
    text,
    truncated,
    counts: { links: links.length, buttons: buttons.length, inputs: inputs.length, iframes: iframes.length },
    omitted,
  };
}

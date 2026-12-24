/**
 * Validation and sanitization for custom SVG agent avatars.
 *
 * Avatars are rendered via `react-native-svg`'s `SvgXml` and persisted in
 * snapshots/backups, so untrusted or model-generated markup must be strictly
 * bounded, balanced, and stripped of external references or active content.
 */

export const MAX_AVATAR_SVG_BYTES = 12 * 1024;

export type AvatarSvgResult =
  | { ok: true; svg: string }
  | { ok: false; error: string };

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'rect',
  'ellipse',
  'polygon',
  'polyline',
  'line',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'use',
  'title',
  'desc',
]);

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return unescape(encodeURIComponent(value)).length;
}

/**
 * Strip XML declarations, DOCTYPEs (rejected if present), and HTML comments.
 */
function stripPrologAndComments(raw: string): string {
  return raw
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
}

function parseViewBox(attrValue: string): boolean {
  const parts = attrValue
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (parts.length !== 4) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return false;
  const [, , width, height] = nums;
  return width > 0 && height > 0;
}

function findAttribute(attrs: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = attrs.match(re);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? '';
}

function removeAttribute(attrs: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'gi');
  return attrs.replace(re, '');
}

/**
 * Check for dangerous schemes, external URLs, CSS url() references, and
 * inline event handlers while permitting standard SVG/XLink namespace URIs
 * and local fragment references (`url(#id)`).
 */
function findUnsafePattern(svg: string): string | null {
  if (/<script\b/i.test(svg)) return 'SVG must not contain <script> elements.';
  if (/<foreignObject\b/i.test(svg)) return 'SVG must not contain <foreignObject> elements.';
  if (/\bon[a-z]+\s*=/i.test(svg)) return 'SVG must not contain inline event handlers.';
  if (/(?:javascript|vbscript|data)\s*:/i.test(svg)) {
    return 'SVG must not contain javascript:, vbscript:, or data: URIs.';
  }

  // Allow only the standard SVG and XLink namespace URLs before checking for external URLs.
  const withoutStdNs = svg
    .replace(new RegExp(`xmlns\\s*=\\s*["']${SVG_NS}["']`, 'gi'), '')
    .replace(new RegExp(`xmlns:xlink\\s*=\\s*["']${XLINK_NS}["']`, 'gi'), '');

  if (/https?:\/\//i.test(withoutStdNs)) {
    return 'SVG must not contain external http:// or https:// URLs.';
  }
  if (/(?:^|[\s"'(=:])\/\//.test(withoutStdNs)) {
    return 'SVG must not contain protocol-relative // URLs.';
  }

  // Reject any CSS url(...) except local fragment references like url(#grad1).
  const urlRefs = withoutStdNs.matchAll(/url\s*\(([^)]*)\)/gi);
  for (const match of urlRefs) {
    const inner = (match[1] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (!/^#[A-Za-z_][A-Za-z0-9_.:-]*$/.test(inner)) {
      return 'SVG must not contain external or non-local url() references.';
    }
  }

  return null;
}

/**
 * Validate and sanitize raw SVG markup for use as an agent avatar.
 * Rejects empty input, oversize payloads, disallowed tags, external URLs,
 * event handlers, invalid viewBox, and unbalanced XML tags.
 */
export function validateAndSanitizeAvatarSvg(raw: string): AvatarSvgResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Avatar SVG must be a string.' };
  }

  const stripped = stripPrologAndComments(raw);
  if (!stripped) {
    return { ok: false, error: 'Avatar SVG cannot be empty.' };
  }

  if (utf8ByteLength(stripped) > MAX_AVATAR_SVG_BYTES) {
    return {
      ok: false,
      error: `Avatar SVG exceeds the ${MAX_AVATAR_SVG_BYTES} byte limit.`,
    };
  }

  if (/<!(?:DOCTYPE|ENTITY)/i.test(stripped)) {
    return { ok: false, error: 'SVG must not contain DOCTYPE or ENTITY declarations.' };
  }

  const unsafe = findUnsafePattern(stripped);
  if (unsafe) {
    return { ok: false, error: unsafe };
  }

  // Tokenize tags and verify single <svg> root, allowlist, balanced stack, and <use> hrefs.
  const tagRe = /<\/?([A-Za-z][A-Za-z0-9:_-]*)(\s[^<>]*?)?\s*(\/?)>/g;
  const stack: string[] = [];
  let rootCount = 0;
  let lastIndex = 0;
  let rootOpenMatch: { start: number; end: number; attrs: string; selfClosing: boolean } | null = null;

  for (const match of stripped.matchAll(tagRe)) {
    const full = match[0];
    const index = match.index ?? 0;
    const isClosing = full.startsWith('</');
    const tagName = match[1];
    const attrs = match[2] ?? '';
    const isSelfClosing = !isClosing && match[3] === '/';

    // Any text outside the root <svg> element must be whitespace only.
    const between = stripped.slice(lastIndex, index);
    if (stack.length === 0 && between.trim().length > 0) {
      return { ok: false, error: 'SVG must have a single <svg> root without extra surrounding content.' };
    }
    if (between.includes('<') || between.includes('>')) {
      return { ok: false, error: 'SVG contains malformed tag syntax.' };
    }
    lastIndex = index + full.length;

    if (!ALLOWED_TAGS.has(tagName)) {
      return { ok: false, error: `Disallowed SVG tag: <${tagName}>.` };
    }

    if (isClosing) {
      if (attrs.trim().length > 0) {
        return { ok: false, error: `Malformed closing tag </${tagName}>.` };
      }
      const expected = stack.pop();
      if (expected !== tagName) {
        return {
          ok: false,
          error: expected
            ? `Mismatched closing tag </${tagName}> (expected </${expected}>).`
            : `Unexpected closing tag </${tagName}>.`,
        };
      }
      continue;
    }

    if (stack.length === 0) {
      if (tagName !== 'svg') {
        return { ok: false, error: 'Root element must be <svg>.' };
      }
      rootCount += 1;
      if (rootCount > 1) {
        return { ok: false, error: 'SVG must have a single <svg> root element.' };
      }
      rootOpenMatch = {
        start: index,
        end: index + full.length,
        attrs,
        selfClosing: isSelfClosing,
      };
    }

    if (tagName === 'use') {
      const href = findAttribute(attrs, 'href') ?? findAttribute(attrs, 'xlink:href');
      if (href !== undefined && !/^#[A-Za-z_][A-Za-z0-9_.:-]*$/.test(href.trim())) {
        return { ok: false, error: '<use> href must reference a local #id.' };
      }
    }

    if (!isSelfClosing) {
      stack.push(tagName);
    }
  }

  const trailing = stripped.slice(lastIndex);
  if (trailing.trim().length > 0) {
    return { ok: false, error: 'SVG must not contain trailing content outside </svg>.' };
  }
  if (stack.length > 0) {
    return { ok: false, error: `Unclosed SVG tag: <${stack[stack.length - 1]}>.` };
  }
  if (rootCount !== 1 || !rootOpenMatch) {
    return { ok: false, error: 'SVG must contain a single <svg> root element.' };
  }

  // Validate viewBox, strip fixed width/height, and ensure xmlns on root <svg>.
  const viewBox = findAttribute(rootOpenMatch.attrs, 'viewBox');
  if (!viewBox || !parseViewBox(viewBox)) {
    return { ok: false, error: 'SVG must include a valid viewBox="x y width height" with positive dimensions.' };
  }

  const existingXmlns = findAttribute(rootOpenMatch.attrs, 'xmlns');
  if (existingXmlns && existingXmlns.trim() !== SVG_NS) {
    return { ok: false, error: `SVG xmlns must be "${SVG_NS}".` };
  }

  let nextAttrs = removeAttribute(rootOpenMatch.attrs, 'width');
  nextAttrs = removeAttribute(nextAttrs, 'height');
  if (!existingXmlns) {
    nextAttrs = ` xmlns="${SVG_NS}"${nextAttrs}`;
  }
  const normalizedRootOpen = `<svg${nextAttrs.replace(/\s+/g, ' ').trimEnd()}${rootOpenMatch.selfClosing ? ' />' : '>'}`;
  const sanitized =
    stripped.slice(0, rootOpenMatch.start) +
    normalizedRootOpen +
    stripped.slice(rootOpenMatch.end);

  if (utf8ByteLength(sanitized) > MAX_AVATAR_SVG_BYTES) {
    return {
      ok: false,
      error: `Avatar SVG exceeds the ${MAX_AVATAR_SVG_BYTES} byte limit.`,
    };
  }

  return { ok: true, svg: sanitized };
}

/**
 * Normalize an unknown avatarSvg value: returns sanitized SVG if valid,
 * or `undefined` if missing or invalid.
 */
export function normalizeAvatarSvg(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const result = validateAndSanitizeAvatarSvg(raw);
  return result.ok ? result.svg : undefined;
}

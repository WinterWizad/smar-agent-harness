import { parseVisualSegments } from '../../visual/uiBlocks';
import { FENCE_TAG } from '../../visual/contract';

export interface VerifyTriggerInput {
  userText: string;
  draftText?: string;
  usedTools?: boolean;
  visualReplies?: boolean;
  alwaysVerify?: boolean;
}

export interface VerifyTriggerResult {
  verify: boolean;
  expectVisual: boolean;
  reason: 'always' | 'visual' | 'complex' | 'skip';
}

export interface DeterministicGateResult {
  ok: boolean;
  failures: string[];
  visuals: Array<{ title: string; source: string }>;
}

export interface EvaluationResult {
  passed: boolean;
  failed: string[];
}

const VISUAL_INTENT_RE =
  /\b(diagram|flowchart|flow chart|chart|graph|visual|visualize|visualise|infographic|interactive|widget|html|css|svg|ui\s*mockup|mockup|dashboard|timeline|mind\s*map|mindmap|schematic|architecture\s+diagram|architecture\s+of|block\s+diagram|draw\s+(?:me\s+)?a|show\s+(?:me\s+)?(?:a\s+)?(?:diagram|chart|visual|layout|ui))\b/i;

const VISUAL_MARKUP_RE =
  /```(?:smar-ui|html|htm|svg)\b|<!DOCTYPE\s+html|<html[\s>]|<svg[\s>]/i;

const COMPLEX_INTENT_RE =
  /\b(step[\s-]by[\s-]step|plan|compare|comparison|analy[sz]e|debug|refactor|implement|build|architect|design|table|json|yaml|schema|verify|explain\s+how|write\s+(?:a\s+)?(?:script|function|code|program))\b/i;

export function hasVisualIntent(userText: string): boolean {
  return VISUAL_INTENT_RE.test(userText);
}

export function hasVisualMarkup(text: string): boolean {
  return VISUAL_MARKUP_RE.test(text);
}

export function shouldVerifyTurn(input: VerifyTriggerInput): VerifyTriggerResult {
  const userText = (input.userText ?? '').trim();
  const draftText = (input.draftText ?? '').trim();
  const visualsEnabled = input.visualReplies !== false;
  const expectVisual =
    visualsEnabled && (hasVisualIntent(userText) || (draftText.length > 0 && hasVisualMarkup(draftText)));

  if (input.alwaysVerify) {
    return { verify: true, expectVisual, reason: 'always' };
  }
  if (expectVisual) {
    return { verify: true, expectVisual: true, reason: 'visual' };
  }
  if (input.usedTools || COMPLEX_INTENT_RE.test(userText) || userText.length >= 140 || draftText.length >= 1400) {
    return { verify: true, expectVisual: false, reason: 'complex' };
  }
  return { verify: false, expectVisual: false, reason: 'skip' };
}

function extractHtmlTitle(html: string): string {
  const m = html.match(/<title[^>]*>([^<]{1,80})<\/title>/i);
  if (m && m[1]?.trim()) {
    return m[1].trim().replace(/"/g, "'");
  }
  return 'Visual';
}

function isRenderableVisualBody(body: string, lang: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) return false;
  if (lang === 'svg') return /<svg[\s>]/i.test(trimmed);
  return /<(?:!DOCTYPE|html|head|body|div|svg|canvas|style|script|section|main|table|h1|h2|p)\b/i.test(trimmed);
}

/**
 * Normalizes raw ```html / ```htm / ```svg fences or bare HTML/SVG documents
 * into ```smar-ui title="..."``` blocks so ChatScreen renders them as web
 * elements instead of raw code when a visual was expected or a full document
 * was emitted.
 */
export function normalizeVisualResponse(
  text: string,
  expectVisual: boolean,
): { normalizedText: string; converted: boolean } {
  if (!text) return { normalizedText: text, converted: false };
  const hasSmarUi = new RegExp('^`{3,}' + FENCE_TAG + '\\b', 'im').test(text);
  if (hasSmarUi) {
    return { normalizedText: text, converted: false };
  }

  let converted = false;

  // 1. Convert ```html / ```htm / ```svg fenced blocks when visual is expected
  //    or when the block is a full HTML/SVG document.
  const fencedRe = /^(`{3,})(html|htm|svg)([^\n]*)\n([\s\S]*?)\n\1\s*$/gim;
  let out = text.replace(fencedRe, (full, _ticks, lang, _info, body) => {
    const lowerLang = String(lang).toLowerCase();
    const isFullDoc = /<!DOCTYPE\s+html|<html[\s>]|<svg[\s>]/i.test(body);
    if (!expectVisual && !isFullDoc) return full;
    if (!isRenderableVisualBody(body, lowerLang)) return full;
    converted = true;
    const title = extractHtmlTitle(body);
    return `\`\`\`${FENCE_TAG} title="${title}"\n${body}\n\`\`\``;
  });

  if (converted) {
    return { normalizedText: out, converted: true };
  }

  // 2. Wrap bare <!DOCTYPE html>...</html>, <html>...</html>, or <svg>...</svg>
  //    when no code fences exist around it.
  if (!/```/.test(out)) {
    const bareRe = /(<!DOCTYPE\s+html[\s\S]*?<\/html>|<html[\s>][\s\S]*?<\/html>|<svg[\s>][\s\S]*?<\/svg>)/i;
    const match = out.match(bareRe);
    if (match && match[1]) {
      const block = match[1].trim();
      const title = extractHtmlTitle(block);
      out = out.replace(match[1], `\n\`\`\`${FENCE_TAG} title="${title}"\n${block}\n\`\`\`\n`).trim();
      converted = true;
    }
  }

  return { normalizedText: out, converted };
}

function hasUnclosedMarkdownFence(text: string): boolean {
  const lines = text.split('\n');
  let openTicks = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (openTicks === 0) {
      const open = trimmed.match(/^(`{3,})[^`]*$/);
      if (open) openTicks = open[1].length;
    } else {
      const close = trimmed.match(/^(`{3,})\s*$/);
      if (close && close[1].length >= openTicks) {
        openTicks = 0;
      }
    }
  }
  return openTicks > 0;
}

function checkTagBalance(source: string, tag: 'script' | 'style' | 'svg'): string | null {
  const opens = (source.match(new RegExp(`<${tag}\\b`, 'gi')) ?? []).length;
  const closes = (source.match(new RegExp(`</${tag}>`, 'gi')) ?? []).length;
  if (opens > closes) {
    return `Unclosed <${tag}> tag (${opens} opened, ${closes} closed).`;
  }
  return null;
}

export function runDeterministicGates(
  text: string,
  opts: { expectVisual: boolean; visualReplies?: boolean },
): DeterministicGateResult {
  const failures: string[] = [];
  const visuals: Array<{ title: string; source: string }> = [];

  if (!text.trim()) {
    return { ok: false, failures: ['Output is empty.'], visuals };
  }

  if (hasUnclosedMarkdownFence(text)) {
    failures.push('Output has an unclosed code or visual fence (likely truncated).');
  }

  const segments = parseVisualSegments(text, { streaming: false });
  const visualSegments = segments.filter((s) => s.kind === 'visual');

  if (opts.expectVisual && opts.visualReplies !== false && visualSegments.length === 0) {
    failures.push(
      `Expected a rendered ${FENCE_TAG} visual block, but output contained only plain text or unrendered code.`,
    );
  }

  for (const seg of visualSegments) {
    if (seg.kind !== 'visual') continue;
    if (!seg.ok) {
      failures.push(`Visual "${seg.title}" failed format check (${seg.reason ?? 'malformed'}).`);
      continue;
    }
    if (!seg.source.trim()) {
      failures.push(`Visual "${seg.title}" has empty HTML/CSS/JS source.`);
      continue;
    }
    for (const tag of ['script', 'style', 'svg'] as const) {
      const err = checkTagBalance(seg.source, tag);
      if (err) failures.push(`Visual "${seg.title}": ${err}`);
    }
    visuals.push({ title: seg.title, source: seg.source });
  }

  return {
    ok: failures.length === 0,
    failures,
    visuals,
  };
}

export function buildCriteriaPrompt(
  userText: string,
  expectVisual: boolean,
): Array<{ role: 'system' | 'user'; content: string }> {
  return [
    {
      role: 'system',
      content: [
        'You generate concise pass/fail verification test cases for an AI assistant response BEFORE the final output is shown to the user.',
        'Return JSON only: {"criteria":["check 1","check 2",...]}',
        'Include 2 to 5 concrete, objective checks proving the user actually got what they asked for in the right format.',
        expectVisual
          ? `The user expects a visual/diagram/UI. Include a check that the output provides a valid \`\`\`${FENCE_TAG} HTML/CSS/SVG visual block (not raw code text) and includes the key labeled components requested.`
          : 'Focus on completeness, requested format/constraints, accuracy, and no raw unrendered markup.',
        'Keep each check under 120 characters.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `User request:\n${userText.slice(0, 2000)}`,
    },
  ];
}

function extractJsonObject(raw: string): any | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function parseCriteriaResult(raw: string): string[] {
  const parsed = extractJsonObject(raw);
  if (!parsed || !Array.isArray(parsed.criteria)) return [];
  return parsed.criteria
    .map((item: unknown) => String(item ?? '').trim())
    .filter((item: string) => item.length > 0)
    .slice(0, 5);
}

export function buildEvaluationPrompt(
  userText: string,
  draftText: string,
  criteria: string[],
  toolSummary?: string,
): Array<{ role: 'system' | 'user'; content: string }> {
  const numbered = criteria.map((c, idx) => `${idx + 1}. ${c}`).join('\n');
  return [
    {
      role: 'system',
      content: [
        'You are a strict output verification gate.',
        'Check whether the draft response satisfies every criterion and matches any tool results (do not allow fabricated tool success).',
        'Return JSON only: {"passed":true,"failed":[]} or {"passed":false,"failed":["specific failed check"]}.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `User request:\n${userText.slice(0, 1500)}`,
        `Verification criteria:\n${numbered}`,
        toolSummary ? `Tool activity summary:\n${toolSummary.slice(0, 1200)}` : '',
        `Draft response:\n${draftText.slice(0, 6000)}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

export function parseEvaluationResult(raw: string): EvaluationResult {
  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed.passed !== 'boolean') {
    return { passed: true, failed: [] };
  }
  const failed = Array.isArray(parsed.failed)
    ? parsed.failed.map((item: unknown) => String(item ?? '').trim()).filter(Boolean).slice(0, 5)
    : [];
  if (!parsed.passed && failed.length === 0) {
    return { passed: false, failed: ['Draft did not satisfy all verification criteria.'] };
  }
  return { passed: parsed.passed, failed };
}

export function buildRepairPrompt(params: {
  userText: string;
  draftText: string;
  failures: string[];
  expectVisual: boolean;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const visualHint = params.expectVisual
    ? `IMPORTANT: Any diagram, chart, or HTML/CSS/JS visual MUST be inside a closed \`\`\`${FENCE_TAG} title="..."\`\`\` fenced block with self-contained HTML/CSS/SVG/JS (no external scripts/CDN links, no unclosed tags, fits mobile width without horizontal overflow).`
    : 'Ensure all code fences are properly closed and all requested constraints are met.';

  return [
    {
      role: 'system',
      content: [
        'You are repairing an assistant draft that failed pre-reveal verification gates.',
        'Fix every listed failure and return ONLY the complete corrected final response for the user (no meta commentary about fixing it).',
        visualHint,
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Original user request:\n${params.userText.slice(0, 1500)}`,
        `Failed verification checks:\n${params.failures.map((f) => `- ${f}`).join('\n')}`,
        `Previous draft:\n${params.draftText.slice(0, 6000)}`,
      ].join('\n\n'),
    },
  ];
}

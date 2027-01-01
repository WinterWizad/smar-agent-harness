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

const BROWSER_OPEN_CLAIM_RE =
  /\b(?:(?:is|are)\s+now\s+(?:open|visible|displayed)|displayed\s+on\s+(?:the\s+)?screen|direct\s+messages?\s+(?:inbox|list)\s+(?:is|are)\s+(?:open|visible|displayed)|recent\s+dms?\s+(?:is|are)\s+(?:displayed|visible))\b/i;

const BROWSER_LOGIN_WALL_RE =
  /\b(?:log\s*in|sign\s*in|password|forgot\s+password|create\s+(?:an?\s+)?account)\b/i;

export function hasBrowserClaim(text: string): boolean {
  return BROWSER_OPEN_CLAIM_RE.test(text);
}

/**
 * Blocks claims that a page, inbox, or list "is now open / visible / displayed"
 * unless a browser tool result in the same turn actually supports it.
 */
export function checkBrowserClaims(text: string, browserToolOutputs?: string[]): string | null {
  if (!hasBrowserClaim(text)) return null;
  const outputs = (browserToolOutputs ?? []).filter((o) => o.trim().length > 0);
  if (outputs.length === 0) {
    return 'Reply claims browser content is open, visible, or displayed without a supporting browser tool result in this turn.';
  }
  const combined = outputs.join('\n');
  const looksLikeLoginWall = BROWSER_LOGIN_WALL_RE.test(combined);
  const mentionsInbox = /\b(?:direct\s+messages?|inbox|messages?|dm)\b/i.test(text);
  const outputHasInbox = /\b(?:direct\s+messages?|inbox)\b/i.test(combined);
  if (looksLikeLoginWall && mentionsInbox && !outputHasInbox) {
    return 'Browser snapshot showed a login/sign-in page, not an open inbox or messages. State that plainly instead of claiming it is open.';
  }
  return null;
}

function parseAmountList(text: string, re: RegExp): number[] {
  const values: number[] = [];
  let match: RegExpExecArray | null;
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const globalRe = new RegExp(re.source, flags);
  while ((match = globalRe.exec(text)) !== null) {
    const raw = (match[1] ?? '').replace(/,/g, '');
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) values.push(num);
  }
  return values;
}

/**
 * Deterministic arithmetic check for budget/surplus/deficit replies (e.g. Fast preset).
 * Computes income minus expenses when stated in the user prompt and rejects replies
 * that flip surplus vs deficit or state an impossible sign.
 */
export function checkArithmeticConsistency(userText: string, draftText: string): string[] {
  const failures: string[] = [];
  if (!userText || !draftText) return failures;

  const incomeMatches = parseAmountList(
    userText,
    /\b(?:salary|income|earn|make)\s+(?:is\s+)?(?:Rs\.?|NPR|\$|₹)?\s*([\d,]+(?:\.\d+)?)/i,
  );
  const expenseMatches = parseAmountList(
    userText,
    /\b(?:rent|spend|expenses?|costs?)\s+(?:is\s+|are\s+|about\s+)?(?:Rs\.?|NPR|\$|₹)?\s*([\d,]+(?:\.\d+)?)/i,
  );

  if (incomeMatches.length > 0 && expenseMatches.length > 0) {
    const income = incomeMatches.reduce((a, b) => a + b, 0);
    const expenses = expenseMatches.reduce((a, b) => a + b, 0);
    const net = income - expenses;
    if (net > 0) {
      const formattedNet = net.toLocaleString('en-US');
      const negativeNetRe = new RegExp(
        `(?:-|−)\\s*(?:Rs\\.?|NPR|\\$|₹)?\\s*(?:${net}|${formattedNet})\\b|\\b(?:monthly\\s+)?deficit\\b`,
        'i',
      );
      if (negativeNetRe.test(draftText)) {
        failures.push(
          `Arithmetic sign error: income (${income}) minus expenses (${expenses}) is a surplus of +${net} per month, not a deficit or negative amount.`,
        );
      }
    } else if (net < 0) {
      if (/\b(?:monthly\s+)?surplus\b/i.test(draftText)) {
        failures.push(
          `Arithmetic sign error: income (${income}) minus expenses (${expenses}) is a deficit of ${net} per month, not a surplus.`,
        );
      }
    }
  }

  return failures;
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
  if (draftText && hasBrowserClaim(draftText)) {
    return { verify: true, expectVisual: false, reason: 'complex' };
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
  const heading = html.match(/<h[1-3][^>]*>([\s\S]{1,120}?)<\/h[1-3]>/i);
  if (heading && heading[1]) {
    const plain = heading[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (plain) return plain.slice(0, 80).replace(/"/g, "'");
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

  // 2. Wrap bare HTML/SVG documents or bare HTML fragments (<div>, <h3>, <table>, etc.)
  //    when no code fences exist around them.
  if (!/```/.test(out)) {
    const bareDocRe = /(<!DOCTYPE\s+html[\s\S]*?<\/html>|<html[\s>][\s\S]*?<\/html>|<svg[\s>][\s\S]*?<\/svg>)/i;
    const docMatch = out.match(bareDocRe);
    if (docMatch && docMatch[1]) {
      const block = docMatch[1].trim();
      const title = extractHtmlTitle(block);
      out = out.replace(docMatch[1], `\n\`\`\`${FENCE_TAG} title="${title}"\n${block}\n\`\`\`\n`).trim();
      converted = true;
    } else {
      const startMatch = out.match(/<(?:div|section|main|article|table|form|style|h[1-6])\b[^>]*>/i);
      if (startMatch && startMatch.index !== undefined) {
        const tail = out.slice(startMatch.index);
        const closeMatches = [...tail.matchAll(/<\/(?:div|section|main|article|table|form|script|style|p|ul|ol|h[1-6]|svg)\s*>/gi)];
        if (closeMatches.length > 0) {
          const last = closeMatches[closeMatches.length - 1];
          const endIdx = startMatch.index + (last.index ?? 0) + last[0].length;
          const fragment = out.slice(startMatch.index, endIdx).trim();
          const looksLikeUiFragment =
            expectVisual ||
            /<(?:table|svg|style|script|form|button|input)\b/i.test(fragment) ||
            closeMatches.length >= 2;
          if (looksLikeUiFragment && isRenderableVisualBody(fragment, 'html')) {
            const title = extractHtmlTitle(fragment);
            const before = out.slice(0, startMatch.index).trim();
            const after = out.slice(endIdx).trim();
            out = [before, `\`\`\`${FENCE_TAG} title="${title}"\n${fragment}\n\`\`\``, after]
              .filter(Boolean)
              .join('\n\n');
            converted = true;
          }
        }
      }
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
  opts: {
    expectVisual: boolean;
    visualReplies?: boolean;
    browserToolOutputs?: string[];
    userText?: string;
  },
): DeterministicGateResult {
  const failures: string[] = [];
  const visuals: Array<{ title: string; source: string }> = [];

  if (!text.trim()) {
    return { ok: false, failures: ['Output is empty.'], visuals };
  }

  const browserFailure = checkBrowserClaims(text, opts.browserToolOutputs);
  if (browserFailure) {
    failures.push(browserFailure);
  }

  if (opts.userText) {
    failures.push(...checkArithmeticConsistency(opts.userText, text));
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
          : 'Focus on completeness, requested format/constraints, and factual accuracy. Standard markdown (including bullet lists and markdown tables) is valid unless the user asked for plain text.',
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

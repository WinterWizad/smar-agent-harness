import type { Draft } from '../types';
import type { SpecSuggestion } from './llm';
import { uid } from '../lib/id';

interface Blueprint extends SpecSuggestion {
  match: RegExp;
}

const BLUEPRINTS: Blueprint[] = [
  {
    match: /(fashion|style|outfit|cloth|wardrobe|dress)/i,
    name: 'Fashion Helper',
    role: 'Personal style assistant',
    tone: 'Direct — never flattering',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory', 'Photo input'],
    memoryFiles: ['style-profile.md', 'wardrobe.md'],
    summary: 'Checks outfits against your measurements and palette, and remembers what you own.',
  },
  {
    match: /(meal|food|recipe|grocery|pantry|cook|diet)/i,
    name: 'Meal Prep Coach',
    role: 'Meal planning around your goals',
    tone: 'Practical, short lists',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory', 'Photo input'],
    memoryFiles: ['pantry.md', 'meal-plan.md'],
    summary: 'Plans a week of meals from your pantry, goals and the time you actually have.',
  },
  {
    match: /(trip|travel|flight|hotel|itinerar|vacation)/i,
    name: 'Trip Planner',
    role: 'Itineraries, bookings and packing lists',
    tone: 'Calm, specific',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory', 'Photo input'],
    memoryFiles: ['trip-notes.md'],
    summary: 'Keeps bookings, open decisions and a packing list in one place.',
  },
  {
    match: /(fitness|workout|gym|train|run|exercise)/i,
    name: 'Fitness Coach',
    role: 'Training plans and log review',
    tone: 'Encouraging but exact',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory'],
    memoryFiles: ['training-log.md'],
    summary: 'Reviews sessions and adjusts load week to week.',
  },
  {
    match: /(research|source|article|study|read|brief)/i,
    name: 'Research Scout',
    role: 'Research assistant that returns short briefs',
    tone: 'Neutral, source-first',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory'],
    memoryFiles: ['research-brief.md'],
    summary: 'Reads pages you share and returns a short brief with the reasoning visible.',
  },
  {
    match: /(budget|money|expense|ledger|bank|spend|receipt)/i,
    name: 'Ledger Reviewer',
    role: 'Expense reviewer that flags mismatches',
    tone: 'Precise, numeric',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory', 'Photo input'],
    memoryFiles: ['ledger.md'],
    summary: 'Checks statements and receipts against your budget and flags what does not add up.',
  },
  {
    match: /(note|meeting|voice|inbox|summar)/i,
    name: 'Notes Clerk',
    role: 'Turns notes into short action lists',
    tone: 'Compact',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory'],
    memoryFiles: ['inbox.md'],
    summary: 'Turns what you dump in into owners and next actions.',
  },
];

function titleFrom(description: string): string {
  const stop = new Set([
    'a',
    'an',
    'the',
    'that',
    'this',
    'my',
    'me',
    'i',
    'want',
    'need',
    'make',
    'build',
    'create',
    'agent',
    'one',
    'for',
    'to',
    'and',
    'with',
    'it',
  ]);
  const words = description
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !stop.has(word))
    .slice(0, 2);
  if (!words.length) return 'Personal Assistant';
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
    .concat(' Agent');
}

/** Deterministic draft used offline and as a fallback if the model misbehaves. */
export function heuristicSpec(description: string): SpecSuggestion {
  const blueprint = BLUEPRINTS.find((item) => item.match.test(description));
  if (blueprint) {
    return {
      name: blueprint.name,
      role: blueprint.role,
      tone: blueprint.tone,
      access: blueprint.access,
      tools: blueprint.tools,
      memoryFiles: blueprint.memoryFiles,
      summary: blueprint.summary,
    };
  }
  return {
    name: titleFrom(description),
    role: 'Personal assistant for the job you described',
    tone: 'Direct',
    access: 'Reads workspace · writes on request',
    tools: ['Workspace memory'],
    memoryFiles: ['notes.md'],
    summary: description.trim() || 'A general personal assistant.',
  };
}

export function draftFromSpec(description: string, spec: SpecSuggestion): Draft {
  return {
    id: uid('draft'),
    name: spec.name,
    role: spec.role,
    tone: spec.tone,
    access: spec.access,
    tools: spec.tools,
    memoryFiles: spec.memoryFiles,
    description: description.trim(),
    status: 'draft',
    createdAt: Date.now(),
  };
}

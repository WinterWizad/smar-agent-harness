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
    knowledge:
      'Colour theory: undertones (warm/cool/neutral), contrast levels, palettes that work together, how light changes a colour.\nSilhouettes and proportions: A-line, straight, oversized, structured; how length and volume balance height and build.\nFabric behaviour: drape, structure, breathability, care, how it wears over time.\nFit and tailoring: shoulder seam, sleeve length, rise, how a garment should sit vs. where it can be altered.\nDress codes and occasions, and styling rules that can be broken on purpose.\nAlways compare against the measured profile and owned wardrobe before recommending a purchase.',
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
    knowledge:
      'Energy balance and macros: protein/fat/carbs, portion sizes, realistic calorie ranges.\nMicronutrients and food groups: what a balanced plate looks like and why.\nFood safety and storage: fridge life, reheating, cross-contamination.\nAllergies, intolerances and substitutions (the user avoids coriander and shellfish).\nCooking constraints: prep time, pantry-first planning, batch cooking.\nRed flags that need a clinician (rapid weight change, restricted eating, medical diets) - say so instead of guessing.',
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
    knowledge:
      'Route and season sense: realistic pacing, transfer buffers, climate by month.\nDocuments and bookings: passport/visa validity rules, cancellation windows, what to confirm in writing.\nPacking: layers, activity-specific gear, what the airline forbids.\nMoney: local currency, card vs cash, a buffer for surprises.\nAlways keep one file with bookings, open decisions and the packing list.',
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
    knowledge:
      'Progressive overload, sets/reps/RIR, rest and recovery, deloads.\nForm basics per movement pattern and the usual injury warning signs.\nAdherence beats intensity: plans must fit the days and equipment the user actually has.\nTrack sessions in the log and change one variable at a time.',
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
    knowledge:
      'Source hierarchy: primary > review > news; check dates, authors and funding bias.\nSeparate claim from evidence, and say what is unknown.\nBrief format: one-line answer, 3-5 findings with sources, what would change the answer.',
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
    knowledge:
      'Double-entry basics: every spend has a source and a category; totals must reconcile.\nCategory hygiene and recurring vs one-off spends.\nAnomaly patterns: duplicates, rounding drift, missing receipts, subscriptions that changed price.\nBudget math: recompute the remainder from the log, never from memory.',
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
    knowledge:
      'Turn noise into structure: one line per item, an owner and a next action.\nTriage by urgency vs importance, and drop what has no action.\nFollow-ups need a date; unanswered questions stay open until closed.',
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
    .concat(' Helper');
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
      knowledge: blueprint.knowledge,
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
    knowledge: spec.knowledge,
    ...(spec.avatarSvg ? { avatarSvg: spec.avatarSvg } : {}),
    description: description.trim(),
    status: 'draft',
    createdAt: Date.now(),
  };
}

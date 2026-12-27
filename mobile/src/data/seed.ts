import { DEFAULT_BASE_URL, DEFAULT_MODEL, DEFAULT_PROVIDER } from '../lib/providers';
import type { Agent, AppState, Draft, Message, Session, WorkspaceFile } from '../types';

export const SNAPSHOT_VERSION = 4;

/** One-time onboarding flag: user has seen that seed data is demo data. */
export const DEMO_NOTICE_TEXT =
  'This workspace starts with demo data (Fashion, Fitness, Trip, Senku, sample files). It is not your real information. Edit or clear it before use.';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface Template {
  id: string;
  name: string;
  art: string;
  portrait: string;
  theme: string;
  agentId: string;
  note: string;
  role: string;
  tone: string;
  tools: string[];
  memoryFiles: string[];
}

export const TEMPLATES: Template[] = [
  {
    id: 'tpl-meal',
    name: 'Meal Prep Coach',
    art: 'leaf',
    portrait: 'portrait-mealprep.png',
    theme: 'moss',
    agentId: 'mealprep',
    note: 'Plans meals from your pantry and goals',
    role: 'Meal planning around your goals',
    tone: 'Practical, short lists',
    tools: ['Workspace memory', 'Photo input'],
    memoryFiles: ['pantry.md', 'meal-plan.md'],
  },
  {
    id: 'tpl-research',
    name: 'Research Scout',
    art: 'magnifier',
    portrait: 'portrait-research.png',
    theme: 'sand',
    agentId: 'research',
    note: 'Reads sources and returns a brief',
    role: 'Research assistant that returns short briefs',
    tone: 'Neutral, source-first',
    tools: ['Workspace memory'],
    memoryFiles: ['research-brief.md'],
  },
  {
    id: 'tpl-finance',
    name: 'Ledger Reviewer',
    art: 'ledger',
    portrait: 'portrait-ledger.png',
    theme: 'ember',
    agentId: 'ledger',
    note: 'Reads statements and flags mismatches',
    role: 'Expense reviewer that flags mismatches',
    tone: 'Precise, numeric',
    tools: ['Workspace memory', 'Photo input'],
    memoryFiles: ['ledger.md'],
  },
  {
    id: 'tpl-notes',
    name: 'Voice Notes',
    art: 'mic',
    portrait: 'portrait-notes.png',
    theme: 'midnight',
    agentId: 'notes',
    note: 'Turns voice notes into action items',
    role: 'Turns notes into short action lists',
    tone: 'Compact',
    tools: ['Workspace memory'],
    memoryFiles: ['inbox.md'],
  },
];

export const ART_KEYS: Record<string, string> = {
  builder: '+',
  flask: 'flask',
  hanger: 'hanger',
  leaf: 'leaf',
  compass: 'compass',
  bars: 'bars',
  mic: 'mic',
  ruler: 'ruler',
  ledger: 'ledger',
  magnifier: 'magnifier',
  jar: 'jar',
  person: 'person',
};

export const ID_THEMES = [
  'slate',
  'ocean',
  'forest',
  'dusk',
  'sand',
  'midnight',
  'moss',
  'flint',
  'pearl',
  'ember',
];

function msg(
  id: string,
  from: 'agent' | 'me',
  text: string,
  at: number,
): Message {
  return { id, from, kind: 'text', text, at, demo: true };
}

const now = Date.now();

const fashionDraft: Draft = {
  id: 'draft-fashion',
  name: 'Fashion Helper',
  role: 'Personal style assistant',
  tone: 'Direct — never flattering',
  access: 'Reads workspace · writes on request',
  tools: ['Workspace memory', 'Photo input'],
  memoryFiles: ['fashion/style-profile.md', 'fashion/measurements.md', 'fashion/wardrobe.md'],
  description: 'A fashion helper that remembers my measurements and tells me whether clothes work.',
  status: 'approved',
  agentId: 'fashion',
  createdAt: now - 3 * DAY,
};

const mealDraft: Draft = {
  id: 'draft-meal',
  name: 'Meal Prep Coach',
  role: 'Meal planning around your goals',
  tone: 'Practical, short lists',
  access: 'Reads workspace · writes the plan',
  tools: ['Workspace memory', 'Photo input'],
  memoryFiles: ['mealprep/pantry.md', 'mealprep/meal-plan.md'],
  description: 'One that watches my grocery list and plans meals around my goals.',
  status: 'draft',
  createdAt: now - 2 * DAY,
};

export function createSeedAgents(): Agent[] {
  return [
    {
      id: 'builder',
      name: 'Senku',
      role: 'General helper — builds and updates helpers, runs the workspace',
      tone: 'Scientist — direct, curious, explains the why',
      art: 'flask',
      portrait: 'portrait-senku.jpg',
      theme: 'slate',
      time: '09:12',
      unread: 2,
      type: 'system',
      memory: 0,
      memoryMode: 'workspace',
      mode: 'auto',
      autoApprove: true,
      canManageAgents: true,
      terminalAccess: true,
      createdAt: now - 30 * DAY,
    },
    {
      id: 'fashion',
      name: 'Fashion Helper',
      role: 'Style advice from your workspace',
      art: 'hanger',
      portrait: 'portrait-fashion.png',
      theme: 'dusk',
      time: '08:47',
      unread: 0,
      type: 'agent',
      memory: 3,
      memoryMode: 'workspace',
      terminalAccess: false,
      demo: true,
      createdAt: now - 21 * DAY,
    },
    {
      id: 'trip',
      name: 'Trip Planner',
      role: 'Itineraries, bookings, packing lists',
      art: 'compass',
      portrait: 'portrait-trip.png',
      theme: 'ocean',
      time: 'Yesterday',
      unread: 0,
      type: 'agent',
      memory: 1,
      memoryMode: 'workspace',
      terminalAccess: false,
      demo: true,
      createdAt: now - 18 * DAY,
    },
    {
      id: 'fitness',
      name: 'Fitness Coach',
      role: 'Training plans and log review',
      art: 'bars',
      portrait: 'portrait-fitness.png',
      theme: 'flint',
      time: 'Mon',
      unread: 0,
      type: 'agent',
      memory: 2,
      memoryMode: 'ask',
      terminalAccess: false,
      demo: true,
      createdAt: now - 12 * DAY,
    },
  ];
}

export function createSeedFiles(): WorkspaceFile[] {
  return [
    {
      id: 'style-profile',
      name: 'style-profile.md',
      path: 'fashion/style-profile.md',
      owner: 'Fashion Helper',
      agent: 'fashion',
      cover: 'hanger',
      updatedAt: now - 2 * MINUTE,
      rows: [
        ['Height', '5 ft 6 in (168 cm)'],
        ['Build', 'Athletic'],
        ['Skin tone', 'Warm'],
        ['Palette', 'Muted neutrals — olive, oat, slate'],
        ['Avoid', 'Bright prints, high-contrast checks'],
        ['Budget', 'About ₹4,000 per item'],
      ],
      notes:
        'Updated from the chat on 9 Dec. Palette narrowed to muted neutrals after the navy overshirt.',
      demo: true,
    },
    {
      id: 'measurements',
      name: 'measurements.md',
      path: 'fashion/measurements.md',
      owner: 'Fashion Helper',
      agent: 'fashion',
      cover: 'ruler',
      updatedAt: now - 2 * MINUTE,
      rows: [
        ['Chest', '34 in'],
        ['Waist', '29 in'],
        ['Shoulder', '15.5 in'],
        ['Inseam', '30 in'],
        ['Shirt size', 'M'],
        ['Shoe', '9 UK'],
      ],
      notes: 'Taken from the measuring guide the user shared. Re-measure if the fit changes.',
      demo: true,
    },
    {
      id: 'wardrobe',
      name: 'wardrobe.md',
      path: 'fashion/wardrobe.md',
      owner: 'Fashion Helper',
      agent: 'fashion',
      cover: 'closet',
      updatedAt: now - 3 * DAY,
      rows: [
        ['Owned', '12 items tracked'],
        ['Works well', 'Unstructured overshirts, straight-leg chinos'],
        ['Avoid', 'Slim through the body'],
        ['Laundry state', 'All clean as of 6 Dec'],
      ],
      notes: 'Index of what the user already owns, so suggestions do not repeat purchases.',
      demo: true,
    },
    {
      id: 'profile',
      name: 'profile.md',
      path: 'profile.md',
      owner: 'You',
      agent: null,
      cover: 'person',
      updatedAt: now - 1 * DAY,
      rows: [
        ['Name', 'You'],
        ['Timezone', 'Asia/Kolkata'],
        ['Units', 'Metric, with imperial alongside'],
        ['Default helper', 'Fashion Helper'],
      ],
      notes: 'Written by hand. Helpers read this first.',
      demo: true,
    },
    {
      id: 'trip-notes',
      name: 'trip-notes.md',
      path: 'trip/trip-notes.md',
      owner: 'Trip Planner',
      agent: 'trip',
      cover: 'compass',
      updatedAt: now - 7 * DAY,
      rows: [
        ['Trip', 'Lisbon, 12–19 May'],
        ['Flights', 'Window seat, one way via Doha'],
        ['Hotel', 'Confirmed, 7 nights'],
        ['Open', 'Taste tour on the 14th'],
      ],
      notes: 'Keeps bookings and open decisions in one place.',
      demo: true,
    },
    {
      id: 'pantry',
      name: 'pantry.md',
      path: 'pantry.md',
      owner: 'You',
      agent: null,
      cover: 'jar',
      updatedAt: now - 14 * DAY,
      rows: [
        ['Staples', 'Rice, lentils, olive oil, salt'],
        ['Freezer', 'Peas, paneer'],
        ['Avoid', 'Coriander, shellfish'],
        ['Cooking time', 'Under 30 minutes on weekdays'],
      ],
      notes: 'Manual list. The Meal Coach reads it before planning.',
      demo: true,
    },
  ];
}

export function createSeedMessages(): Record<string, Message[]> {
  const messages: Record<string, Message[]> = {
    builder: [
      msg(
        'b1',
        'agent',
        'Describe the helper you need. I draft the plan — you approve it before it goes live.',
        now - 3 * DAY,
      ),
      msg(
        'b2',
        'me',
        'I want a fashion helper. I give it my info, it saves it in my workspace, and it tells me if clothes would look good on me.',
        now - 3 * DAY + MINUTE,
      ),
      msg(
        'b3',
        'agent',
        'Three questions, then a draft. Here is what I inferred — correct anything that is wrong.',
        now - 3 * DAY + 2 * MINUTE,
      ),
      { id: 'b4', from: 'agent', kind: 'card', card: { type: 'draft', draft: fashionDraft }, at: now - 3 * DAY + 3 * MINUTE, demo: true },
      msg(
        'b5',
        'me',
        'Good. Now make one that watches my grocery list and plans meals around my goals.',
        now - 2 * DAY,
      ),
      { id: 'b6', from: 'agent', kind: 'card', card: { type: 'draft', draft: mealDraft }, at: now - 2 * DAY + MINUTE, demo: true },
    ],
    fashion: [
      msg(
        'f1',
        'agent',
        'Send me your details once. I keep them in your workspace and work from them — no need to repeat yourself.',
        now - 2 * DAY,
      ),
      msg(
        'f2',
        'me',
        'I’m 5\'6", athletic build, warm skin tone. Mostly muted neutrals, no bright prints. Budget around ₹4,000 an item.',
        now - 2 * DAY + MINUTE,
      ),
      msg(
        'f3',
        'agent',
        'Saved. I will work from this and update it whenever you tell me something new.',
        now - 2 * DAY + 2 * MINUTE,
      ),
      {
        id: 'f4',
        from: 'agent',
        kind: 'card',
        at: now - 2 * DAY + 2 * MINUTE,
        demo: true,
        card: {
          type: 'memory',
          title: 'Saved to workspace',
          fileName: 'fashion/style-profile.md',
          fileId: 'style-profile',
          rows: [
            ['Height', '5 ft 6 in'],
            ['Build', 'Athletic'],
            ['Palette', 'Muted neutrals'],
          ],
          chips: ['warm skin tone', 'no bright prints', '₹4,000 budget'],
          status: 'saved',
        },
      },
      msg('f5', 'me', 'Would this olive overshirt work with my navy chinos?', now - 1 * DAY),
      { id: 'f6', from: 'agent', kind: 'card', at: now - 1 * DAY + MINUTE, demo: true, card: {
        type: 'info',
        label: 'Verdict',
        text: 'Yes — with one swap. The olive and navy sit in the same muted register, so the shape is doing the work, not the colour.',
        chips: ['Tonal palette', 'Swap shoes — brown, not black', 'Leave the overshirt open'],
      } },
      msg('f7', 'agent', 'Want me to save this as a look in fashion/wardrobe.md?', now - 1 * DAY + 2 * MINUTE),
    ],
    trip: [
      msg(
        't1',
        'agent',
        'Lisbon is confirmed for 12–19 May. Flights are booked; the taste tour on the 14th is still open.',
        now - 2 * DAY,
      ),
      msg('t2', 'me', 'Keep the 14th for the tour. Anything else pending?', now - 2 * DAY + MINUTE),
      msg(
        't3',
        'agent',
        'Nothing is blocked. The only open item is the airport transfer — I can pin it once you choose a time.',
        now - 2 * DAY + 2 * MINUTE,
      ),
    ],
    fitness: [
      msg(
        'g1',
        'agent',
        'Your log from Monday: 42 minutes, three sets of squats, two sets of rows. Holding at the same load this week.',
        now - 3 * DAY,
      ),
      msg('g2', 'me', 'Push rows up a little.', now - 3 * DAY + MINUTE),
      msg('g3', 'agent', 'Rows to 32 kg. Updated in the training log.', now - 3 * DAY + 2 * MINUTE),
    ],
  };
  Object.entries(messages).forEach(([agentId, list]) => {
    const sessionId = `sess-${agentId}-1`;
    list.forEach((message) => {
      message.sessionId = sessionId;
    });
  });
  return messages;
}

export function createSeedSessions(): Record<string, Session[]> {
  const now = Date.now();
  return {
    builder: [{ id: 'sess-builder-1', title: 'First builds', createdAt: now - 3 * DAY, updatedAt: now - 2 * DAY, demo: true }],
    fashion: [{ id: 'sess-fashion-1', title: 'Palette and outfits', createdAt: now - 2 * DAY, updatedAt: now - DAY, demo: true }],
    trip: [{ id: 'sess-trip-1', title: 'Lisbon, May', createdAt: now - 2 * DAY, updatedAt: now - 2 * DAY, demo: true }],
    fitness: [{ id: 'sess-fitness-1', title: 'Weekly log', createdAt: now - 3 * DAY, updatedAt: now - 3 * DAY, demo: true }],
  };
}

export function createSeedState(): AppState {
  return {
    version: SNAPSHOT_VERSION,
    agents: createSeedAgents(),
    files: createSeedFiles(),
    messages: createSeedMessages(),
    sessions: createSeedSessions(),
    activeSessions: {
      builder: 'sess-builder-1',
      fashion: 'sess-fashion-1',
      trip: 'sess-trip-1',
      fitness: 'sess-fitness-1',
    },
    dismissedCards: [],
    mcpServers: [],
    scheduledJobs: [],
    reminders: [],
    auditLog: [],
    runs: [],
    settings: {
      theme: 'light',
      length: 'Balanced',
      defaultAgent: 'fashion',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      baseUrl: DEFAULT_BASE_URL,
      temperature: 0.7,
      maxTokens: 16384,
      topP: 1,
      writes: true,
      confirm: false,
      soundEnabled: true,
      muteAll: false,
      omniEffects: true,
      deviceMode: false,
      energy: 'green',
      agentModels: {},
      customModels: [],
      visualReplies: true,
      alwaysVerifyResponses: false,
      verifierModel: '',
      utilityModel: '',
      reasoningMode: 'auto',
      capabilityPreset: 'balanced',
      historyBudgetTokens: 24000,
      maxToolRounds: 48,
      contextWindowOverride: 0,
      terminalEnabled: true,
      terminalStorageBudgetMB: 2048,
      terminalMaxSessions: 4,
      terminalBrowserAutomation: true,
      terminalBrowserProfile: true,
      terminalEngineAutoUpdatePrompt: true,
    },
  };
}

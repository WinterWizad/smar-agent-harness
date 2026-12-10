/* ==========================================================================
   Agent Deck — app logic
   A phone harness where every conversation is an agent, and one prebuilt
   Agent Builder turns plain-language requests into new agents with a
   workspace of their own. State lives in memory; replies are scripted.
   Illustrations are drawn in code: geometric line work, no stock imagery.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- utils */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var esc = function (str) {
    var amp = String.fromCharCode(38);
    return String(str == null ? '' : str)
      .replace(/&/g, amp + 'amp;')
      .replace(/</g, amp + 'lt;')
      .replace(/>/g, amp + 'gt;')
      .replace(/"/g, amp + 'quot;')
      .replace(/'/g, amp + '#39;');
  };

  /* ---------------------------------------------------------- icon system */
  /* Functional glyphs carry .od-icon and take their size from --od-icon-size.
     The illustrations below are content SVGs and keep their own geometry. */
  var ICON = {
    file: '<svg class="od-icon icon-20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.5h7L18 9v10.5h-11.5z"/><path d="M13.5 4.5V9H18"/></svg>',
    send2: '<svg class="od-icon icon-18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
  };

  /* ------------------------------------------------------- illustration set */
  var ART = {
    builder:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 4.5v15M4.5 12h15M6.9 6.9l10.2 10.2M17.1 6.9 6.9 17.1"/><circle cx="12" cy="12" r="1.6"/></svg>',
    hanger:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5.4" r="1.9"/><path d="M12 7.3v2.8L4.3 16.7a1 1 0 0 0 .6 1.8h14.2a1 1 0 0 0 .6-1.8L12 10.1"/></svg>',
    leaf:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19c0-7 4.6-11 14-11 0 9-4.2 14-11 14H5Z"/><path d="M5 19c3.2-4.2 6.4-6.8 10.2-8.8"/><path d="M10.6 13.4 13 10"/></svg>',
    compass:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7.6"/><path d="M12 6.6 14 12l-2 5.4L10 12z"/><path d="M12 2.6v1.6M12 19.8v1.6M2.6 12h1.6M19.8 12h1.6"/></svg>',
    bars:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6.5 19.5V12M12 19.5V5.5M17.5 19.5v-5"/><path d="M4.5 19.5h15"/></svg>',
    magnifier:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.3"/><path d="M15.6 15.6 20 20"/><path d="M9 9.4h4M9 12.2h3.5"/></svg>',
    ledger:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4.5h9l4 4v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1z"/><path d="M15 4.5v4h4"/><path d="M8.5 13.2l2.2 2.2 4.3-4.3"/></svg>',
    mic:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3.5" width="6" height="10" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v2.5"/></svg>',
    ruler:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8.5" width="18" height="7" rx="1.5"/><path d="M7 8.5v3M11 8.5v4M15 8.5v3"/></svg>',
    person:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8"/></svg>',
    closet:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M12 4v16"/><path d="M9.6 11.6v1.4M14.4 11.6v1.4"/></svg>',
    jar:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8.2 8h7.6l-.7 11.1a1.5 1.5 0 0 1-1.5 1.4h-3.2a1.5 1.5 0 0 1-1.5-1.4L8.2 8z"/><path d="M7.2 8h9.6"/><path d="M9.6 5.6h4.8"/></svg>',
    empty:
      '<svg viewBox="0 0 96 80" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="44" cy="40" r="26" fill="currentColor" opacity=".07" stroke="none"/><path d="M32 28h22M32 35h15M32 42h19"/><path d="M64 26c.5 2 1 2.5 3 3-2 .5-2.5 1-3 3-.5-2-1-2.5-3-3 2-.5 2.5-1 3-3z"/></svg>'
  };

  /* Garment illustrations — larger, for the outfit suggestions. */
  var GARMENT = {
    shirt:
      '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 18 32 9l10 9-4.5 6.5V53H26.5V24.5z"/><path d="M28 14.5 32 19l4-4.5"/><path d="M32 19v34"/><circle cx="35" cy="27" r=".9" fill="currentColor" stroke="none"/><circle cx="35" cy="34" r=".9" fill="currentColor" stroke="none"/></svg>',
    tee:
      '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M19 16 32 9l13 7 2 7-7 4v26H24V27l-7-4z"/><path d="M27.5 13.5 32 18l4.5-4.5"/><path d="M24 49h16"/></svg>',
    shoe:
      '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 44h36v6H12z"/><path d="M12 44c0-8 5-12 9-18l6 8 13 6 8 4"/><path d="M27.5 34.5 32 38M23.5 39 28 42.5"/></svg>'
  };

  /* ---------------------------------------------------------------- state */
  var state = {
    screen: 'chats',
    previousScreen: 'chats',
    activeAgent: null,
    activeFile: null,
    settings: {
      writes: true,
      confirm: false,
      defaultAgent: 'fashion',
      length: 'Balanced',
      theme: 'light',
      provider: 'openai',
      model: 'gpt-4o-mini',
      temperature: 0.7,
      maxTokens: 2048,
      topP: 1.0,
      apiKeys: {
        openai: '',
        anthropic: '',
        google: '',
        local: '',
        custom: ''
      },
      agentModels: {}
    },
    agents: [
      {
        id: 'builder', name: 'Agent Builder', art: 'builder', portrait: 'portrait-builder.png', theme: 'slate',
        role: 'Builds agents with you', time: '09:12', unread: 2, type: 'system'
      },
      {
        id: 'fashion', name: 'Fashion Helper', art: 'hanger', portrait: 'portrait-fashion.png', theme: 'dusk',
        role: 'Style advice from your workspace', time: '08:47', unread: 0, type: 'agent',
        memory: 3
      },
      {
        id: 'trip', name: 'Trip Planner', art: 'compass', portrait: 'portrait-trip.png', theme: 'ocean',
        role: 'Itineraries, bookings, packing lists', time: 'Yesterday', unread: 0, type: 'agent',
        memory: 1
      },
      {
        id: 'fitness', name: 'Fitness Coach', art: 'bars', portrait: 'portrait-fitness.png', theme: 'flint',
        role: 'Training plans and log review', time: 'Mon', unread: 0, type: 'agent',
        memory: 2
      }
    ],
    files: [
      {
        id: 'style-profile', name: 'style-profile.md', owner: 'Fashion Helper', updated: '2 min ago',
        size: '1.4 KB', agent: 'fashion', cover: 'hanger',
        rows: [
          ['Height', '5 ft 6 in (168 cm)'],
          ['Build', 'Athletic'],
          ['Skin tone', 'Warm'],
          ['Palette', 'Muted neutrals — olive, oat, slate'],
          ['Avoid', 'Bright prints, high-contrast checks'],
          ['Budget', 'About ₹4,000 per item']
        ],
        notes: 'Updated from the chat on 9 Dec. Palette narrowed to muted neutrals after the navy overshirt.'
      },
      {
        id: 'measurements', name: 'measurements.md', owner: 'Fashion Helper', updated: '2 min ago',
        size: '0.9 KB', agent: 'fashion', cover: 'ruler',
        rows: [
          ['Chest', '34 in'],
          ['Waist', '29 in'],
          ['Shoulder', '15.5 in'],
          ['Inseam', '30 in'],
          ['Shirt size', 'M'],
          ['Shoe', '9 UK']
        ],
        notes: 'Taken from the measuring guide the user shared. Re-measure if the fit changes.'
      },
      {
        id: 'wardrobe', name: 'wardrobe.md', owner: 'Fashion Helper', updated: '3 days ago',
        size: '2.2 KB', agent: 'fashion', cover: 'closet',
        rows: [
          ['Owned', '12 items tracked'],
          ['Works well', 'Unstructured overshirts, straight-leg chinos'],
          ['Avoid', 'Slim through the body'],
          ['Laundry state', 'All clean as of 6 Dec']
        ],
        notes: 'Index of what the user already owns, so suggestions do not repeat purchases.'
      },
      {
        id: 'profile', name: 'profile.md', owner: 'You', updated: '1 day ago',
        size: '0.5 KB', agent: null, cover: 'person',
        rows: [
          ['Name', 'You'],
          ['Timezone', 'Asia/Kolkata'],
          ['Units', 'Metric, with imperial alongside'],
          ['Default agent', 'Fashion Helper']
        ],
        notes: 'Written by hand. Agents read this first.'
      },
      {
        id: 'trip-notes', name: 'trip-notes.md', owner: 'Trip Planner', updated: '1 week ago',
        size: '1.6 KB', agent: 'trip', cover: 'compass',
        rows: [
          ['Trip', 'Lisbon, 12–19 May'],
          ['Flights', 'Window seat, one way via Doha'],
          ['Hotel', 'Confirmed, 7 nights'],
          ['Open', 'Taste tour on the 14th']
        ],
        notes: 'Keeps bookings and open decisions in one place.'
      },
      {
        id: 'pantry', name: 'pantry.md', owner: 'You', updated: '2 weeks ago',
        size: '0.8 KB', agent: null, cover: 'jar',
        rows: [
          ['Staples', 'Rice, lentils, olive oil, salt'],
          ['Freezer', 'Peas,Paneer'],
          ['Avoid', 'Coriander, shellfish'],
          ['Cooking time', 'Under 30 minutes on weekdays']
        ],
        notes: 'Manual list. The Meal Coach reads it before planning.'
      }
    ],
    templates: [
      { id: 'tpl-meal', name: 'Meal Prep Coach', art: 'leaf', portrait: 'portrait-mealprep.png', theme: 'moss', agentId: 'mealprep', note: 'Plans meals from your pantry and goals' },
      { id: 'tpl-research', name: 'Research Scout', art: 'magnifier', portrait: 'portrait-research.png', theme: 'sand', agentId: 'research', note: 'Reads sources and returns a brief' },
      { id: 'tpl-finance', name: 'Ledger Reviewer', art: 'ledger', portrait: 'portrait-ledger.png', theme: 'ember', agentId: 'ledger', note: 'Reads statements and flags mismatches' },
      { id: 'tpl-notes', name: 'Voice Notes', art: 'mic', portrait: 'portrait-notes.png', theme: 'midnight', agentId: 'notes', note: 'Turns voice notes into action items' }
    ],
    messages: {},
    filter: ''
  };

  /* Provider & model definitions */
  var PROVIDERS = [
    { id: 'openai', name: 'OpenAI', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'], params: ['temperature', 'maxTokens', 'topP'] },
    { id: 'anthropic', name: 'Anthropic', models: ['claude-3-5-sonnet', 'claude-3-5-haiku', 'claude-3-opus', 'claude-3-sonnet'], params: ['temperature', 'maxTokens', 'topP'] },
    { id: 'google', name: 'Google', models: ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-1.0-pro'], params: ['temperature', 'maxTokens', 'topP'] },
    { id: 'local', name: 'Local (Ollama)', models: ['llama3.1:8b', 'llama3.1:70b', 'mistral:7b', 'qwen2.5:7b'], params: ['temperature', 'maxTokens', 'topP'] },
    { id: 'custom', name: 'Custom Endpoint', models: ['custom-model'], params: ['temperature', 'maxTokens', 'topP'] }
  ];

  function providerById(id) {
    for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i];
    return PROVIDERS[0];
  }

  function modelsForProvider(providerId) {
    var p = providerById(providerId);
    return p.models;
  }

  function paramDefaultsForProvider(providerId) {
    return { temperature: 0.7, maxTokens: 2048, topP: 1.0 };
  }

  /* ----------------------------------------------------------- identity */
  var ID_FACES = [
    'circle', 'rounded-square', 'hexagon', 'shield', 'droplet', 'leaf', 'bolt', 'book'
  ];
  var ID_EYES = [
    'dot', 'hline', 'vline', 'cross', 'chevron', 'arc', 'spark', 'ring', 'slash', 'wave'
  ];
  var ID_ACCENTS = [
    'triangle', 'square', 'circle', 'dash', 'dot', 'wedge'
  ];
  var ID_THEMES = [
    'slate', 'ocean', 'forest', 'dusk', 'sand', 'midnight', 'moss', 'flint', 'pearl', 'ember'
  ];
  var ID_PATTERNS = [
    'solid', 'stripe', 'dotgrid', 'crosshatch', 'concentric', 'noise'
  ];
  var ID_SALT = 'smar';

  function hashStr(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return h;
  }

  function pickFrom(pool, key) {
    var h = Math.abs(hashStr(key + ID_SALT));
    return pool[h % pool.length];
  }

  function facePath(face) {
    switch (face) {
      case 'circle': return '<circle cx="24" cy="24" r="20" fill="var(--id-fg)"/>';
      case 'rounded-square': return '<rect x="4" y="4" width="40" height="40" rx="8" fill="var(--id-fg)"/>';
      case 'hexagon': return '<polygon points="24,4 44,24 44,44 24,64 4,44 4,24" fill="var(--id-fg)"/>';
      case 'shield': return '<path d="M24 4 L44 24 L44 44 L24 60 L4 44 L4 24 Z" fill="var(--id-fg)"/>';
      case 'droplet': return '<path d="M24 4 Q20 4 16 10 Q12 16 12 24 Q12 32 18 40 Q24 56 30 40 Q36 32 36 24 Q36 16 32 10 Q28 4 24 4 Z" fill="var(--id-fg)"/>';
      case 'leaf': return '<path d="M24 4 Q14 24 24 44 Q34 24 24 4 Z" fill="var(--id-fg)"/>';
      case 'bolt': return '<path d="M30 8 L14 24 L22 24 L14 40 L30 40 L22 56 Z" fill="var(--id-fg)"/>';
      case 'book': return '<path d="M8 8 L44 8 L44 40 L8 40 Z M8 8 L4 16 L4 40 L8 40" fill="none" stroke="var(--id-fg)" stroke-width="2" stroke-linejoin="round"/>';
      default: return '<circle cx="24" cy="24" r="20" fill="var(--id-fg)"/>';
    }
  }

  function eyePath(eyes) {
    switch (eyes) {
      case 'dot': return '<circle cx="18" cy="20" r="2" fill="var(--id-accent)"/><circle cx="30" cy="20" r="2" fill="var(--id-accent)"/>';
      case 'hline': return '<path d="M16 20 h12 M16 20 h2" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round"/>';
      case 'vline': return '<path d="M18 16 v4 M18 20 v4 M30 16 v4 M30 20 v4" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round"/>';
      case 'cross': return '<path d="M17 16 L19 20 L17 24 M31 16 L29 20 L31 24" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round"/>';
      case 'chevron': return '<path d="M16 20 L18 18 L20 20 M32 20 L30 18 L28 20" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
      case 'arc': return '<path d="M16 20 Q18 16 20 20 M28 20 Q30 16 32 20" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round"/>';
      case 'spark': return '<path d="M16 18 L18 22 L14 22 L18 18 M32 18 L30 22 L34 22 L30 18" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
      case 'ring': return '<circle cx="18" cy="20" r="2" fill="none" stroke="var(--id-accent)" stroke-width="1.5"/><circle cx="30" cy="20" r="2" fill="none" stroke="var(--id-accent)" stroke-width="1.5"/>';
      case 'slash': return '<path d="M16 16 L20 24 M28 16 L24 24" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round"/>';
      case 'wave': return '<path d="M16 20 Q18 16 20 20 Q22 24 24 20 M28 20 Q30 16 32 20 Q34 24 36 20" stroke="var(--id-accent)" stroke-width="2" stroke-linecap="round"/>';
      default: return '<circle cx="24" cy="20" r="2" fill="var(--id-accent)"/>';
    }
  }

  function accentPath(accent) {
    switch (accent) {
      case 'triangle': return '<polygon points="40,4 52,16 40,28" fill="var(--id-accent)"/>';
      case 'square': return '<rect x="40" y="4" width="12" height="12" fill="var(--id-accent)"/>';
      case 'circle': return '<circle cx="46" cy="10" r="6" fill="var(--id-accent)"/>';
      case 'dash': return '<path d="M40 8 h12" stroke="var(--id-accent)" stroke-width="3" stroke-linecap="round"/>';
      case 'dot': return '<circle cx="46" cy="8" r="4" fill="var(--id-accent)"/>';
      case 'wedge': return '<path d="M40 4 L52 16 L40 16 Z" fill="var(--id-accent)"/>';
      default: return '<circle cx="46" cy="8" r="4" fill="var(--id-accent)"/>';
    }
  }

  function patternFill(pattern) {
    var swatches = '';
    switch (pattern) {
      case 'stripe':
        swatches = '<rect x="0" y="0" width="8" height="100%" fill="var(--id-fg)" opacity=".15"/><rect x="8" y="0" width="8" height="100%" fill="none"/>';
        break;
      case 'dotgrid':
        swatches = '<circle cx="4" cy="4" r="1.5" fill="var(--id-fg)" opacity=".2"/><circle cx="12" cy="12" r="1.5" fill="var(--id-fg)" opacity=".2"/><circle cx="4" cy="20" r="1.5" fill="var(--id-fg)" opacity=".2"/><circle cx="12" cy="28" r="1.5" fill="var(--id-fg)" opacity=".2"/>';
        break;
      case 'crosshatch':
        swatches = '<path d="M0 0 L16 16 M16 0 L0 16" stroke="var(--id-fg)" stroke-width="1" opacity=".15"/>';
        break;
      case 'concentric':
        swatches = '<circle cx="8" cy="16" r="2" fill="none" stroke="var(--id-fg)" stroke-width="1" opacity=".15"/><circle cx="8" cy="16" r="5" fill="none" stroke="var(--id-fg)" stroke-width="1" opacity=".1"/>';
        break;
      case 'noise':
        swatches = '<rect x="0" y="0" width="4" height="4" fill="var(--id-fg)" opacity=".1"/><rect x="4" y="4" width="4" height="4" fill="var(--id-fg)" opacity=".1"/><rect x="8" y="0" width="4" height="4" fill="var(--id-fg)" opacity=".1"/><rect x="12" y="4" width="4" height="4" fill="var(--id-fg)" opacity=".1"/>';
        break;
      default:
        swatches = '<rect width="100%" height="100%" fill="var(--id-fg)" opacity=".1"/>';
    }
    return swatches;
  }

  function composeAvatar(agentId, artKey) {
    var isBuilder = agentId === 'builder';
    var face = isBuilder ? 'hexagon' : pickFrom(ID_FACES, agentId + '-face');
    var eyes = isBuilder ? 'spark' : pickFrom(ID_EYES, agentId + '-eyes');
    var accent = isBuilder ? 'circle' : pickFrom(ID_ACCENTS, agentId + '-accent');
    var theme = isBuilder ? 'slate' : pickFrom(ID_THEMES, agentId + '-theme');
    var pattern = isBuilder ? 'solid' : pickFrom(ID_PATTERNS, agentId + '-pattern');

    return '' +
      '<span class="avatar identity-face identity-theme-' + theme + '" aria-hidden="true">' +
        '<svg viewBox="0 0 100 100">' +
          '<defs>' +
            '<pattern id="pat-' + agentId + '" x="0" y="0" width="16" height="16" patternUnits="userSpaceOnUse">' +
              patternFill(pattern) +
            '</pattern>' +
          '</defs>' +
          '<rect width="100%" height="100%" fill="var(--id-bg)"/>' +
          (pattern !== 'solid' ? '<rect width="100%" height="100%" fill="url(#pat-' + agentId + ')"/>' : '') +
          facePath(face) +
          eyePath(eyes) +
          accentPath(accent) +
        '</svg>' +
      '</span>';
  }

  function agentPortrait(agent) {
    if (!agent.portrait) return null;
    return '' +
      '<span class="avatar avatar-lg portrait-face" aria-hidden="true">' +
        '<img class="portrait-img" src="assets/illustrations/' + esc(agent.portrait) + '" alt="' + esc(agent.name) + '" loading="lazy" />' +
      '</span>';
  }

  function avatarHTML(agent) {
    var portrait = agentPortrait(agent);
    if (portrait) return portrait;
    return composeAvatar(agent.id, agent.art);
  }

  function fileCoverHTML(file) {
    var id = file.id || file.name;
    var isAgentOwned = file.agent ? true : false;
    var face = isAgentOwned ? pickFrom(ID_FACES, id + '-face') : 'rounded-square';
    var eyes = isAgentOwned ? pickFrom(ID_EYES, id + '-eyes') : 'dot';
    var accent = isAgentOwned ? pickFrom(ID_ACCENTS, id + '-accent') : 'dash';
    var theme = isAgentOwned ? pickFrom(ID_THEMES, id + '-theme') : 'slate';
    var pattern = isAgentOwned ? pickFrom(ID_PATTERNS, id + '-pattern') : 'stripe';

    return '' +
      '<span class="file-cover identity-face identity-theme-' + theme + '" aria-hidden="true">' +
        '<svg viewBox="0 0 48 48">' +
          '<defs>' +
            '<pattern id="patfile-' + id + '" x="0" y="0" width="16" height="16" patternUnits="userSpaceOnUse">' +
              patternFill(pattern) +
            '</pattern>' +
          '</defs>' +
          '<rect width="100%" height="100%" fill="var(--id-bg)"/>' +
          (pattern !== 'solid' ? '<rect width="100%" height="100%" fill="url(#patfile-' + id + ')"/>' : '') +
          facePath(face) +
          eyePath(eyes) +
          accentPath(accent) +
        '</svg>' +
      '</span>';
  }

  function docCoverHTML(file) {
    return fileCoverHTML(file);
  }

  /* --------------------------------------------------------------- content */
  function specRows(spec) {
    return spec.map(function (row) {
      return '<div class="spec-row"><span class="spec-key">' + esc(row[0]) + '</span><span class="spec-val">' + esc(row[1]) + '</span></div>';
    }).join('');
  }

  function draftCard(opts) {
    return '' +
      '<div class="agent-card">' +
        '<div class="card-head">' +
          '<span class="card-head-label">Draft spec</span>' +
          '<span class="card-status">' + esc(opts.status) + '</span>' +
        '</div>' +
        '<div class="card-body">' +
          '<h3 class="card-title">' + esc(opts.name) + '</h3>' +
          '<div class="spec-rows">' + specRows(opts.rows) + '</div>' +
        '</div>' +
        '<div class="card-actions">' +
          '<button class="btn btn-sm" type="button" data-act="edit-spec" data-agent="' + esc(opts.agentId) + '">Edit spec</button>' +
          '<button class="btn btn-sm btn-primary" type="button" data-act="approve" data-agent="' + esc(opts.agentId) + '">' + esc(opts.action) + '</button>' +
        '</div>' +
      '</div>';
  }

  function memoryCard() {
    var rows = [
      ['Height', '5 ft 6 in'],
      ['Build', 'Athletic'],
      ['Palette', 'Muted neutrals']
    ];
    return '' +
      '<div class="agent-card">' +
        '<div class="card-head">' +
          '<span class="card-head-label">Saved to workspace</span>' +
          '<span class="card-status">style-profile.md</span>' +
        '</div>' +
        '<div class="card-body">' +
          '<div class="spec-rows">' + specRows(rows) + '</div>' +
          '<div class="chip-row">' +
            '<span class="chip">warm skin tone</span>' +
            '<span class="chip">no bright prints</span>' +
            '<span class="chip">₹4,000 budget</span>' +
          '</div>' +
        '</div>' +
        '<div class="card-actions">' +
          '<button class="btn btn-sm" type="button" data-act="open-file" data-file="style-profile">Open file</button>' +
        '</div>' +
      '</div>';
  }

  function verdictCard() {
    return '' +
      '<div class="verdict">' +
        '<span class="verdict-label">Verdict</span>' +
        '<p class="verdict-text">Yes — with one swap. The olive and navy sit in the same muted register, so the shape is doing the work, not the colour.</p>' +
        '<div class="chip-row">' +
          '<span class="chip chip-accent">Tonal palette</span>' +
          '<span class="chip">Swap shoes — brown, not black</span>' +
          '<span class="chip">Leave the overshirt open</span>' +
        '</div>' +
      '</div>';
  }

  function outfitCard() {
    var items = [
      { g: GARMENT.shirt, name: 'Olive overshirt', note: 'Keep — reads right over navy' },
      { g: GARMENT.tee, name: 'Ecru tee', note: 'Swap in — lifts the neckline' },
      { g: GARMENT.shoe, name: 'Brown derby', note: 'Swap in — grounds the olive' }
    ];
    return '' +
      '<div class="agent-card">' +
        '<div class="card-head"><span class="card-head-label">Three adjustments</span></div>' +
        '<div class="card-body">' +
          '<div class="outfits">' +
            items.map(function (it) {
              return '<div class="outfit"><span class="outfit-figure">' + it.g + '</span>' +
                '<span class="outfit-name">' + esc(it.name) + '</span>' +
                '<span class="outfit-note">' + esc(it.note) + '</span></div>';
            }).join('') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  state.messages.builder = [
    { from: 'agent', text: 'Describe the agent you need. I draft the spec — you approve it before it goes live.' },
    { from: 'me', text: 'I want a fashion helper. I give it my info, it saves it in my workspace, and it tells me if clothes would look good on me.' },
    { from: 'agent', text: 'Three questions, then a draft. Here is what I inferred — correct anything that is wrong.' },
    {
      from: 'agent', card: draftCard({
        name: 'Fashion Helper',
        agentId: 'fashion',
        status: 'Approved · live',
        action: 'Open chat',
        rows: [
          ['Role', 'Personal style assistant'],
          ['Memory', 'Your workspace files, only what you approve'],
          ['Tools', 'Photo check, wardrobe lookup, notes'],
          ['Access', 'Reads workspace · writes on request'],
          ['Tone', 'Direct — never flattering']
        ]
      })
    },
    { from: 'me', text: 'Good. Now make one that watches my grocery list and plans meals around my goals.' },
    {
      from: 'agent', card: draftCard({
        name: 'Meal Coach',
        agentId: 'meal',
        status: 'Draft',
        action: 'Approve & create',
        rows: [
          ['Role', 'Meal planning around your goals'],
          ['Memory', 'pantry.md, meal-plan.md'],
          ['Tools', 'Pantry scan, weekly plan, shopping list'],
          ['Access', 'Reads workspace · writes the plan'],
          ['Tone', 'Practical, short lists']
        ]
      })
    }
  ];

  state.messages.fashion = [
    { from: 'agent', text: 'Send me your details once. I keep them in your workspace and work from them — no need to repeat yourself.' },
    { from: 'me', text: "I’m 5'6\", athletic build, warm skin tone. Mostly muted neutrals, no bright prints. Budget around ₹4,000 an item." },
    { from: 'agent', text: 'Saved. I will work from this and update it whenever you tell me something new.' },
    { from: 'agent', card: memoryCard() },
    { from: 'me', text: 'Would this olive overshirt work with my navy chinos?' },
    { from: 'agent', text: 'Yes — with one swap. The olive and navy sit in the same muted register, so the shape is doing the work, not the colour.' },
    { from: 'agent', card: verdictCard() },
    { from: 'agent', card: outfitCard() },
    { from: 'agent', text: 'Want me to save this as a look in wardrobe.md?' }
  ];

  state.messages.trip = [
    { from: 'agent', text: 'Lisbon is confirmed for 12–19 May. Flights are booked; the taste tour on the 14th is still open.' },
    { from: 'me', text: 'Keep the 14th for the tour. Anything else pending?' },
    { from: 'agent', text: 'Nothing is blocked. The only open item is the airport transfer — I can pin it once you choose a time.' }
  ];

  state.messages.fitness = [
    { from: 'agent', text: 'Your log from Monday: 42 minutes, three sets of squats, two sets of rows. Holding at the same load this week.' },
    { from: 'me', text: 'Push rows up a little.' },
    { from: 'agent', text: 'Rows to 32 kg. Updated in the training log.' }
  ];

  /* -------------------------------------------------------------- lookups */
  function agentById(id) {
    for (var i = 0; i < state.agents.length; i++) {
      if (state.agents[i].id === id) return state.agents[i];
    }
    return null;
  }
  function fileById(id) {
    for (var i = 0; i < state.files.length; i++) {
      if (state.files[i].id === id) return state.files[i];
    }
    return null;
  }
  function visibleAgents() {
    var q = state.filter.trim().toLowerCase();
    return state.agents.filter(function (a) {
      if (a.id === 'builder') return false; // the builder lives in the hero card
      if (!q) return true;
      return a.name.toLowerCase().indexOf(q) !== -1 || a.role.toLowerCase().indexOf(q) !== -1;
    });
  }
  function totalSize() {
    var kb = state.files.reduce(function (sum, f) {
      var m = /([\d.]+)\s*KB/.exec(f.size);
      return sum + (m ? parseFloat(m[1]) : 0);
    }, 0);
    return kb.toFixed(1) + ' KB';
  }

  /* -------------------------------------------------------------- screens */
  function showScreen(name) {
    if (state.screen !== name) state.previousScreen = state.screen;
    state.screen = name;
    $$('.screen').forEach(function (screen) {
      screen.hidden = screen.id !== 'screen-' + name;
    });
    $('#app').classList.toggle('is-immersive', name === 'chat' || name === 'file');
    $$('.tab').forEach(function (tab) {
      var tabName = tab.getAttribute('data-tab');
      var owns = tabName === name || (name === 'chat' && tabName === 'chats') || (name === 'file' && tabName === 'workspace');
      if (owns) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    if (name === 'chats') renderChats();
    if (name === 'build') renderBuild();
    if (name === 'workspace') renderWorkspace();
    if (name === 'settings') renderSettings();
    if (name === 'chat') renderChat();
    if (name === 'file') renderFile();
    var body = $('.screen:not([hidden]) .od-scroll');
    if (body) body.scrollTop = 0;
  }

  /* --- chats ---------------------------------------------------------- */
  function chatRow(agent) {
    var preview = previewFor(agent.id);
    return '' +
      '<li>' +
        '<button class="chat-row" type="button" data-act="open-chat" data-agent="' + esc(agent.id) + '">' +
          avatarHTML(agent) +
          '<span class="chat-row-main">' +
            '<span class="chat-row-name">' + esc(agent.name) + '</span>' +
            '<span class="chat-row-preview od-truncate">' + esc(preview) + '</span>' +
          '</span>' +
          '<span class="chat-row-side">' +
            '<span class="chat-row-time">' + esc(agent.time || '') + '</span>' +
            (agent.unread ? '<span class="unread">' + agent.unread + '</span>' : '') +
          '</span>' +
        '</button>' +
      '</li>';
  }

  function previewFor(id) {
    var msgs = state.messages[id];
    if (!msgs || !msgs.length) return 'No messages yet';
    var last = msgs[msgs.length - 1];
    if (last.card) return 'Drafted a spec for you';
    return last.text;
  }

  function templateCard(tpl) {
    return '<button class="template-card" type="button" data-act="tpl-preview" data-tpl="' + esc(tpl.id) + '">' +
      '<span class="template-art" aria-hidden="true">' + (ART[tpl.art] || ART.builder) + '</span>' +
      '<span class="template-name">' + esc(tpl.name) + '</span>' +
      '<span class="template-note">' + esc(tpl.note) + '</span>' +
    '</button>';
  }

  function renderChats() {
    var list = visibleAgents();
    var listEl = $('#chat-list');
    if (!listEl) return;
    if (!list.length) {
      listEl.innerHTML = '<li><div class="empty-state">' +
        '<span class="empty-art" aria-hidden="true">' + ART.empty + '</span>' +
        '<p class="empty-state-title">No agents match</p>' +
        '<p class="empty-state-copy">Try another name, or clear the search to see all conversations.</p>' +
        '</div></li>';
    } else {
      listEl.innerHTML = list.map(chatRow).join('');
    }
    var builder = agentById('builder');
    var badge = $('#builder-unread');
    if (badge && builder) {
      badge.textContent = builder.unread || '';
      badge.hidden = !builder.unread;
    }
    var rail = $('#suggest-rail');
    if (rail) rail.innerHTML = state.templates.map(templateCard).join('');
  }

  /* --- build ---------------------------------------------------------- */
  function renderBuild() {
    var rail = $('#template-rail');
    if (rail) rail.innerHTML = state.templates.map(templateCard).join('');
    var own = $('#your-agents');
    if (own) {
      var created = state.agents.filter(function (a) { return a.type === 'agent'; });
      own.innerHTML = created.map(function (a) {
        return '<li><button class="chat-row" type="button" data-act="open-chat" data-agent="' + esc(a.id) + '">' +
          avatarHTML(a) +
          '<span class="chat-row-main">' +
            '<span class="chat-row-name">' + esc(a.name) + '</span>' +
            '<span class="chat-row-preview od-truncate">' + esc(a.role) + '</span>' +
          '</span>' +
          '<span class="chat-row-side">' +
            '<span class="chat-row-time">' + (a.memory || 0) + ' files</span>' +
          '</span>' +
        '</button></li>';
      }).join('');
    }
    var count = $('#build-count');
    if (count) {
      var n = state.agents.filter(function (a) { return a.type === 'agent'; }).length;
      count.textContent = n + (n === 1 ? ' agent' : ' agents');
    }
  }

  /* --- chat ----------------------------------------------------------- */
  var QUICK = {
    fashion: ['Outfit for Friday', 'What did you save?', 'Check this photo'],
    builder: ['Make it more casual', 'Add a memory rule', 'Start over'],
    trip: ['What is pending?', 'Pack the bag', 'Change the dates'],
    fitness: ['Log a session', 'Next week', 'Show the plan'],
    meal: ['Plan the week', 'What is in the pantry?', 'Shopping list']
  };

  function scriptedReply(agentId, text, attachments) {
    var t = (text || '').toLowerCase();
    var attachNote = '';
    if (attachments && attachments.length) {
      var names = attachments.map(function (a) { return a.name; }).join(', ');
      attachNote = ' I received ' + names + '.';
    }
    if (agentId === 'fashion') {
      if (t.indexOf('friday') !== -1) return 'Friday is the mild one — 28°C and bright after noon. Keep it light: ecru tee, olive overshirt worn open, straight-leg chino. I will hold the brown derby.' + attachNote;
      if (t.indexOf('saved') !== -1 || t.indexOf('workspace') !== -1) return 'Your workspace holds style-profile.md, measurements.md and wardrobe.md. I wrote the last one three days ago, so the indexes may have drifted.' + attachNote;
      if (t.indexOf('photo') !== -1 || t.indexOf('look') !== -1) return 'Send the photo and I will read it against your measurements and palette — I will say plainly if it does not work.' + attachNote;
      return 'Noted. I have that in your workspace now, so it holds for the next time you ask.' + attachNote;
    }
    if (agentId === 'builder') {
      if (t.indexOf('casual') !== -1) return 'I will loosen the tone in the draft — shorter answers, less polish, same memory rules.' + attachNote;
      if (t.indexOf('memory') !== -1) return 'Memory rule added: this agent reads only the files you list, and writes only when you approve.' + attachNote;
      return 'Draft updated. Review it above, then approve when it reads right.' + attachNote;
    }
    if (agentId === 'trip') {
      if (t.indexOf('pack') !== -1) return 'Seven nights in Lisbon in May: light layers, one jacket for the cool evenings, comfortable shoes for the hills.' + attachNote;
      return 'Nothing is blocked. The only open item is the airport transfer — I can pin it once you choose a time.' + attachNote;
    }
    if (agentId === 'fitness') {
      if (t.indexOf('log') !== -1) return 'Logged. 42 minutes, three sets of squats, two sets of rows at 32 kg.' + attachNote;
      return 'Holding the same load this week and adding one set to rows.' + attachNote;
    }
    if (agentId === 'meal') {
      if (t.indexOf('pantry') !== -1) return 'From pantry.md: rice, lentils, olive oil, paneer, peas. No shellfish, no coriander.' + attachNote;
      if (t.indexOf('shopping') !== -1) return 'Shopping list ready: paneer, peas, tomatoes, lemon, cumin, coriander — leave the last out.' + attachNote;
      return 'Week plan drafted around your pantry and 30-minute limit. Say the word and I will write it to meal-plan.md.' + attachNote;
    }
    return 'Understood — logged in your workspace.' + attachNote;
  }

  function renderChat() {
    var agent = agentById(state.activeAgent);
    if (!agent) { showScreen('chats'); return; }
    $('#chat-avatar').innerHTML = avatarHTML(agent);
    $('#chat-name').textContent = agent.name;
    $('#chat-sub').textContent = agent.role;
    $('#screen-chat').setAttribute('data-chat-theme', agent.theme || 'slate');
    $('#composer-input').setAttribute('placeholder', 'Message ' + agent.name);
    var msgs = state.messages[agent.id] || [];
    var thread = $('#chat-thread');
    thread.innerHTML =
      '<span class="day-sep">Today</span>' +
      msgs.map(function (m) {
        if (m.card) return m.card;
        var cls = m.from === 'me' ? 'bubble bubble-me' : 'bubble bubble-agent';
        var body = esc(m.text);
        if (m.attachments && m.attachments.length) {
          body += '<div class="msg-attachments">' +
            m.attachments.map(function (a) {
              if (/^image\//.test(a.type || '')) {
                return '<img src="' + a.src + '" alt="' + esc(a.name) + '" class="msg-img" />';
              }
              return '<div class="msg-file">' +
                '<svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
                '<span>' + esc(a.name) + '</span>' +
              '</div>';
            }).join('') +
            '</div>';
        }
        return '<p class="' + cls + '">' + body + '</p>';
      }).join('');
    var quick = $('#quick-row');
    var chips = QUICK[agent.id] || [];
    if (chips.length) {
      quick.hidden = false;
      quick.innerHTML = chips.map(function (c) {
        return '<button class="quick-btn" type="button" data-act="quick" data-text="' + esc(c) + '">' + esc(c) + '</button>';
      }).join('');
    } else {
      quick.hidden = true;
      quick.innerHTML = '';
    }
    var scroller = $('#chat-scroll');
    scroller.scrollTop = scroller.scrollHeight;
  }

  /* --- workspace ------------------------------------------------------ */
  function renderWorkspace() {
    var list = $('#file-list');
    if (!list) return;
    $('#stat-files').textContent = state.files.length;
    $('#stat-size').textContent = totalSize();
    list.innerHTML = state.files.map(function (f) {
      return '<li><button class="file-row" type="button" data-act="open-file" data-file="' + esc(f.id) + '">' +
        fileCoverHTML(f) +
        '<span class="file-main">' +
          '<span class="file-name">' + esc(f.name) + '</span>' +
          '<span class="file-owner od-truncate">' + esc(f.owner) + ' · ' + esc(f.updated) + '</span>' +
        '</span>' +
        '<span class="file-side"><span class="file-size">' + esc(f.size) + '</span></span>' +
      '</button></li>';
    }).join('');
  }

  /* --- file ----------------------------------------------------------- */
  function renderFile() {
    var file = fileById(state.activeFile);
    if (!file) { showScreen('workspace'); return; }
    $('#file-name').textContent = file.name;
    $('#file-meta').textContent = 'Written by ' + file.owner + ' · ' + file.updated;
    var body = $('#file-body');
    body.innerHTML =
      '<div class="doc">' +
        docCoverHTML(file) +
        '<h2 class="doc-title">' + esc(file.name.replace('.md', '')) + '</h2>' +
        '<p class="doc-lede">Kept in your workspace so every agent you build can read the same facts.</p>' +
        '<div class="doc-rows">' +
          file.rows.map(function (row) {
            return '<div class="doc-row"><span class="doc-key">' + esc(row[0]) + '</span><span class="doc-val">' + esc(row[1]) + '</span></div>';
          }).join('') +
        '</div>' +
        '<p class="doc-section-title">Agent notes</p>' +
        '<div class="doc-note" id="file-notes">' + esc(file.notes || 'No notes yet.') + '</div>' +
        '<div class="source-line">' + ICON.send2 + '<span>Read by ' + (file.agent ? (agentById(file.agent) || {}).name || file.owner : 'you') + ' and any agent you approve.</span></div>' +
        '<button class="btn btn-block" type="button" data-act="edit-file">Edit notes</button>' +
      '</div>';
  }

  /* --- settings ------------------------------------------------------- */
  function renderSettings() {
    var filesCount = $('#settings-files');
    if (filesCount) filesCount.textContent = state.files.length + ' files';

    var def = $('#default-agent-value');
    if (def) {
      var a = agentById(state.settings.defaultAgent);
      def.textContent = a ? a.name : 'Fashion Helper';
    }

    // Theme & length segments
    $$('.seg').forEach(function (seg) {
      var kind = seg.getAttribute('data-seg');
      $$('.seg-btn', seg).forEach(function (btn) {
        var on = kind === 'theme'
          ? btn.getAttribute('data-value') === state.settings.theme
          : kind === 'length'
          ? btn.getAttribute('data-value') === state.settings.length
          : false;
        btn.classList.toggle('is-on', on);
      });
    });

    // Provider value
    var provEl = $('#provider-value');
    var prov = providerById(state.settings.provider);
    if (provEl) provEl.textContent = prov.name;

    // Model value
    var modelEl = $('#model-value');
    if (modelEl) modelEl.textContent = state.settings.model;

    // API keys value
    var apiKeysEl = $('#api-keys-value');
    if (apiKeysEl) {
      var setCount = Object.values(state.settings.apiKeys || {}).filter(function (k) { return k; }).length;
      apiKeysEl.textContent = setCount ? (setCount + ' of ' + PROVIDERS.length + ' set') : 'None set';
    }

    // Parameters as stepper rows
    var paramGrid = $('#param-grid');
    var paramsRow = $('#params-row');
    var prov3 = providerById(state.settings.provider);
    if (paramGrid && paramsRow) {
      var params = prov3.params || ['temperature', 'maxTokens', 'topP'];
      var defaults = paramDefaultsForProvider(prov3.id);
      var items = params.map(function (key) {
        var val = state.settings[key] != null ? state.settings[key] : defaults[key];
        var step = key === 'temperature' ? '0.1' : key === 'topP' ? '0.05' : '1';
        var stepNum = parseFloat(step);
        var min = key === 'temperature' ? 0 : key === 'topP' ? 0 : 1;
        var max = key === 'temperature' ? 2 : key === 'topP' ? 1 : 100000;
        var displayVal = key === 'maxTokens' ? val.toLocaleString() : val;
        return '<div class="param-item">' +
          '<span class="param-item-label">' + key.charAt(0).toUpperCase() + key.slice(1) + '</span>' +
          '<span class="param-stepper">' +
            '<button class="param-step" type="button" data-act="param-step" data-param="' + key + '" data-delta="-' + step + '">' +
              '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8h10"/></svg>' +
            '</button>' +
            '<span class="param-value" id="param-val-' + key + '" data-param="' + key + '" data-min="' + min + '" data-max="' + max + '" data-step="' + stepNum + '">' + displayVal + '</span>' +
            '<button class="param-step" type="button" data-act="param-step" data-param="' + key + '" data-delta="' + step + '">' +
              '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8h10"/><path d="M8 3v10"/></svg>' +
            '</button>' +
          '</span>' +
        '</div>';
      }).join('');
      paramGrid.innerHTML = items;
      paramsRow.hidden = false;
    }

    // Per-agent model rows
    var agentList = $('#agent-model-list');
    if (agentList) {
      var agents = state.agents.filter(function (a) { return a.type === 'agent'; });
      agentList.innerHTML = agents.map(function (a) {
        var am = state.settings.agentModels[a.id] || state.settings.model;
        return '<button class="agent-model-row" type="button" data-act="pick-agent-model" data-agent="' + esc(a.id) + '">' +
          avatarHTML(a) +
          '<span class="agent-model-text">' +
            '<span class="agent-model-name">' + esc(a.name) + '</span>' +
            '<span class="agent-model-value" id="agent-model-val-' + a.id + '">' + esc(am) + '</span>' +
          '</span>' +
          '<svg class="od-icon icon-18 row-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5.5 15.5 12 9 18.5"/></svg>' +
        '</button>';
      }).join('');
    }
  }

  /* ---------------------------------------------------------------- sheet */
  var sheetOpener = null;

  function openSheet(html, opener) {
    var sheet = $('#sheet');
    if (!sheet) return;
    sheetOpener = opener || document.activeElement;
    sheet.innerHTML = '<div class="sheet-grip"></div>' + html;
    sheet.hidden = false;
    sheet.setAttribute('open', '');
    $('#scrim').hidden = false;
    var first = sheet.querySelector('button, [href], input, select, textarea');
    if (first) first.focus();
  }

  function closeSheet() {
    var sheet = $('#sheet');
    if (!sheet) return;
    sheet.removeAttribute('open');
    sheet.hidden = true;
    sheet.innerHTML = '';
    $('#scrim').hidden = true;
    if (sheetOpener && document.contains(sheetOpener)) sheetOpener.focus();
    sheetOpener = null;
  }

  /* ---------------------------------------------------------------- toast */
  var toastTimer = null;
  function toast(message) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  function renderApiKeyList() {
    var list = $('#api-key-list');
    if (!list) return;
    list.innerHTML = PROVIDERS.map(function (p) {
      var key = state.settings.apiKeys[p.id] || '';
      var masked = key ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022' + key.slice(-4) : '';
      return '<div class="api-key-item">' +
        '<div class="api-key-header">' +
          '<span class="api-key-name">' + esc(p.name) + '</span>' +
        '</div>' +
        '<div class="api-key-input-wrap">' +
          '<input type="password" data-api-key="' + p.id + '" value="" placeholder="Enter API key" autocomplete="off" />' +
          '<button class="api-key-toggle" type="button" aria-pressed="false" data-api-key-toggle="' + p.id + '" aria-label="Show/hide key"></button>' +
          '<button class="btn btn-sm api-key-save" type="button" data-api-key-save="' + p.id + '">Save</button>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--muted)">' + (key ? 'Saved \u2014 ends in ' + key.slice(-4) : 'Not set') + '</div>' +
      '</div>';
    }).join('');

    // Wire up toggle and save
    $$('[data-api-key-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = this.getAttribute('data-api-key-toggle');
        var input = $('[data-api-key="' + id + '"]');
        var pressed = this.getAttribute('aria-pressed') === 'true';
        this.setAttribute('aria-pressed', String(!pressed));
        if (input) input.type = pressed ? 'password' : 'text';
      });
    });
    $$('[data-api-key-save]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = this.getAttribute('data-api-key-save');
        var input = $('[data-api-key="' + id + '"]');
        if (input && input.value.trim()) {
          state.settings.apiKeys[id] = input.value.trim();
          toast(provName(id) + ' key saved');
          renderApiKeyList();
        }
      });
    });
  }

  function provName(id) {
    var p = providerById(id);
    return p ? p.name : id;
  }

  function renderProviderList() {
    var list = $('#provider-list');
    if (!list) return;
    list.innerHTML = PROVIDERS.map(function (p) {
      var active = p.id === state.settings.provider;
      return '<button class="radio-item" type="button" role="radio" aria-checked="' + active + '" data-act="set-provider" data-value="' + p.id + '">' +
        '<span class="radio-dot"></span>' +
        '<span class="radio-text"><span class="radio-name">' + esc(p.name) + '</span><span class="radio-note">' + p.models.length + ' models</span></span>' +
      '</button>';
    }).join('');
  }

  function renderModelList() {
    var list = $('#model-list');
    if (!list) return;
    var p = providerById(state.settings.provider);
    list.innerHTML = p.models.map(function (m) {
      var active = m === state.settings.model;
      return '<button class="radio-item" type="button" role="radio" aria-checked="' + active + '" data-act="set-model" data-value="' + esc(m) + '">' +
        '<span class="radio-dot"></span>' +
        '<span class="radio-text"><span class="radio-name">' + esc(m) + '</span></span>' +
      '</button>';
    }).join('');
  }

  function renderAgentModelSheet(aid, prov) {
    var list = $('#agent-model-list-sheet');
    if (!list) return;
    list.innerHTML = prov.models.map(function (m) {
      var current = state.settings.agentModels[aid] || state.settings.model;
      var active = m === current;
      return '<button class="radio-item" type="button" role="radio" aria-checked="' + active + '" data-act="set-agent-model" data-agent="' + aid + '" data-value="' + esc(m) + '">' +
        '<span class="radio-dot"></span>' +
        '<span class="radio-text"><span class="radio-name">' + esc(m) + '</span>' +
        (active ? '<span class="radio-note">Active</span>' : '') +
        '</span>' +
      '</button>';
    }).join('');
  }

  /* ------------------------------------------------------------- creation */
  function createAgent(opts) {
    var agent = {
      id: opts.id,
      name: opts.name,
      art: opts.art || 'builder',
      portrait: opts.portrait,
      theme: opts.theme,
      role: opts.role,
      time: 'Now',
      unread: 0,
      type: 'agent',
      memory: opts.memory || 0
    };
    state.agents.push(agent);
    state.messages[agent.id] = [{
      from: 'agent',
      text: opts.greeting || (agent.name + ' is live. It reads the files you approve and writes only when you say so.')
    }];
    toast(agent.name + ' created — it is in your chats');
    renderChats();
    renderBuild();
    return agent;
  }

  /* --------------------------------------------------------------- events */
  document.addEventListener('click', function (event) {
    var target = event.target.closest('[data-act]');
    if (target) {
      var act = target.getAttribute('data-act');
      handleAction(act, target, event);
      return;
    }
    var tab = event.target.closest('[data-tab]');
    if (tab) {
      showScreen(tab.getAttribute('data-tab'));
      return;
    }
    if (event.target.id === 'scrim') closeSheet();
  });

  function handleAction(act, el, event) {
    if (act === 'open-chat') {
      state.activeAgent = el.getAttribute('data-agent');
      var agent = agentById(state.activeAgent);
      if (agent) agent.unread = 0;
      showScreen('chat');
      return;
    }
    if (act === 'open-builder') {
      state.activeAgent = 'builder';
      showScreen('chat');
      return;
    }
    if (act === 'back') {
      if (state.screen === 'file') {
        showScreen(state.previousScreen === 'chat' ? 'chat' : 'workspace');
      } else {
        showScreen('chats');
      }
      return;
    }
    if (act === 'toggle-search') {
      var bar = $('#searchbar');
      var input = $('#search-input');
      var open = bar.hidden;
      bar.hidden = !open;
      el.setAttribute('aria-expanded', String(open));
      if (open) { input.value = state.filter; input.focus(); }
      else { state.filter = ''; renderChats(); }
      return;
    }
    if (act === 'go-build') { showScreen('build'); return; }
    if (act === 'go-workspace') { showScreen('workspace'); return; }
    if (act === 'go-settings') { showScreen('settings'); return; }
    if (act === 'open-api-keys') {
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">API Keys</h2>' +
        '<p class="sheet-copy">Keys are stored locally on this device and never leave it.</p>' +
        '<div class="api-key-list" id="api-key-list"></div>' +
        '<div class="sheet-actions">' +
          '<button class="btn" type="button" data-act="close-sheet">Done</button>' +
        '</div>',
        el
      );
      // Populate after sheet opens
      setTimeout(function () { renderApiKeyList(); }, 0);
      return;
    }
    if (act === 'pick-provider') {
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">Provider</h2>' +
        '<p class="sheet-copy">Which model provider every agent talks to.</p>' +
        '<div class="radio-list" id="provider-list"></div>' +
        '<div class="sheet-actions"><button class="btn" type="button" data-act="close-sheet">Done</button></div>',
        el
      );
      setTimeout(function () { renderProviderList(); }, 0);
      return;
    }
    if (act === 'set-provider') {
      var pid = el.getAttribute('data-value');
      state.settings.provider = pid;
      var p = providerById(pid);
      state.settings.model = p.models[0];
      var defaults = paramDefaultsForProvider(pid);
      Object.assign(state.settings, defaults);
      closeSheet();
      renderSettings();
      toast(p.name + ' selected');
      return;
    }
    if (act === 'pick-model') {
      var p = providerById(state.settings.provider);
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">Model</h2>' +
        '<p class="sheet-copy">Model used by new conversations and per-agent overrides.</p>' +
        '<div class="radio-list" id="model-list"></div>' +
        '<div class="sheet-actions"><button class="btn" type="button" data-act="close-sheet">Done</button></div>',
        el
      );
      setTimeout(function () { renderModelList(); }, 0);
      return;
    }
    if (act === 'set-model') {
      state.settings.model = el.getAttribute('data-value');
      closeSheet();
      renderSettings();
      toast('Model set to ' + state.settings.model);
      return;
    }
    if (act === 'pick-agent-model') {
      var aid = el.getAttribute('data-agent');
      var agent = agentById(aid);
      var p = providerById(state.settings.provider);
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">' + esc(agent.name) + ' model</h2>' +
        '<p class="sheet-copy">Model used when this agent runs, instead of the default.</p>' +
        '<div class="radio-list" id="agent-model-list-sheet"></div>' +
        '<div class="sheet-actions"><button class="btn" type="button" data-act="close-sheet">Done</button></div>',
        el
      );
      setTimeout(function () { renderAgentModelSheet(aid, p); }, 0);
      return;
    }
    if (act === 'set-agent-model') {
      var aid2 = el.getAttribute('data-agent');
      var mval = el.getAttribute('data-value');
      state.settings.agentModels[aid2] = mval;
      renderSettings();
      return;
    }
    if (act === 'param-step') {
      var key = el.getAttribute('data-param');
      var delta = parseFloat(el.getAttribute('data-delta'));
      var disp = $('#param-val-' + key);
      var min = parseFloat(disp.getAttribute('data-min'));
      var max = parseFloat(disp.getAttribute('data-max'));
      var step = parseFloat(disp.getAttribute('data-step'));
      var cur = state.settings[key] != null ? parseFloat(state.settings[key]) : step;
      var next = Math.round((cur + delta) / step) * step;
      next = Math.min(max, Math.max(min, next));
      state.settings[key] = key === 'maxTokens' ? Math.round(next) : next;
      disp.textContent = key === 'maxTokens' ? state.settings[key].toLocaleString() : state.settings[key];
      return;
    }
    if (act === 'open-agent') {
      var a = agentById(state.activeAgent);
      if (!a) return;
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">' + esc(a.name) + '</h2>' +
        '<p class="sheet-copy">' + esc(a.role) + '. It reads ' + (a.memory || 0) + ' workspace file' + ((a.memory || 0) === 1 ? '' : 's') + ' and writes only when you approve.</p>' +
        '<div class="radio-list">' +
          '<button class="radio-item" type="button" role="radio" aria-checked="true" data-act="noop"><span class="radio-dot"></span><span class="radio-text"><span class="radio-name">Workspace-backed</span><span class="radio-note">Keeps what you approve</span></span></button>' +
          '<button class="radio-item" type="button" role="radio" aria-checked="false" data-act="noop"><span class="radio-dot"></span><span class="radio-text"><span class="radio-name">Ask every time</span><span class="radio-note">Confirm before each save</span></span></button>' +
          '<button class="radio-item" type="button" role="radio" aria-checked="false" data-act="noop"><span class="radio-dot"></span><span class="radio-text"><span class="radio-name">Clear memory</span><span class="radio-note">Forget everything it knows</span></span></button>' +
        '</div>' +
        '<div class="sheet-actions"><button class="btn" type="button" data-act="close-sheet">Close</button></div>',
        el
      );
      return;
    }
    if (act === 'close-sheet') { closeSheet(); return; }
    if (act === 'noop') return;

    if (act === 'open-file') {
      state.activeFile = el.getAttribute('data-file');
      showScreen('file');
      return;
    }
    if (act === 'edit-file') {
      var file = fileById(state.activeFile);
      if (!file) return;
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">Edit notes</h2>' +
        '<p class="sheet-copy">' + esc(file.name) + ' — visible to every agent you approve.</p>' +
        '<textarea class="composer-input" id="notes-input" style="height:120px;width:100%;padding:12px;resize:none;line-height:1.5" aria-label="Agent notes">' + esc(file.notes || '') + '</textarea>' +
        '<div class="sheet-actions">' +
          '<button class="btn" type="button" data-act="close-sheet">Cancel</button>' +
          '<button class="btn btn-primary" type="button" data-act="save-notes">Save notes</button>' +
        '</div>',
        el
      );
      return;
    }
    if (act === 'save-notes') {
      var input = $('#notes-input');
      var target = fileById(state.activeFile);
      if (input && target) {
        target.notes = input.value.trim() || 'No notes yet.';
        target.updated = 'just now';
        renderFile();
        renderWorkspace();
        toast('Notes saved to ' + target.name);
      }
      closeSheet();
      return;
    }

    if (act === 'approve') {
      var agentId = el.getAttribute('data-agent');
      if (agentId === 'meal') {
        if (!agentById('meal')) {
          createAgent({
            id: 'meal',
            name: 'Meal Coach',
            art: 'leaf',
            role: 'Meal planning around your goals',
            memory: 2,
            greeting: 'Meal Coach is live. Give me your goals and I will plan a week that fits your pantry and your evenings.'
          });
        }
        var card = el.closest('.agent-card');
        if (card) {
          var status = $('.card-status', card);
          if (status) status.textContent = 'Approved · live';
          var approveBtn = $('[data-act="approve"]', card);
          if (approveBtn) { approveBtn.textContent = 'Open chat'; approveBtn.disabled = true; }
        }
        toast('Meal Coach created — open it from Chats');
      } else if (agentId === 'fashion') {
        state.activeAgent = 'fashion';
        showScreen('chat');
      } else {
        toast('That agent is already live');
      }
      return;
    }
    if (act === 'edit-spec') {
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">Edit spec</h2>' +
        '<p class="sheet-copy">Change what the agent may read and how it should speak before it goes live.</p>' +
        '<div class="radio-list">' +
          '<button class="radio-item" type="button" role="radio" aria-checked="false" data-act="noop"><span class="radio-dot"></span><span class="radio-text"><span class="radio-name">Plain</span><span class="radio-note">Short, no preamble</span></span></button>' +
          '<button class="radio-item" type="button" role="radio" aria-checked="true" data-act="noop"><span class="radio-dot"></span><span class="radio-text"><span class="radio-name">Direct</span><span class="radio-note">Short, never flattering</span></span></button>' +
          '<button class="radio-item" type="button" role="radio" aria-checked="false" data-act="noop"><span class="radio-dot"></span><span class="radio-text"><span class="radio-name">Detailed</span><span class="radio-note">Explains what and why</span></span></button>' +
        '</div>' +
        '<div class="sheet-actions"><button class="btn" type="button" data-act="close-sheet">Cancel</button>' +
        '<button class="btn btn-primary" type="button" data-act="save-spec">Save spec</button></div>',
        el
      );
      return;
    }
    if (act === 'save-spec') { closeSheet(); toast('Spec updated'); return; }

    if (act === 'tpl-preview') {
      var tplId = el.getAttribute('data-tpl');
      var tpl = null;
      state.templates.forEach(function (t) { if (t.id === tplId) tpl = t; });
      if (!tpl) return;
      var exists = agentById(tpl.agentId);
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">' + esc(tpl.name) + '</h2>' +
        '<p class="sheet-copy">' + esc(tpl.note) + '. The Agent Builder writes the spec, you approve it, then it starts chatting.</p>' +
        '<div class="spec-rows">' +
          specRows([
            ['Role', tpl.note],
            ['Memory', 'Its own files in your workspace'],
            ['Access', 'Reads workspace · writes on request']
          ]) +
        '</div>' +
        '<div class="sheet-actions">' +
          '<button class="btn" type="button" data-act="close-sheet">Not now</button>' +
          '<button class="btn btn-primary" type="button" data-act="create-tpl" data-tpl="' + esc(tpl.id) + '"' +
            (exists ? ' disabled style="opacity:.55;cursor:default"' : '') + '>' + (exists ? 'Already added' : 'Create agent') + '</button>' +
        '</div>',
        el
      );
      return;
    }
    if (act === 'create-tpl') {
      var createId = el.getAttribute('data-tpl');
      var chosen = null;
      state.templates.forEach(function (t) { if (t.id === createId) chosen = t; });
      if (chosen && !agentById(chosen.agentId)) {
        createAgent({
          id: chosen.agentId,
          name: chosen.name,
          art: chosen.art,
          portrait: chosen.portrait,
          theme: chosen.theme,
          role: chosen.note,
          memory: 1,
          greeting: chosen.name + ' is live. It works from your workspace and writes only when you approve.'
        });
      }
      closeSheet();
      showScreen('chats');
      return;
    }

    if (act === 'send') { sendMessage(); return; }
    if (act === 'quick') {
      var input = $('#composer-input');
      input.value = el.getAttribute('data-text');
      sendMessage();
      return;
    }
    if (act === 'camera') {
      $('#camera-input').click();
      return;
    }
    if (act === 'attach') {
      $('#attach-input').click();
      return;
    }
    if (act === 'remove-attach') {
      removeAttachment(el.getAttribute('data-attach'));
      return;
    }
    if (act === 'pick-default') {
      var options = state.agents.filter(function (a) { return a.type === 'agent'; });
      openSheet(
        '<h2 class="sheet-title" id="sheet-title">Default agent</h2>' +
        '<p class="sheet-copy">Which agent opens first when you open the app.</p>' +
        '<div class="radio-list" id="default-list">' +
          options.map(function (a) {
            return '<button class="radio-item" type="button" role="radio" aria-checked="' + (state.settings.defaultAgent === a.id) + '" data-act="set-default" data-agent="' + esc(a.id) + '">' +
              '<span class="radio-dot"></span>' +
              '<span class="radio-text"><span class="radio-name">' + esc(a.name) + '</span><span class="radio-note">' + esc(a.role) + '</span></span>' +
            '</button>';
          }).join('') +
        '</div>' +
        '<div class="sheet-actions"><button class="btn" type="button" data-act="close-sheet">Close</button></div>',
        el
      );
      return;
    }
    if (act === 'set-default') {
      state.settings.defaultAgent = el.getAttribute('data-agent');
      renderSettings();
      closeSheet();
      toast('Default agent updated');
      return;
    }
  }

  /* Attachments */
  var nextAttachId = 0;

  function addAttachment(files, kind) {
    if (!files || !files.length) return;
    var tray = $('#attach-tray');
    if (!tray) return;
    tray.hidden = false;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var id = 'attach-' + (++nextAttachId);
      var src = URL.createObjectURL(f);
      var isImage = /^image\//.test(f.type || '');
      var item = '' +
        '<div class="attach-item" id="' + id + '" data-kind="' + esc(kind) + '" data-type="' + esc(f.type || '') + '" data-name="' + esc(f.name) + '" data-src="' + src + '" data-size="' + esc(f.size) + '">' +
          (isImage
            ? '<img src="' + esc(src) + '" alt="' + esc(f.name) + '" />'
            : '<svg class="od-icon icon-20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>')
          + '<span class="attach-name">' + esc(f.name) + '</span>' +
          '<button class="attach-remove" type="button" data-act="remove-attach" data-attach="' + id + '">×</button>' +
        '</div>';
      tray.insertAdjacentHTML('beforeend', item);
    }
  }

  function removeAttachment(id) {
    var el = $('#' + id);
    if (el) {
      var src = el.getAttribute('data-src');
      if (src) URL.revokeObjectURL(src);
      el.remove();
    }
    var tray = $('#attach-tray');
    if (tray && !tray.querySelector('.attach-item')) tray.hidden = true;
  }

  function sendMessage() {
    var input = $('#composer-input');
    if (!input) return;
    var text = input.value.trim();
    var tray = $('#attach-tray');
    var items = tray ? tray.querySelectorAll('.attach-item') : [];
    if (!text && !items.length) return;
    var agentId = state.activeAgent;
    var msgs = state.messages[agentId] || (state.messages[agentId] = []);
    var attachments = [];
    items.forEach(function (it) {
      attachments.push({
        kind: it.getAttribute('data-kind'),
        type: it.getAttribute('data-type'),
        name: it.getAttribute('data-name'),
        src: it.getAttribute('data-src'),
        size: it.getAttribute('data-size')
      });
    });
    msgs.push({ from: 'me', text: text, attachments: attachments });
    input.value = '';
    if (tray) { tray.hidden = true; tray.innerHTML = ''; }
    renderChat();
    setTimeout(function () {
      if (state.activeAgent !== agentId) return;
      var list = state.messages[agentId];
      list.push({ from: 'agent', text: scriptedReply(agentId, text, attachments) });
      renderChat();
    }, 420);
  }

  /* ------------------------------------------------------- input + toggles */
  document.addEventListener('input', function (event) {
    if (event.target.id === 'search-input') {
      state.filter = event.target.value;
      renderChats();
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      var sheet = $('#sheet');
      if (sheet && sheet.hasAttribute('open')) { closeSheet(); return; }
    }
    if (event.target.id === 'composer-input' && event.key === 'Enter') {
      event.preventDefault();
      sendMessage();
      return;
    }
    if (event.target.id === 'search-input' && event.key === 'Enter') {
      event.preventDefault();
      event.target.blur();
    }
  });

  document.getElementById('camera-input').addEventListener('change', function () {
    addAttachment(this.files, 'camera');
    this.value = '';
  });

  document.getElementById('attach-input').addEventListener('change', function () {
    addAttachment(this.files, 'attach');
    this.value = '';
  });

  document.addEventListener('click', function (event) {
    var sw = event.target.closest('[data-switch]');
    if (sw) {
      var key = sw.getAttribute('data-switch');
      var next = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(next));
      state.settings[key] = next;
      toast(key === 'writes'
        ? (next ? 'Agents may write to your workspace' : 'Agents can no longer write to your workspace')
        : (next ? 'You will be asked before every save' : 'Saves happen without asking'));
      return;
    }
    var seg = event.target.closest('[data-seg]');
    if (seg) {
      var kind = seg.getAttribute('data-seg');
      var value = seg.getAttribute('data-value');
      if (kind === 'theme') {
        state.settings.theme = value;
        applyTheme(value);
      } else if (kind === 'length') {
        state.settings.length = value;
      }
      renderSettings();
      return;
    }
    // Param input changes
    var paramInput = event.target.closest('[data-param]');
    if (paramInput) {
      var key = paramInput.getAttribute('data-param');
      var val = paramInput.type === 'number' ? parseFloat(paramInput.value) : paramInput.value;
      state.settings[key] = val;
      return;
    }
  });

  function applyTheme(value) {
    var root = document.documentElement;
    if (value === 'system') {
      var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      root.setAttribute('data-theme', dark ? 'dark' : 'light');
    } else {
      root.setAttribute('data-theme', value);
    }
  }

  /* ----------------------------------------------------------------- init */
  function init() {
    applyTheme(state.settings.theme);
    renderChats();
    renderBuild();
    renderWorkspace();
    renderSettings();
    showScreen('chats');
    var screenEl = $('#screen-chats');
    if (screenEl) screenEl.hidden = false;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

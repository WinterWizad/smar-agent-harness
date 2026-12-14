/**
 * SMAR logo collection, round 9: illustration with people.
 * Flat vector illustrations where a person works with many agents
 * (conductor, puppeteer, weaver, shepherd, ...). Resumable.
 * Run: node scripts/generate-logos-pollinations-v9.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v9');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Flat vector illustration, bold simplified shapes, limited palette, centered composition, ' +
  'no gradients, no text, no watermark, no mockup.';

const concepts = [
  ['01', 'conductor', `A conductor standing with arms raised, leading an orchestra of small ${SLATE} geometric agent shapes, one baton tip ${RED}, on ${VELLUM}.`],
  ['02', 'puppeteer', `A puppeteer holding several marionette strings, each string ending in a small ${SLATE} geometric agent shape, one shape ${RED}, on ${VELLUM}.`],
  ['03', 'weaver', `A weaver at a loom, the woven cloth in ${SLATE} with one ${RED} thread, on ${VELLUM}.`],
  ['04', 'shepherd', `A shepherd with a staff watching a flock of small ${SLATE} rounded shapes, one ${RED} shape in the flock, on ${VELLUM}.`],
  ['05', 'person-hub', `A simplified ${SLATE} person silhouette at the center of a ring of small agent dots, one dot ${RED}, on ${VELLUM}.`],
  ['06', 'inner-many', `A large ${SLATE} person silhouette containing several smaller overlapping silhouettes inside, one of them ${RED}, on ${VELLUM}.`],
  ['07', 'tool-vest', `A person wearing a work vest full of tools, each tool a simple ${SLATE} shape with one ${RED} tool, on ${VELLUM}.`],
  ['08', 'juggler', `A person juggling three ${SLATE} geometric shapes, one ${RED}, on ${VELLUM}.`],
  ['09', 'rope-walker', `A person balancing on a tightrope made of connected ${SLATE} nodes, one node ${RED}, on ${VELLUM}.`],
  ['10', 'opening-box', `A person opening a box from which small ${SLATE} agent shapes fly out, one shape ${RED}, on ${VELLUM}.`],
  ['11', 'handshake', `A simplified person hand shaking a small ${SLATE} robot hand, the robot eye ${RED}, on ${VELLUM}.`],
  ['12', 'stair-climb', `A person climbing a staircase of stacked ${SLATE} blocks, the top block ${RED}, on ${VELLUM}.`],
  ['13', 'beekeeper', `A beekeeper beside a honeycomb of ${SLATE} hexagons, one hexagon ${RED}, on ${VELLUM}.`],
  ['14', 'gardener', `A gardener planting a row of small ${SLATE} sprout shapes, one sprout ${RED}, on ${VELLUM}.`],
  ['15', 'captain', `A ship captain at a helm wheel made of ${SLATE} spokes, one spoke ${RED}, on ${VELLUM}.`],
  ['16', 'trainer', `A trainer directing a formation of ${SLATE} geometric agent shapes, one shape ${RED}, on ${VELLUM}.`],
  ['17', 'librarian', `A librarian shelving ${SLATE} geometric shapes on shelves, one shape ${RED}, on ${VELLUM}.`],
  ['18', 'climber', `A climber on a rope made of connected ${SLATE} nodes, one node ${RED}, on ${VELLUM}.`],
  ['19', 'chef', `A chef plating several small ${SLATE} shapes on a plate, one shape ${RED}, on ${VELLUM}.`],
  ['20', 'astronomer', `An astronomer at a telescope looking at a field of ${SLATE} stars, one star ${RED}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 9, direction: 'illustration with people', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 9000 + Number(id);
  const url =
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}` +
    `?model=${encodeURIComponent(MODEL)}&width=1024&height=1024&seed=${seed}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!res.ok) {
    const body = await res.text();
    console.error(`${id} ${slug}: HTTP ${res.status} ${body.slice(0, 160)}`);
    results.push({ id, slug, ok: false, status: res.status });
    if (res.status === 402) {
      console.error('Out of balance, stopping.');
      break;
    }
    continue;
  }
  const type = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
  const ext = EXT[type] ?? '.jpg';
  const file = `${id}-${slug}${ext}`;
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(path.join(OUT_DIR, file), buf);
  manifest.logos.push({ id, slug, file, prompt, model: MODEL, seed, provider: 'pollinations', contentType: type, generatedAt: new Date().toISOString() });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  results.push({ id, slug, ok: true, bytes: buf.length, type });
  console.log(`${id} ${slug}: ${buf.length} bytes (${type})`);
}

fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
const ok = results.filter((r) => r.ok).length;
console.log(`done: ${ok} generated this run, ${manifest.logos.length} in manifest`);

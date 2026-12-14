/**
 * SMAR logo collection, round 8: multiplicity.
 * The mark must read as MANY agents held by one harness. Concepts are
 * clusters, swarms, packs, stacks, trios and hives. Resumable.
 * Run: node scripts/generate-logos-pollinations-v8.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v8');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Flat vector logo mark, bold filled shapes, strong silhouette, centered, generous margin, ' +
  'no gradients, no shadows, no text, no letters, no watermark, no mockup.';

const concepts = [
  ['01', 'swarm-5', `A tight cluster of five filled circles of different sizes, four ${SLATE} and one ${RED}, arranged like a small swarm, on ${VELLUM}.`],
  ['02', 'trio-orbit', `Three filled circles of equal size orbiting one small ${SLATE} hub, two circles ${SLATE} and one ${RED}, on ${VELLUM}.`],
  ['03', 'pack-fan', `Three rounded rectangles fanned out like a hand of cards, the back two ${SLATE} and the front one ${RED}, on ${VELLUM}.`],
  ['04', 'stack-3', `Three filled circles overlapping in a diagonal stack, the bottom two ${SLATE} and the top one ${RED}, on ${VELLUM}.`],
  ['05', 'many-holes', `One large ${SLATE} disc with four circular holes punched out, one hole filled ${RED}, on ${VELLUM}.`],
  ['06', 'troika', `Three distinct filled shapes in a row: a ${SLATE} circle, a ${RED} square and a ${SLATE} triangle, on ${VELLUM}.`],
  ['07', 'chorus', `Three nested arcs like sound waves, the outer two ${SLATE} and the inner one ${RED}, on ${VELLUM}.`],
  ['08', 'hive', `A honeycomb of seven filled hexagons, six ${SLATE} and the center one ${RED}, on ${VELLUM}.`],
  ['09', 'pebbles', `A pile of four rounded pebble shapes, three ${SLATE} and one ${RED}, on ${VELLUM}.`],
  ['10', 'modules', `Three horizontal capsule modules stacked, each containing one small dot, the top module ${RED} and the other two ${SLATE}, on ${VELLUM}.`],
  ['11', 'constellation', `Five filled dots connected by three thin lines like a constellation, four dots ${SLATE} and one dot ${RED}, on ${VELLUM}.`],
  ['12', 'split-many', `One circle divided into three equal sectors, two sectors ${SLATE} and one sector ${RED}, on ${VELLUM}.`],
  ['13', 'trio-bars', `Three vertical capsules of different heights side by side, the left and right ${SLATE} and the middle ${RED}, on ${VELLUM}.`],
  ['14', 'nested-3', `Three nested rounded squares, the outer and middle ${SLATE} and the inner ${RED}, on ${VELLUM}.`],
  ['15', 'fleet', `Three triangles of different sizes flying in formation, two ${SLATE} and one ${RED}, on ${VELLUM}.`],
  ['16', 'bud-3', `Three petals arranged around a small center, two petals ${SLATE} and one petal ${RED}, on ${VELLUM}.`],
  ['17', 'tri-dots-ring', `Three filled dots arranged on a thin ${SLATE} ring, one dot ${RED} and two ${SLATE}, on ${VELLUM}.`],
  ['18', 'many-arcs', `A quarter disc made of four concentric bands, three bands ${SLATE} and the outermost band ${RED}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 8, direction: 'multiplicity', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 8000 + Number(id);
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

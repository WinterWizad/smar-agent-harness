/**
 * SMAR logo collection, round 7: a different visual language.
 * Bold filled icon-grade marks (not thin line marks), premium model,
 * fresh concepts, mixed light/dark fields. Resumable.
 * Run: node scripts/generate-logos-pollinations-v7.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v7');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.1.1-pro';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Premium flat vector app icon logo, bold filled shapes, strong silhouette, generous negative space, crisp edges, centered, ' +
  'no gradients, no shadows, no text, no letters, no watermark, no mockup.';

const concepts = [
  ['01', 'folded-square', `A rounded square with its top-right corner folded down like a sticker peel, the folded underside ${RED} and the rest ${SLATE}, on ${VELLUM}.`],
  ['02', 'layered-sheets', `Three offset rounded squares stacked like sheets of paper, the back two ${SLATE} and the front one ${RED}, on ${VELLUM}.`],
  ['03', 'split-sphere', `A solid circle split by one horizontal slit, the upper half ${SLATE} and the lower half ${RED}, on ${VELLUM}.`],
  ['04', 'quarter-tile', `A ${SLATE} square with one quarter cut out and replaced by a ${RED} quarter disc, on ${VELLUM}.`],
  ['05', 'chisel', `A bold chisel tip shape, body ${SLATE} with the cutting edge ${RED}, on ${VELLUM}.`],
  ['06', 'ribbon-loop', `One continuous thick ribbon looped once, the outer face ${SLATE} and the inner face ${RED}, on ${VELLUM}.`],
  ['07', 'bracket-interior', `A bold square bracket in ${SLATE} whose inner face is ${RED}, on ${VELLUM}.`],
  ['08', 'interlock-halves', `Two interlocking semicircles, one ${SLATE} and one ${RED}, forming a linked shape, on ${VELLUM}.`],
  ['09', 'gem-facet', `A diamond gem shape with three facets, two facets ${SLATE} and one facet ${RED}, on ${VELLUM}.`],
  ['10', 'pinwheel', `A pinwheel of four triangles around a center, three ${SLATE} and one ${RED}, on ${VELLUM}.`],
  ['11', 'offset-rings', `Two thick rings offset from each other, one ${SLATE} and one ${RED}, overlapping slightly, on ${VELLUM}.`],
  ['12', 'blade-fan', `A fan of three blades, two ${SLATE} and one ${RED}, on ${VELLUM}.`],
  ['13', 'nested-corners', `Three nested L-shapes in the corner of the canvas, the outer ${SLATE} and the inner ${RED}, on ${VELLUM}.`],
  ['14', 'cut-circle', `A ${SLATE} circle with a wedge cut out, and the removed ${RED} wedge offset slightly away, on ${VELLUM}.`],
  ['15', 'tetromino-s', `A tetromino S block made of four squares, three ${SLATE} and one ${RED}, on ${VELLUM}.`],
  ['16', 'rounded-cross', `A bold rounded cross with four arms, three arms ${SLATE} and one arm ${RED}, on ${VELLUM}.`],
  ['17', 'negative-ring', `A solid ${SLATE} disc with a ring-shaped bite removed, and a ${RED} disc sitting inside the bite, on ${VELLUM}.`],
  ['18', 'stacked-bars', `Three thick horizontal bars of decreasing width, the top ${RED} and the lower two ${SLATE}, on ${VELLUM}.`],
  ['19', 'dark-arc', `A ${RED} arc sweeping across a ${SLATE} background, minimal and bold, flat vector.`],
  ['20', 'dark-triangle', `A ${VELLUM} triangle with one ${RED} corner triangle inside a ${SLATE} background, flat vector.`],
  ['21', 'dark-orbit', `A ${RED} circle with one ${VELLUM} ring passing behind it, on a ${SLATE} background, flat vector.`],
  ['22', 'dark-steps', `Three ${VELLUM} steps rising left to right with the top step ${RED}, on a ${SLATE} background, flat vector.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 7, direction: 'bold filled icons', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 7000 + Number(id);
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

/**
 * SMAR logo collection, round 4: harness-mechanism concepts.
 * Every mark is a recognizable harness/tool/weave object, not a frame+dot.
 * Concepts: hold (carabiner, knot, stirrup, piton, anchor), route (loom,
 * switchboard, prism, git branch), tension (ratchet, pulley, cleat, cable tie,
 * zipper), fit (dovetail, hex key, socket, Mobius).
 * Run: node scripts/generate-logos-pollinations-v4.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v4');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Professional flat vector logo design, centered, crisp clean edges, high contrast, bold simple silhouette that reads at small size, ' +
  'no gradients, no photographic elements, no mockup, no watermark, no extra text.';

const concepts = [
  // hold
  ['01', 'carabiner', `A carabiner clip seen from the side, oval body in ${SLATE} with its gate open, the gate segment ${RED}, on ${VELLUM}.`],
  ['02', 'figure-eight', `One rope tied in a figure-eight knot, drawn as a thick ${SLATE} line with exactly one short segment ${RED}, on ${VELLUM}.`],
  ['03', 'stirrup', `A horse stirrup silhouette, ${SLATE} tread and sides, with the leather strap above it ${RED}, on ${VELLUM}.`],
  ['04', 'piton', `A climbing piton: a ${SLATE} wedge spike with an eye at the top, the eye ring ${RED}, on ${VELLUM}.`],
  ['05', 'anchor', `A climbing anchor made of webbing: a ${SLATE} triangle of strap with a ${RED} ring at the bottom apex, on ${VELLUM}.`],
  // route
  ['06', 'loom', `A loom mark: four vertical ${SLATE} warp threads of different lengths crossed by one ${RED} horizontal weft thread, on ${VELLUM}.`],
  ['07', 'switchboard', `A patch panel: a grid of ${SLATE} circular sockets with one ${RED} patch cable connecting two of them in a short curve, on ${VELLUM}.`],
  ['08', 'prism', `A ${SLATE} triangular prism with one beam entering its left face and three thin beams leaving its right face, the middle outgoing beam ${RED}, on ${VELLUM}.`],
  ['09', 'branch', `A git branch symbol: a ${SLATE} trunk line with one branch curving away, and a ${RED} commit dot on the branch, on ${VELLUM}.`],
  // tension
  ['10', 'ratchet', `A ratchet strap buckle in ${SLATE} with a strap passing through it, one tooth of the ratchet wheel ${RED}, on ${VELLUM}.`],
  ['11', 'pulley', `A pulley: a ${SLATE} wheel with a groove and a rope running over it, the rope end finishing in a ${RED} rounded tip, on ${VELLUM}.`],
  ['12', 'cleat', `A boat cleat in ${SLATE} with a rope wrapped around it, the rope end ${RED}, on ${VELLUM}.`],
  ['13', 'cable-tie', `A plastic cable tie looped around a bundle: the strap ${SLATE} and the ratchet head ${RED}, on ${VELLUM}.`],
  ['14', 'zipper', `A zipper: two interlocking rows of teeth in ${SLATE} joined by one ${RED} slider, on ${VELLUM}.`],
  // fit
  ['15', 'dovetail', `A dovetail wood joint: two interlocking blocks, one block ${SLATE} and the other ${RED}, perfectly fitted, on ${VELLUM}.`],
  ['16', 'hex-key', `An L-shaped hex key (Allen wrench) in ${SLATE} with its short tip ${RED}, on ${VELLUM}.`],
  ['17', 'socket', `A socket wrench head: a ${SLATE} hexagonal socket with a handle, one ${RED} ring around the socket opening, on ${VELLUM}.`],
  ['18', 'mobius', `A Mobius strip twisted into a loop, one face ${SLATE} and the other face ${RED}, clean flat vector, on ${VELLUM}.`],
  // more mechanisms
  ['19', 'marquee', `A selection marquee: a dashed ${SLATE} square with four corner handles, exactly one handle ${RED}, on ${VELLUM}.`],
  ['20', 'tally', `A tally count: four vertical strokes and one diagonal stroke across them, all ${SLATE} except one vertical stroke in ${RED}, on ${VELLUM}.`],
  ['21', 'splice', `Two rope ends spliced into one, the braided splice in ${SLATE} and one loose end ${RED}, on ${VELLUM}.`],
  ['22', 'fork', `One ${SLATE} path splitting into two branches, the fork point marked by a ${RED} node, on ${VELLUM}.`],
  ['23', 'turnstile', `A turnstile seen from above: three ${SLATE} rotating arms around a hub, one arm ${RED}, on ${VELLUM}.`],
  ['24', 'spindle', `A spindle with thread wound around it: ${SLATE} shaft with ${RED} thread, on ${VELLUM}.`],
  ['25', 'grommet', `A metal grommet punched through fabric, ${SLATE} ring with ${RED} stitching around it, on ${VELLUM}.`],
  ['26', 'recursive-s', `A single line drawing a letter S that returns exactly to its starting point, ${SLATE} line with a small ${RED} gap where it closes, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 4, logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 4000 + Number(id);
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

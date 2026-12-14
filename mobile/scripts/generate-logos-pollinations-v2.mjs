/**
 * SMAR logo collection, round 2: a total redo with new directions.
 * Different archetypes per mark (monogram, wordmark, mascot, badge, isometric,
 * pixel, negative space, knot, ...) instead of one clamp+node family.
 * Run: node scripts/generate-logos-pollinations-v2.mjs
 *
 * Auth: secret key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v2');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = 'black-forest-labs/flux.1-schnell';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Professional flat vector logo design, centered app-icon composition, crisp clean edges, high contrast, ' +
  'no gradients, no photographic elements, no mockup, no watermark, no extra text.';

const concepts = [
  ['01', 'monogram-s', `Geometric monogram letter S built from two interlocking curved segments, ${SLATE} on ${VELLUM}, nothing else, precise vector construction.`],
  ['02', 'wordmark', `Custom lowercase wordmark "smar" in a geometric sans-serif, tight spacing, the counter of the letter a is a ${RED} circle, ${SLATE} letters on ${VELLUM}.`],
  ['03', 'agent-face', `Minimal abstract agent face inside a rounded square: two ${RED} circular eyes and one subtle ${SLATE} smile line, flat vector app icon on ${VELLUM}.`],
  ['04', 'negative-s', `One solid ${RED} disc with a bold letter S cut out in negative space so the ${VELLUM} background shows through, flat vector.`],
  ['05', 'iso-cube', `Isometric cube built from precise 30 degree geometry, three ${SLATE} faces and one ${RED} face, on ${VELLUM}.`],
  ['06', 'knot', `Single continuous endless knot loop drawn as one ${SLATE} ribbon with exactly one ${RED} segment, flat vector on ${VELLUM}.`],
  ['07', 'spark', `Eight-point spark asterisk with alternating long and short points, seven points ${SLATE} and one point ${RED}, on ${VELLUM}.`],
  ['08', 'fold-s', `Letter S folded from a paper ribbon, two faces ${SLATE} and one face ${RED}, subtle fold edges, flat vector on ${VELLUM}.`],
  ['09', 'chevrons', `Three stacked chevron arrows pointing right, the top and bottom ${SLATE}, the middle ${RED}, forming an implied S, on ${VELLUM}.`],
  ['10', 'atom', `Atom symbol: three elliptical orbits crossing around one ${RED} nucleus, ${SLATE} orbits, on ${VELLUM}.`],
  ['11', 'badge', `Shield badge outline in ${SLATE} containing a bold letter S and one small ${RED} dot, flat vector on ${VELLUM}.`],
  ['12', 'bite-square', `Rounded square in ${SLATE} with a circular bite removed from one corner, and one ${RED} dot nestled exactly in the bite, on ${VELLUM}.`],
  ['13', 'quarter-arcs', `Three concentric quarter-circle arcs in ${SLATE}, the innermost arc segment ${RED}, precise geometry on ${VELLUM}.`],
  ['14', 'banner', `Vertical flag banner with a swallowtail bottom, ${SLATE} field and one ${RED} circle emblem, flat vector on ${VELLUM}.`],
  ['15', 'key-s', `Letter S in ${SLATE} whose lower terminal becomes a keyhole, with one ${RED} pin inside the keyhole, on ${VELLUM}.`],
  ['16', 'droplet', `One ${RED} droplet shape with a small ${SLATE} circle inside it, flat vector on ${VELLUM}.`],
  ['17', 'grid-s', `Three by three grid of squares where the cells forming an S are filled ${RED} and every other cell is only outlined ${SLATE}, on ${VELLUM}.`],
  ['18', 'bolt', `Bold lightning bolt in ${RED} with a ${SLATE} outline offset behind it like a hard shadow, flat vector on ${VELLUM}.`],
  ['19', 'compass', `Compass rose with four long and four short points, ${SLATE} points and the north point ${RED}, on ${VELLUM}.`],
  ['20', 'fingerprint', `Three concentric fingerprint arcs in ${SLATE} with one ${RED} dot at the base, flat vector on ${VELLUM}.`],
  ['21', 'lens', `Camera lens eye: outer ${SLATE} ring, inner ${RED} iris, one ${VELLUM} highlight dot, concentric flat vector on ${SLATE} background.`],
  ['22', 'bridge', `Suspension bridge arch with two ${SLATE} towers and a cable curve holding one ${RED} disc beneath, flat vector on ${VELLUM}.`],
  ['23', 'waveform', `Audio waveform shaped like an S, vertical bars alternating ${SLATE} with exactly one ${RED} bar, on ${VELLUM}.`],
  ['24', 'hexnut', `Hexagonal nut in ${SLATE} with a bold letter S cut out of its center and one thin ${RED} inner ring, on ${VELLUM}.`],
  ['25', 'split-circle', `Circle split into two offset halves, left half ${SLATE} and right half ${RED}, with a thin ${VELLUM} gap between them, on ${VELLUM}.`],
  ['26', 'pixel-s', `Five by five dot matrix forming the letter S, dots ${RED} where the S is and pale grey elsewhere, on ${VELLUM}.`],
];

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 2, logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const file = path.join(OUT_DIR, `${id}-${slug}.jpg`);
  if (fs.existsSync(file) && fs.statSync(file).size > 10000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 2000 + Number(id);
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
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, buf);
  manifest.logos.push({ id, slug, file: path.basename(file), prompt, model: MODEL, seed, provider: 'pollinations', generatedAt: new Date().toISOString() });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  results.push({ id, slug, ok: true, bytes: buf.length });
  console.log(`${id} ${slug}: ${buf.length} bytes`);
}

fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
const ok = results.filter((r) => r.ok).length;
console.log(`done: ${ok} generated this run, ${manifest.logos.length} in manifest`);

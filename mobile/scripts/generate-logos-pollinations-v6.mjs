/**
 * SMAR logo collection, round 6: dial / selector variations.
 * The turnstile read as a hub containing many agents with one active
 * (the Omnitrix archetype) - these are original dial constructions in the
 * SMAR palette, not copies of any existing mark. Resumable.
 * Run: node scripts/generate-logos-pollinations-v6.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v6');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Professional flat vector logo design, centered, crisp clean edges, high contrast, bold simple silhouette that reads at small size, ' +
  'no gradients, no photographic elements, no mockup, no watermark, no extra text.';

const concepts = [
  ['01', 'dial-core', `A circular ${SLATE} dial housing with one ${RED} selector segment at the top and three small notches cut into the ring, on ${VELLUM}.`],
  ['02', 'dial-orbit', `A central ${RED} hub with three ${SLATE} nodes orbiting it on thin curved tracks, on ${VELLUM}.`],
  ['03', 'dial-ring', `A thick ring split into three arcs, two arcs ${SLATE} and one arc ${RED}, with a small ${SLATE} hub dot in the middle, on ${VELLUM}.`],
  ['04', 'dial-ticks', `A clock-like ${SLATE} dial with twelve short tick marks and one longer ${RED} pointer tick at the top, on ${VELLUM}.`],
  ['05', 'dial-bloom', `A ${RED} core with three ${SLATE} petal shapes rotating around it, on ${VELLUM}.`],
  ['06', 'dial-aperture', `A segmented aperture ring in ${SLATE} with exactly one segment ${RED} and an open center, on ${VELLUM}.`],
  ['07', 'dial-compass', `A ${SLATE} compass dial with one bold ${RED} needle pointing up, on ${VELLUM}.`],
  ['08', 'dial-lock', `A ${SLATE} combination lock dial with one ${RED} notch mark, on ${VELLUM}.`],
  ['09', 'dial-puck', `A solid ${SLATE} puck with one ${RED} wedge cut into its edge, on ${VELLUM}.`],
  ['10', 'dial-rotor', `A ${SLATE} rotor with three blades around a hub, one blade ${RED}, on ${VELLUM}.`],
  ['11', 'dial-split-ring', `A ring split into two halves, left half ${SLATE} and right half ${RED}, with a ${VELLUM} gap, on ${VELLUM}.`],
  ['12', 'dial-hex', `A ${SLATE} hexagonal hub with three short arms, one arm ${RED}, on ${VELLUM}.`],
  ['13', 'dial-nested', `Two concentric rings: outer ring ${SLATE} with one ${RED} segment, inner ring ${SLATE}, on ${VELLUM}.`],
  ['14', 'dial-star', `A three-point star inside a thin ${SLATE} circle, one point of the star ${RED}, on ${VELLUM}.`],
  ['15', 'dial-hourglass', `A ${SLATE} circle containing an hourglass shape whose lower half is ${RED}, flat vector on ${VELLUM}.`],
  ['16', 'dial-selector', `A ${SLATE} selector switch: a circle with a lever pointing up, the lever handle ${RED}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 6, direction: 'dial/selector', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 6000 + Number(id);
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

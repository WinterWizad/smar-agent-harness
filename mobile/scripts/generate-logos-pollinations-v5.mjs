/**
 * SMAR logo collection, round 5: turnstile variations (user-selected direction).
 * 20 distinct constructions of the turnstile idea. Resumable.
 * Run: node scripts/generate-logos-pollinations-v5.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v5');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Professional flat vector logo design, centered, crisp clean edges, high contrast, bold simple silhouette that reads at small size, ' +
  'no gradients, no photographic elements, no mockup, no watermark, no extra text.';

const concepts = [
  ['01', 'turnstile-top-3', `A turnstile seen from directly above: three arms at 120 degrees around a central hub, two arms ${SLATE} and one arm ${RED}, on ${VELLUM}.`],
  ['02', 'turnstile-top-4', `A turnstile seen from above with four arms at 90 degrees, three arms ${SLATE} and one arm ${RED}, on ${VELLUM}.`],
  ['03', 'turnstile-hub', `A turnstile hub as a solid ${SLATE} circle with three short radial arms, one arm ${RED}, on ${VELLUM}.`],
  ['04', 'turnstile-gate', `A subway turnstile with a gate housing on one side, the arms ${SLATE} and the gate light ${RED}, on ${VELLUM}.`],
  ['05', 'turnstile-arc', `A turnstile arm assembly with a thin curved motion arc above it suggesting rotation, arms ${SLATE} and one arm ${RED}, on ${VELLUM}.`],
  ['06', 'turnstile-isometric', `An isometric three-arm turnstile, the arms in ${SLATE} and the top face of one arm ${RED}, on ${VELLUM}.`],
  ['07', 'turnstile-negative', `A ${RED} disc with a three-arm turnstile cut out of it in negative space, on ${VELLUM}.`],
  ['08', 'turnstile-y', `A three-arm turnstile shaped like a Y, two arms ${SLATE} and the third arm ${RED}, on ${VELLUM}.`],
  ['09', 'turnstile-app', `A rounded square app icon in ${SLATE} containing a ${RED} turnstile arm and two ${VELLUM} arms, flat vector.`],
  ['10', 'turnstile-ticket', `A turnstile arm with a small ticket card slot beside it, arms ${SLATE}, the ticket ${RED}, on ${VELLUM}.`],
  ['11', 'turnstile-dashed', `A turnstile hub with three arms, one arm ${RED} and the others drawn as dashed ${SLATE} lines, on ${VELLUM}.`],
  ['12', 'turnstile-cross', `A four-arm turnstile forming a cross, all arms ${SLATE} except the top arm ${RED}, on ${VELLUM}.`],
  ['13', 'turnstile-double', `Two opposing turnstile hubs with interleaving arms, hubs ${SLATE} and one arm ${RED}, on ${VELLUM}.`],
  ['14', 'turnstile-arrow', `A turnstile hub with one ${RED} arm ending in an arrowhead, other arms ${SLATE}, on ${VELLUM}.`],
  ['15', 'turnstile-triangle', `A turnstile whose three arms are thick rounded bars meeting a triangular hub, one bar ${RED}, the rest ${SLATE}, on ${VELLUM}.`],
  ['16', 'turnstile-spin', `A turnstile arm assembly with a spiral motion trail, arms ${SLATE}, trail ${RED}, on ${VELLUM}.`],
  ['17', 'turnstile-stop', `A turnstile with one arm blocked by a small stop block, arms ${SLATE} and the stop block ${RED}, on ${VELLUM}.`],
  ['08a', 'turnstile-keycard', `A turnstile with a key card reader post beside it, turnstile ${SLATE}, reader light ${RED}, on ${VELLUM}.`],
  ['19', 'turnstile-monogram', `A turnstile arm assembly where the three arms form a hidden letter S, one arm ${RED}, on ${VELLUM}.`],
  ['20', 'turnstile-minimal', `The most minimal turnstile mark possible: a ${SLATE} hub with three thin arms, one short ${RED} arm, lots of empty space, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 5, direction: 'turnstile', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 5000 + Number(id.replace(/\D/g, ''));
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

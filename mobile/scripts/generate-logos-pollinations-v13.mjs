/**
 * SMAR logo collection, round 13: the two accepted directions.
 * watch-mask-hub and watch-stack, 20 variations, bold graphic-print style.
 * Resumable.
 * Run: node scripts/generate-logos-pollinations-v13.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v13');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Bold graphic poster print style, flat solid ink shapes, hard clean edges, screen-print aesthetic, ' +
  'strictly two-dimensional, centered, generous margin, ' +
  'no shading, no gradients, no highlights, no 3D render, no photorealism, no painterly texture, ' +
  'no text, no letters, no watermark, no mockup.';

const concepts = [
  // --- mask-hub family ---
  ['01', 'mask-hub-4', `A central angular mask shape with four smaller masks attached around it like satellites, ${SLATE} masks with exactly one mask ${RED}, on ${VELLUM}.`],
  ['02', 'mask-hub-ring', `A central mask inside a thin ring of six tiny masks, ${SLATE} with exactly one mask ${RED}, on ${VELLUM}.`],
  ['03', 'mask-hub-orbit-3', `A central mask with three masks orbiting at different angles on thin curved tracks, ${SLATE} with one orbiter ${RED}, on ${VELLUM}.`],
  ['04', 'mask-hub-spiral', `Masks spiraling outward from a central mask, growing smaller toward the edge, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['05', 'mask-hub-cluster', `A tight cluster of seven overlapping masks, one large central mask and six smaller ones, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['06', 'mask-hub-dark', `A central ${VELLUM} mask with smaller masks around it on a ${SLATE} background, exactly one mask ${RED}, flat poster composition.`],
  ['07', 'mask-hub-red-core', `A central ${RED} mask surrounded by four smaller ${SLATE} masks, on ${VELLUM}.`],
  ['08', 'mask-hub-quad', `Four masks at the cardinal points around a central empty gap, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['09', 'mask-hub-hex', `Masks arranged in a hexagonal formation, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['10', 'mask-hub-minimal', `Only three masks: one large central mask and two small ones, ${SLATE} with one small mask ${RED}, generous empty space, on ${VELLUM}.`],
  // --- stack family ---
  ['11', 'stack-3', `Three overlapping mask silhouettes in a diagonal stack, ${SLATE} with the top mask ${RED}, on ${VELLUM}.`],
  ['12', 'stack-5', `Five masks cascading like a deck of cards, each slightly offset, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['13', 'stack-fan', `Masks fanned out like a hand of cards from one pivot, ${SLATE} with the front mask ${RED}, on ${VELLUM}.`],
  ['14', 'stack-vertical', `Masks stacked vertically, each offset sideways, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['15', 'stack-dark', `${VELLUM} masks stacked on a ${SLATE} background, exactly one mask ${RED}, flat poster composition.`],
  ['16', 'stack-red-top', `A stack of ${SLATE} masks with the top mask ${RED}, on ${VELLUM}.`],
  ['17', 'stack-red-middle', `A stack of five masks with the middle mask ${RED} and the rest ${SLATE}, on ${VELLUM}.`],
  ['18', 'stack-tight', `Tightly overlapping masks forming one dense combined silhouette, ${SLATE} with one sliver ${RED}, on ${VELLUM}.`],
  ['19', 'stack-loose', `Masks barely overlapping with visible gaps between them, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['20', 'stack-mixed', `A stack of different mask shapes - one angular, one round, one spiked, one smooth - ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 13, direction: 'mask-hub + stack (accepted directions)', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`) && !f.includes('test'));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 13000 + Number(id);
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

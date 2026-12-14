/**
 * SMAR logo collection, round 11: dissolving face variations.
 * One face breaking into many shards (many agents, one identity) -
 * the direction chosen from round 10. Illustrated flat-vector style. Resumable.
 * Run: node scripts/generate-logos-pollinations-v11.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v11');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Flat vector illustration style, bold shapes, strong silhouette, centered, ' +
  'no gradients, no text, no letters, no watermark, no mockup.';

const concepts = [
  ['01', 'dissolve-side', `A human face on the left dissolving into many small triangular shards flying to the right, the face ${SLATE} with exactly one shard ${RED}, on ${VELLUM}.`],
  ['02', 'dissolve-up', `A human face at the bottom dissolving upward into many small geometric shards, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['03', 'dissolve-radial', `A human face exploding outward into shards in all directions, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['04', 'dissolve-trail', `A face in profile with a long trail of small shards streaming behind it, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['05', 'dissolve-half', `A human face where the left half is solid ${SLATE} and the right half is dissolving into loose shards, one shard ${RED}, on ${VELLUM}.`],
  ['06', 'dissolve-dark', `A human face dissolving into many shards on a ${SLATE} background, the shards in ${VELLUM} and grey tones with exactly one shard ${RED}.`],
  ['07', 'dissolve-squares', `A human face dissolving into many small squares and rectangles, the face ${SLATE} with one square ${RED}, on ${VELLUM}.`],
  ['08', 'dissolve-mixed', `A human face dissolving into a mix of triangles, circles and slivers, the face ${SLATE} with one shape ${RED}, on ${VELLUM}.`],
  ['09', 'dissolve-dense', `A human face densely fragmented into many tiny shards with thin gaps, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['10', 'dissolve-sparse', `A minimal human face breaking into just a few large bold shards flying away, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['11', 'dissolve-profile-bold', `A bold side profile of a face dissolving at the back of the head into shards, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['12', 'dissolve-reform', `A face partly dissolved: shards on the left, assembling back into a face on the right, ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['13', 'dissolve-swirl', `A human face dissolving into a spiral swirl of shards, the face ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['14', 'dissolve-grid', `A human face fragmenting along a grid into offset tiles, the face ${SLATE} with one tile ${RED}, on ${VELLUM}.`],
  ['15', 'dissolve-vertical', `A human face splitting vertically into two halves that are further breaking into shards, ${SLATE} with one shard ${RED}, on ${VELLUM}.`],
  ['16', 'dissolve-face-red', `A human face dissolving into shards where the face is ${RED} and all shards are ${SLATE}, on ${VELLUM}.`],
  ['17', 'dissolve-hex', `A human face dissolving into hexagonal shards like a shattered honeycomb, the face ${SLATE} with one hexagon ${RED}, on ${VELLUM}.`],
  ['18', 'dissolve-pixel', `A human face dissolving into pixel-like square blocks of different sizes, the face ${SLATE} with one block ${RED}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 11, direction: 'dissolving face', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 11000 + Number(id);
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

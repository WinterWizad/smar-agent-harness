/**
 * SMAR logo collection, round 10: "many faces" - a face assembled from many
 * shards (many agents, one identity), after the MANY FACES poster reference.
 * Illustrated flat-vector style. Resumable.
 * Run: node scripts/generate-logos-pollinations-v10.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v10');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = process.env.LOGO_MODEL ?? 'black-forest-labs/flux.2-klein-4b';

const SLATE = 'slate black #101828';
const RED = 'vermillion red #e42b0c';
const VELLUM = 'warm off-white #f5f5f5';

const BASE =
  'Flat vector illustration style, bold shapes, strong silhouette, centered, ' +
  'no gradients, no text, no letters, no watermark, no mockup.';

const concepts = [
  ['01', 'face-shards-light', `A human face assembled from many angular geometric shards, each shard a slightly different ${SLATE} tone, exactly one shard ${RED}, on ${VELLUM}.`],
  ['02', 'face-shards-dark', `A human face assembled from many angular geometric shards in ${VELLUM} and grey tones, exactly one shard ${RED}, on a ${SLATE} background.`],
  ['03', 'profile-shards', `A side profile of a face made of overlapping triangular shards, ${SLATE} with one ${RED} shard, on ${VELLUM}.`],
  ['04', 'mask-tiles', `A face mask made of triangular tiles with gaps between them, ${SLATE} tiles and one ${RED} tile, on ${VELLUM}.`],
  ['05', 'puzzle-face', `A face built from puzzle-like pieces, ${SLATE} pieces with one ${RED} piece, on ${VELLUM}.`],
  ['06', 'mosaic-face', `A face as a mosaic of small squares, ${SLATE} with one ${RED} square, on ${VELLUM}.`],
  ['07', 'split-face', `A face split into two halves, the left half ${SLATE} and the right half ${RED}, on ${VELLUM}.`],
  ['08', 'paper-face', `A face made of layered paper-cut shapes, ${SLATE} layers with one ${RED} layer, on ${VELLUM}.`],
  ['09', 'dissolving-face', `A face dissolving into many small shards flying outward, ${SLATE} shards with one ${RED} shard, on ${VELLUM}.`],
  ['10', 'circle-face', `A face built from many overlapping circles of different sizes, ${SLATE} circles with one ${RED} circle, on ${VELLUM}.`],
  ['11', 'lowpoly-face', `A low-poly human face made of flat triangles, ${SLATE} tones with one ${RED} triangle, on ${VELLUM}.`],
  ['12', 'kintsugi-face', `A face with golden-crack style seams repaired in ${RED}, the face itself ${SLATE}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 10, direction: 'many faces', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 10000 + Number(id);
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

/**
 * SMAR logo collection, round 12: watch-face hub showing many agent forms.
 * The archetype is a wristwatch-like device whose face displays a roster of
 * many different creature/agent silhouettes - original dial constructions,
 * not copies of any existing mark. Bold graphic-print style. Resumable.
 * Run: node scripts/generate-logos-pollinations-v12.mjs
 * Auth: key from ~/.config/opencode/pollinations.key (never printed).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos-v12');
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
  ['01', 'watch-ring-faces', `A circular watch-like device face with a thick ${SLATE} bezel, and around the inside rim a ring of small distinct agent silhouettes - a claw, a wing, an eye, a horn - in ${SLATE}, exactly one silhouette ${RED}, on ${VELLUM}.`],
  ['02', 'watch-quad', `A circular device face divided into four quadrants, each quadrant containing a different small creature silhouette in ${SLATE}, exactly one quadrant ${RED}, on ${VELLUM}.`],
  ['03', 'watch-split-core', `A circular dial split by a bold abstract angular gap in the middle, small agent silhouettes filling both halves, ${SLATE} with one silhouette ${RED}, on ${VELLUM}.`],
  ['04', 'watch-roster-grid', `A circular bezel containing a grid of nine small different agent glyphs - eye, claw, antenna, wing, fang - in ${SLATE}, exactly one glyph ${RED}, on ${VELLUM}.`],
  ['05', 'watch-many-eyes', `A central large ${SLATE} eye surrounded by six smaller eyes of different shapes, one small eye ${RED}, on ${VELLUM}.`],
  ['06', 'watch-stack', `A stack of overlapping mask silhouettes inside a circular bezel, each mask slightly different, ${SLATE} with one mask ${RED}, on ${VELLUM}.`],
  ['07', 'watch-cameo', `A ring of profile faces like carved cameos around a dark dial, profiles ${SLATE} with one profile ${RED}, on ${VELLUM}.`],
  ['08', 'watch-mask-hub', `A central angular mask shape with four smaller masks attached around it like satellites, ${SLATE} masks with one ${RED}, on ${VELLUM}.`],
  ['09', 'watch-creatures', `A dial containing five wildly different creature silhouettes - one spiky, one round, one tall, one wide, one tiny - in ${SLATE}, exactly one ${RED}, on ${VELLUM}.`],
  ['10', 'watch-red-core', `A dark ${SLATE} circular device face with a ${RED} core, and ${VELLUM} creature silhouettes arranged around the core, on ${VELLUM}.`],
  ['11', 'watch-slice', `A circular dial cut into six wedge segments, each wedge holding a different tiny silhouette, ${SLATE} wedges with one wedge ${RED}, on ${VELLUM}.`],
  ['12', 'watch-totem', `A vertical totem stack of three different mask faces inside a circular bezel, ${SLATE} with the top mask ${RED}, on ${VELLUM}.`],
  ['13', 'watch-fracture', `A circular face cracked into angular pieces, each piece containing a tiny different face, ${SLATE} with one piece ${RED}, on ${VELLUM}.`],
  ['14', 'watch-orbit', `A central agent shape with three different agent shapes orbiting it in a ring, ${SLATE} with one orbiter ${RED}, on ${VELLUM}.`],
  ['15', 'watch-badge', `A shield-like badge containing a cluster of many small different faces, ${SLATE} with one face ${RED}, on ${VELLUM}.`],
  ['16', 'watch-minimal', `A minimal circular dial with only three different small silhouettes inside, ${SLATE} with one ${RED}, generous empty space, on ${VELLUM}.`],
  ['17', 'watch-dark-poster', `The same dial idea on a ${SLATE} background: a ${VELLUM} bezel ring with dark creature silhouettes inside, one silhouette ${RED}, bold poster composition.`],
  ['18', 'watch-negative', `A solid ${SLATE} circle with creature silhouettes cut out as ${VELLUM} negative space, one cutout ${RED}, on ${VELLUM}.`],
];

const EXT = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { model: MODEL, provider: 'Pollinations via gen.pollinations.ai (Google account)', round: 12, direction: 'watch-face hub showing many agent forms', logos: [] };

const results = [];
for (const [id, slug, concept] of concepts) {
  const existing = fs.readdirSync(OUT_DIR).find((f) => f.startsWith(`${id}-${slug}.`));
  if (existing && fs.statSync(path.join(OUT_DIR, existing)).size > 5000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${BASE}`;
  const seed = 12000 + Number(id);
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

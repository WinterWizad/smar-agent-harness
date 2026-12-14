/**
 * Generates the SMAR logo collection through the Pollinations image API.
 * 26 distinct concepts, one prompt each, resumable (existing files are kept).
 * Run: node scripts/generate-logos-pollinations.mjs
 *
 * Auth: the secret key is read from ~/.config/opencode/pollinations.key and is
 * never printed. Base URL and endpoints follow https://gen.pollinations.ai/docs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_FILE = path.join(os.homedir(), '.config', 'opencode', 'pollinations.key');
const KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const MODEL = 'black-forest-labs/flux.1-schnell';

const STYLE =
  'Flat 2D vector logo mark for a tech brand called SMAR, app-icon composition, bold geometric shapes, ' +
  'slate black #101828 and vermillion red #e42b0c on a warm off-white #f5f5f5 background, centered, generous margin, ' +
  'no gradients, no shadows, no 3D, no text, no letters, no watermark.';

const concepts = [
  ['01', 'clamp', 'A precision two-jaw mechanical clamp gripping one solid vermillion sphere, the jaws symmetric with rounded tips.'],
  ['02', 'ribbon-s', 'A bold ribbon letter S drawn as one continuous thick stroke with rounded ends, its waist interrupted by one solid vermillion disc.'],
  ['03', 'stamp-s', 'A solid vermillion rounded square with a bold letter S knocked out in off-white, and one small slate disc in the open counter of the S.'],
  ['04', 'split-square', 'A bold slate square split by one diagonal gap, the two halves offset like sliding panels, with a vermillion disc seated in the gap.'],
  ['05', 'hex-socket', 'A bold slate hexagonal socket outline with one edge missing, and one vermillion disc seated inside it.'],
  ['06', 'eclipse', 'A thick slate crescent, and one vermillion disc nested in the crescent opening.'],
  ['07', 'pin', 'A bold slate map-pin silhouette whose circular eye is filled solid vermillion.'],
  ['08', 'arch', 'A wide slate arch like a bridge cradling one vermillion sphere beneath it.'],
  ['09', 'route', 'A right-angled slate route with rounded corners ending at one vermillion node.'],
  ['10', 'aperture', 'A segmented slate ring with four gaps around one vermillion node.'],
  ['11', 'keyhole', 'A slate rounded-square frame containing a keyhole whose circular pin is vermillion.'],
  ['12', 'funnel', 'A bold slate funnel with one vermillion sphere passing through its neck.'],
  ['13', 'link', 'Two interlocked slate rings with one vermillion disc at their overlap.'],
  ['14', 'hook', 'A bold slate crane hook holding one vermillion sphere from above.'],
  ['15', 'orbit', 'One vermillion node circled by a single thin slate orbit ring with a small slate satellite dot.'],
  ['16', 'arrow', 'A bold slate arrowhead pointing at one vermillion node.'],
  ['17', 'weave', 'Two slate straps crossing over and under, with one vermillion rounded square at the crossing.'],
  ['18', 'spiral', 'A single slate spiral arm winding into one vermillion node at its center.'],
  ['19', 'frame', 'A slate rounded frame broken at one point by a vermillion node sitting on its edge.'],
  ['20', 'bridge', 'Two discs joined by a slate beam, the left disc slate and the right disc vermillion.'],
  ['21', 'plug', 'A slate plug with two prongs seated into one vermillion socket block.'],
  ['22', 'grid', 'A slate grid of two vertical and two horizontal bars with one vermillion node in the center cell.'],
  ['23', 'compass', 'A four-point slate star with one vermillion node at its center.'],
  ['24', 'signal', 'Three vertical slate bars of different heights with one vermillion node above the tallest.'],
  ['25', 'quarter', 'A bold slate quarter arc ending at one vermillion node.'],
  ['26', 'stack', 'Three stacked slate layers of decreasing width with one vermillion node seated in the top layer.'],
];

fs.mkdirSync(OUT_DIR, { recursive: true });

const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : { model: MODEL, logos: [] };
manifest.model = MODEL;
manifest.provider = 'Pollinations (gen.pollinations.ai), signed in with Google account';
manifest.logos = manifest.logos.filter((l) => l.provider === 'pollinations');

const results = [];
for (const [id, slug, concept] of concepts) {
  const file = path.join(OUT_DIR, `${id}-${slug}.png`);
  if (fs.existsSync(file) && fs.statSync(file).size > 10000) {
    console.log(`${id} ${slug}: exists, skipped`);
    continue;
  }
  const prompt = `${concept} ${STYLE}`;
  const seed = 1000 + Number(id);
  const url =
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}` +
    `?model=${encodeURIComponent(MODEL)}&width=1024&height=1024&seed=${seed}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!res.ok) {
    const body = await res.text();
    console.error(`${id} ${slug}: HTTP ${res.status} ${body.slice(0, 200)}`);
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
  results.push({ id, slug, ok: true, bytes: buf.length });
  console.log(`${id} ${slug}: ${buf.length} bytes`);
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
}

fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
const ok = results.filter((r) => r.ok).length;
console.log(`done: ${ok}/${concepts.length} generated this run, ${manifest.logos.length} total in manifest`);

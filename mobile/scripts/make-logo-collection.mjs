/**
 * SMAR logo collection: 26 structurally different marks in one brand language.
 * Each mark is vector geometry on a 512 grid; the script renders every mark to
 * PNG plus a contact sheet with 220 / 48 / 24 px checks.
 * Run: node scripts/make-logo-collection.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const RED = '#e42b0c';
const VELLUM = '#f5f5f5';
const WHITE = '#ffffff';

const S = (d, color = SLATE, w = 44, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const DOT = (cx, cy, r, color = RED) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`;
const RING = (cx, cy, r, w, color = SLATE) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${w}"/>`;
const FILL = (d, color = SLATE) => `<path d="${d}" fill="${color}"/>`;

// --- shared constructions -------------------------------------------------
const arc = (cx, cy, r, a1, a2) => {
  const p = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy - r * Math.sin((a * Math.PI) / 180)];
  const [x1, y1] = p(a1);
  const [x2, y2] = p(a2);
  const large = Math.abs(a2 - a1) > 180 ? 1 : 0;
  const sweep = a2 < a1 ? 1 : 0;
  return { d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`, x1, y1, x2, y2 };
};

const brokenArc = (cx, cy, r, a1, a2, w, color = SLATE) => {
  const a = arc(cx, cy, r, a1, a2);
  return S(a.d, color, w);
};

// --- the collection -------------------------------------------------------
const marks = [];

// 01 Clamp: two rigid jaws with tangs holding the node.
{
  const g = 20, w = 44, ball = 92, R = ball + g + w / 2;
  const jaw = (a1, a2, tang) => {
    const p = (a, rr = R) => [256 + rr * Math.cos((a * Math.PI) / 180), 256 - rr * Math.sin((a * Math.PI) / 180)];
    const [x1, y1] = p(a1), [x2, y2] = p(a2);
    const [tx1, ty1] = p(a1, R + tang), [tx2, ty2] = p(a2, R + tang);
    return S(`M ${tx1} ${ty1} L ${x1} ${y1} A ${R} ${R} 0 0 ${a1 > a2 ? 1 : 0} ${x2} ${y2} L ${tx2} ${ty2}`, SLATE, w);
  };
  marks.push({
    id: '01', name: 'Clamp', note: 'Two rigid jaws cradle the node: the harness as a precision grip.',
    inner: jaw(125, 235, 34) + jaw(305, 415, 34) + DOT(256, 256, ball),
  });
}

// 02 Ribbon S: the S is broken at its waist by the node.
marks.push({
  id: '02', name: 'Ribbon S', note: 'One ribbon S whose waist is the node.',
  inner:
    S('M 334 156 C 334 100 178 100 178 192 C 178 236 232 256 256 256', SLATE, 52) +
    S('M 178 356 C 178 412 334 412 334 320 C 334 276 280 256 256 256', SLATE, 52) +
    DOT(256, 256, 36),
});

// 03 Stamp S: solid field, S knocked out, node in the counter.
marks.push({
  id: '03', name: 'Stamp S', note: 'Solid field with the S knocked out; the node sits in the counter.',
  inner:
    `<rect x="96" y="96" width="320" height="320" rx="56" fill="${RED}"/>` +
    S('M 292 176 C 292 136 220 136 220 198 C 220 228 246 246 256 250', VELLUM, 34) +
    S('M 220 336 C 220 376 292 376 292 314 C 292 284 266 258 256 250', VELLUM, 34) +
    DOT(256, 250, 18, SLATE),
});

// 04 Bracket pair: typographic brackets around the node.
marks.push({
  id: '04', name: 'Brackets', note: 'A typographic bracket pair around the node.',
  inner:
    S('M 190 140 H 146 Q 124 140 124 162 V 350 Q 124 372 146 372 H 190', SLATE, 36) +
    S('M 322 140 H 366 Q 388 140 388 162 V 350 Q 388 372 366 372 H 322', SLATE, 36) +
    DOT(256, 256, 64),
});

// 05 Hex socket: hexagonal frame open at the top-right, node seated inside.
{
  const r = 150;
  const v = (a) => [256 + r * Math.cos((a * Math.PI) / 180), 256 - r * Math.sin((a * Math.PI) / 180)];
  const pts = [0, 60, 120, 180, 240, 300].map(v);
  const d = `M ${pts[1][0]} ${pts[1][1]} L ${pts[2][0]} ${pts[2][1]} L ${pts[3][0]} ${pts[3][1]} L ${pts[4][0]} ${pts[4][1]} L ${pts[5][0]} ${pts[5][1]} L ${pts[0][0]} ${pts[0][1]}`;
  marks.push({
    id: '05', name: 'Hex socket', note: 'Hexagonal socket, one edge open, node seated inside.',
    inner: S(d, SLATE, 40) + DOT(256, 256, 64),
  });
}

// 06 Eclipse: crescent field with the node in its opening.
marks.push({
  id: '06', name: 'Eclipse', note: 'A crescent field; the node occupies the light it leaves open.',
  inner: `<circle cx="256" cy="256" r="164" fill="${SLATE}"/>` +
    `<circle cx="306" cy="256" r="124" fill="${VELLUM}"/>` + DOT(330, 256, 62),
});

// 07 Pin: a location pin whose eye is the node.
marks.push({
  id: '07', name: 'Pin', note: 'A pin silhouette whose eye is the node.',
  inner:
    S('M 256 120 C 200 120 156 164 156 220 C 156 296 256 392 256 392 C 256 392 356 296 356 220 C 356 164 312 120 256 120 Z', SLATE, 40) +
    DOT(256, 220, 44),
});

// 08 Arch cradle: a wide arch over the node.
marks.push({
  id: '08', name: 'Arch', note: 'A single wide arch cradling the node.',
  inner: S('M 130 356 V 250 Q 130 152 256 152 Q 382 152 382 250 V 356', SLATE, 46) + DOT(256, 300, 64),
});

// 09 Route: a right-angled path ending at the node.
marks.push({
  id: '09', name: 'Route', note: 'A routed path whose destination is the node.',
  inner:
    S('M 150 160 H 296 Q 340 160 340 204 V 308 Q 340 352 296 352 H 300', SLATE, 36) + DOT(256, 352, 48),
});

// 10 Aperture: segmented ring around the node.
marks.push({
  id: '10', name: 'Aperture', note: 'A segmented ring around the node.',
  inner:
    `<circle cx="256" cy="256" r="150" fill="none" stroke="${SLATE}" stroke-width="40" stroke-dasharray="160 75.6" transform="rotate(-14 256 256)"/>` +
    DOT(256, 256, 56),
});

// 11 Keyhole: frame with a keyhole whose pin is the node.
marks.push({
  id: '11', name: 'Keyhole', note: 'A framed keyhole; the node is its pin.',
  inner:
    `<rect x="120" y="120" width="272" height="272" rx="64" fill="none" stroke="${SLATE}" stroke-width="40"/>` +
    DOT(256, 226, 44) + FILL('M 236 250 H 276 L 290 330 H 222 Z', SLATE),
});

// 12 Gate: two posts, a crossbar, the node between them.
marks.push({
  id: '12', name: 'Gate', note: 'A gate holds the node between its posts.',
  inner:
    S('M 160 140 V 372', SLATE, 44) + S('M 352 140 V 372', SLATE, 44) +
    S('M 160 200 H 352', SLATE, 44) + DOT(256, 292, 48),
});

// 13 Link: two interlocked rings with the node at the overlap.
marks.push({
  id: '13', name: 'Link', note: 'Two interlocked links; the node is the overlap.',
  inner: RING(206, 256, 88, 36) + RING(306, 256, 88, 36) + DOT(256, 256, 36),
});

// 14 Hook: a crane hook holding the node.
marks.push({
  id: '14', name: 'Hook', note: 'A hook holds the node from above.',
  inner:
    S('M 316 140 V 300 Q 316 360 256 360 Q 196 360 196 300', SLATE, 44) + DOT(256, 294, 66),
});

// 15 Tri-clamp: three arms at 120 degrees around the node.
{
  let d = '';
  for (const a of [30, 150, 270]) d += brokenArc(256, 256, 120, a, a + 60, 40);
  marks.push({
    id: '15', name: 'Tri-clamp', note: 'Three arms at 120 degrees: a symmetric grip.',
    inner: d + DOT(256, 256, 60),
  });
}

// 16 Crosshair: four ticks aimed at the node.
marks.push({
  id: '16', name: 'Crosshair', note: 'Four corner ticks aimed at the node.',
  inner:
    S('M 96 96 L 176 176', SLATE, 40) + S('M 416 96 L 336 176', SLATE, 40) +
    S('M 96 416 L 176 336', SLATE, 40) + S('M 416 416 L 336 336', SLATE, 40) +
    DOT(256, 256, 64),
});

// 17 Weave: two straps crossing, node at the crossing.
marks.push({
  id: '17', name: 'Weave', note: 'Two straps weave; the node marks the crossing.',
  inner:
    `<rect x="90" y="226" width="136" height="60" rx="30" fill="${SLATE}"/>` +
    `<rect x="286" y="226" width="136" height="60" rx="30" fill="${SLATE}"/>` +
    `<rect x="226" y="90" width="60" height="332" rx="30" fill="${SLATE}"/>` +
    `<rect x="214" y="214" width="84" height="84" rx="18" fill="${RED}"/>`,
});

// 18 Spiral: one arm winding into the node.
{
  const pts = [];
  const turns = 1.6;
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    const a = t * turns * Math.PI * 2;
    const r = 26 + 120 * t;
    pts.push([256 + r * Math.cos(a), 256 + r * Math.sin(a)]);
  }
  marks.push({
    id: '18', name: 'Spiral', note: 'A single arm winds in to the node.',
    inner: S('M ' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L '), SLATE, 40) + DOT(256, 256, 34),
  });
}

// 19 Frame node: frame broken at the top by the node.
marks.push({
  id: '19', name: 'Frame', note: 'A frame broken by the node on its edge.',
  inner:
    S('M 176 140 H 162 Q 140 140 140 162 V 336 Q 140 372 176 372 H 336 Q 372 372 372 336 V 162 Q 372 140 350 140 H 336', SLATE, 40) +
    DOT(256, 140, 54),
});

// 20 Bridge: two nodes joined by a beam.
marks.push({
  id: '20', name: 'Bridge', note: 'Two nodes, one beam: a harness between agents.',
  inner:
    `<rect x="176" y="236" width="160" height="40" rx="20" fill="${SLATE}"/>` +
    DOT(176, 256, 48, SLATE) + DOT(336, 256, 48),
});

// 21 Plug: prongs seated in the node.
marks.push({
  id: '21', name: 'Plug', note: 'A plug seats two prongs in the node.',
  inner:
    `<rect x="208" y="272" width="96" height="88" rx="22" fill="${RED}"/>` +
    S('M 232 128 V 272', SLATE, 28) + S('M 280 128 V 272', SLATE, 28) +
    S('M 216 128 H 296', SLATE, 28),
});

// 22 Hash grid: the node in the center cell of a grid.
marks.push({
  id: '22', name: 'Grid', note: 'A grid with the node in its center cell.',
  inner:
    S('M 190 120 V 392', SLATE, 36) + S('M 322 120 V 392', SLATE, 36) +
    S('M 120 190 H 392', SLATE, 36) + S('M 120 322 H 392', SLATE, 36) +
    DOT(256, 256, 44),
});

// 23 Compass: four-point star with the node at its center.
marks.push({
  id: '23', name: 'Compass', note: 'A four-point star; the node is its center.',
  inner: FILL('M 256 96 L 292 220 L 416 256 L 292 292 L 256 416 L 220 292 L 96 256 L 220 220 Z', SLATE) + DOT(256, 256, 36),
});

// 24 Equalizer: three bars, node above the tallest.
marks.push({
  id: '24', name: 'Signal', note: 'Three signals; the node rides the tallest.',
  inner:
    S('M 176 360 V 220', SLATE, 48) + S('M 256 380 V 160', SLATE, 48) + S('M 336 360 V 260', SLATE, 48) +
    DOT(256, 128, 34),
});

// 25 Quarter turn: quarter arc with the node at its end.
marks.push({
  id: '25', name: 'Quarter', note: 'A quarter turn ends at the node.',
  inner:
    S('M 372 140 A 232 232 0 0 1 140 372', SLATE, 48) + DOT(140, 372, 56),
});

// 26 Stack: three layers, the node seated in the top one.
marks.push({
  id: '26', name: 'Stack', note: 'Stacked layers; the node sits in the top one.',
  inner:
    `<rect x="140" y="300" width="232" height="56" rx="28" fill="${SLATE}"/>` +
    `<rect x="170" y="220" width="172" height="56" rx="28" fill="${SLATE}"/>` +
    `<rect x="200" y="140" width="112" height="56" rx="28" fill="${SLATE}"/>` +
    DOT(256, 168, 36),
});

// --- rendering ------------------------------------------------------------
const doc = (inner, size = 512, bg = VELLUM) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/>${inner}</svg>`;

const OUT_DIR = path.resolve(import.meta.dirname, '../../design/brand/logos');
fs.mkdirSync(OUT_DIR, { recursive: true });
// Remove previous renders so renamed marks do not leave stale files behind.
for (const f of fs.readdirSync(OUT_DIR)) {
  if (/^smar-logo-.*\.png$/.test(f)) fs.unlinkSync(path.join(OUT_DIR, f));
}

const card = (m) => `
  <article>
    <div class="head"><span class="id">${m.id}</span><h3>${m.name}</h3></div>
    <div class="row">
      <div class="big">${doc(m.inner)}</div>
      <div class="small">
        <div class="s48">${doc(m.inner)}</div>
        <div class="s24">${doc(m.inner)}</div>
      </div>
    </div>
    <p>${m.note}</p>
  </article>`;

const sheet = `<!doctype html><html><head><meta charset="utf-8"/><style>
  :root { --slate:${SLATE}; --red:${RED}; --vellum:${VELLUM}; --line:#e5e7eb; --muted:#676767; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--vellum); color:var(--slate); font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { max-width:1280px; margin:0 auto; padding:44px 28px 10px; }
  .eyebrow { color:var(--red); font-size:12px; font-weight:600; letter-spacing:.14em; text-transform:uppercase; }
  h1 { font-size:34px; letter-spacing:-.02em; margin:10px 0 6px; }
  header p { color:var(--muted); margin:0; max-width:720px; line-height:1.6; }
  main { max-width:1280px; margin:0 auto; padding:20px 28px 64px; display:grid; grid-template-columns:repeat(4,1fr); gap:14px; }
  article { background:#fff; border:1px solid var(--line); border-radius:16px; padding:14px; display:flex; flex-direction:column; gap:10px; }
  .head { display:flex; align-items:baseline; gap:8px; }
  .id { color:var(--red); font-size:11px; font-weight:700; font-variant-numeric:tabular-nums; }
  h3 { margin:0; font-size:13px; letter-spacing:.02em; }
  .row { display:flex; align-items:flex-end; gap:10px; }
  .big svg { width:104px; height:104px; display:block; border-radius:22%; }
  .small { display:flex; flex-direction:column; gap:8px; }
  .s48 svg { width:48px; height:48px; display:block; border-radius:22%; }
  .s24 svg { width:24px; height:24px; display:block; border-radius:22%; }
  p { margin:0; font-size:11px; color:var(--muted); line-height:1.45; }
  footer { max-width:1280px; margin:0 auto; padding:0 28px 56px; color:var(--muted); font-size:12px; }
</style></head><body>
<header>
  <div class="eyebrow">SMAR · logo collection</div>
  <h1>26 marks, one language</h1>
  <p>Every mark is a different structural idea; all share the same node, palette and stroke discipline.
  Shown at 104 px, with 48 px and 24 px legibility checks. Slot ${SLATE} · Vermillion ${RED} · Vellum ${VELLUM}.</p>
</header>
<main>${marks.map(card).join('')}</main>
<footer>Generated by scripts/make-logo-collection.mjs · ${marks.length} concepts</footer>
</body></html>`;

const sheetPath = path.resolve(import.meta.dirname, '../../design/brand/logos.html');
fs.writeFileSync(sheetPath, sheet);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });

  for (const m of marks) {
    await page.setViewportSize({ width: 512, height: 512 });
    await page.setContent(`<html><body style="margin:0">${doc(m.inner)}</body></html>`);
    await page.screenshot({ path: path.join(OUT_DIR, `smar-logo-${m.id}-${m.name.toLowerCase().replace(/\s+/g, '-')}.png`) });
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('file:///' + sheetPath.replace(/\\/g, '/'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.resolve(import.meta.dirname, '../../design/brand/logos-sheet.png'), fullPage: true });

  console.log(`rendered ${marks.length} marks -> design/brand/logos/`);
  console.log(`sheet -> design/brand/logos-sheet.png`);
} finally {
  await browser.close();
}

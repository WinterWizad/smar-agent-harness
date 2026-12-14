/**
 * Scans design/brand/gen/generated-logos/ and writes a review sheet of every
 * AI-generated logo, in filename order. Run after each generation batch:
 *   node scripts/make-generated-sheet.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve(process.argv[2] ?? path.resolve(import.meta.dirname, '../../design/brand/gen/generated-logos'));
const OUT = path.resolve(process.argv[3] ?? path.resolve(import.meta.dirname, '../../design/brand/generated-logos.html'));

const files = fs.existsSync(DIR)
  ? fs.readdirSync(DIR).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort()
  : [];

const cards = files
  .map(
    (f) => `
  <article>
    <img src="${path.relative(path.dirname(OUT), path.join(DIR, f)).replace(/\\/g, '/')}" alt="${f}" />
    <p>${f.replace(/\.(png|jpe?g)$/i, '').replace(/^\d+-/, '')} <span>${f.slice(0, 2)}</span></p>
  </article>`,
  )
  .join('');

const html = `<!doctype html><html><head><meta charset="utf-8"/><title>SMAR generated logos</title><style>
  :root { --slate:#101828; --red:#e42b0c; --vellum:#f5f5f5; --line:#e5e7eb; --muted:#676767; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--vellum); color:var(--slate); font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { max-width:1180px; margin:0 auto; padding:44px 28px 8px; }
  .eyebrow { color:var(--red); font-size:12px; font-weight:600; letter-spacing:.14em; text-transform:uppercase; }
  h1 { font-size:32px; letter-spacing:-.02em; margin:10px 0 6px; }
  header p { color:var(--muted); margin:0; max-width:640px; line-height:1.6; }
  main { max-width:1180px; margin:0 auto; padding:20px 28px 64px; display:grid; grid-template-columns:repeat(4,1fr); gap:16px; }
  article { background:#fff; border:1px solid var(--line); border-radius:16px; overflow:hidden; }
  img { display:block; width:100%; aspect-ratio:1; object-fit:cover; }
  p { margin:0; padding:10px 12px; font-size:12px; display:flex; justify-content:space-between; }
  span { color:var(--red); font-weight:700; font-variant-numeric:tabular-nums; }
  footer { max-width:1180px; margin:0 auto; padding:0 28px 56px; color:var(--muted); font-size:12px; }
</style></head><body>
<header>
  <div class="eyebrow">SMAR · generated logo collection</div>
  <h1>${files.length} generated logo${files.length === 1 ? '' : 's'}</h1>
  <p>Every mark on this sheet is AI-generated in Google AI Studio (Nano Banana 2 Lite), one prompt per concept.
  Files live in design/brand/gen/generated-logos/.</p>
</header>
<main>${cards}</main>
<footer>Regenerate this sheet with: node scripts/make-generated-sheet.mjs</footer>
</body></html>`;

fs.writeFileSync(OUT, html);
console.log(`sheet: ${OUT} (${files.length} logos)`);

// Also render the sheet to PNG so it can be reviewed as one image.
const { chromium } = await import('playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  await page.goto('file:///' + OUT.replace(/\\/g, '/'));
  await page.waitForTimeout(400);
  const png = path.join(path.dirname(OUT), path.basename(OUT, '.html') + '-sheet.png');
  await page.screenshot({ path: png, fullPage: true });
  console.log(`sheet image: ${png}`);
} finally {
  await browser.close();
}

import { CHANNEL, PROTOCOL_VERSION, MAX_VISUAL_BYTES } from './contract';

export interface ThemeVars {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  line: string;
}

export const DEFAULT_THEME: ThemeVars = {
  bg: '#ffffff',
  surface: '#f4f4f5',
  text: '#111111',
  muted: '#6b7280',
  accent: '#2563eb',
  line: '#e5e7eb',
};

export const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; " +
  "script-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; object-src 'none'; " +
  "form-action 'none'; base-uri 'none'; worker-src 'none';";

export function sanitizeVisualSource(src: string): string {
  let out = src;
  // Strip external <script src="..."> blocks since CSP blocks network scripts.
  out = out.replace(/<script\b[^>]*\bsrc\s*=[^>]*>[\s\S]*?<\/script>/gi, '');
  const tags = ['iframe', 'object', 'embed', 'link', 'meta', 'base'];
  for (const tag of tags) {
    const re = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
    out = out.replace(re, '');
    const closeRe = new RegExp(`</${tag}>`, 'gi');
    out = out.replace(closeRe, '');
  }
  return out;
}

/** Pre-render lint check for patterns blocked by CSP or broken HTML structure. */
export function lintVisualSource(src: string): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (/<script\b[^>]*\bsrc\s*=/i.test(src)) {
    issues.push('external-script');
  }
  if (/(?:src|href)\s*=\s*["']https?:\/\//i.test(src) || /url\(\s*["']?https?:\/\//i.test(src)) {
    issues.push('external-url');
  }
  if (/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/i.test(src)) {
    issues.push('network-api');
  }
  if (/\beval\s*\(|new\s+Function\s*\(/i.test(src)) {
    issues.push('dynamic-eval');
  }
  for (const tag of ['script', 'style', 'svg']) {
    const opens = (src.match(new RegExp(`<${tag}\\b[^>]*>`, 'gi')) ?? []).filter((t) => !t.endsWith('/>')).length;
    const closes = (src.match(new RegExp(`</${tag}>`, 'gi')) ?? []).length;
    if (opens !== closes) {
      issues.push(`unbalanced-${tag}`);
    }
  }
  return { ok: issues.length === 0, issues };
}

function parseCssColor(value: string): [number, number, number] | null {
  const raw = value.trim().toLowerCase();
  if (raw === 'white') return [255, 255, 255];
  if (raw === 'black') return [0, 0, 0];
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3) digits = digits.split('').map((c) => c + c).join('');
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ];
  }
  const rgb = raw.match(/^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function luminance([r, g, b]: [number, number, number]): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function toHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

function themeIsDark(vars: ThemeVars): boolean {
  const rgb = parseCssColor(vars.bg);
  return rgb ? luminance(rgb) < 0.5 : false;
}

/**
 * Model-generated HTML/SVG usually assumes a light page (e.g. dark slate bars
 * and grey labels). In the app's dark theme those colours become dark-on-dark.
 * Remap literal colours in the generated source so every element keeps
 * contrast against the active theme, without touching layout or logic.
 */
function adaptSourceForDarkTheme(source: string, vars: ThemeVars): string {
  const mapColor = (token: string, isBackground: boolean): string => {
    const alpha = token.match(/^rgba\([^)]*,\s*([0-9.]+)\s*\)$/i);
    if (alpha && Number(alpha[1]) < 0.5) return token;
    const rgb = parseCssColor(token);
    if (!rgb) return token;
    const lum = luminance(rgb);
    const max = Math.max(...rgb) / 255;
    const min = Math.min(...rgb) / 255;
    const chroma = max - min;
    if (lum > 0.78) {
      // Near-white fills/backgrounds: backgrounds become the dark surface,
      // light fills/strokes become a readable light neutral.
      return isBackground ? vars.surface : '#d7dbe2';
    }
    if (chroma > 0.14) {
      // Saturated colours keep their hue but get lightened for a dark canvas.
      const amount = lum < 0.45 ? 0.62 : 0.35;
      return `#${toHex(rgb[0] + (255 - rgb[0]) * amount)}${toHex(rgb[1] + (255 - rgb[1]) * amount)}${toHex(rgb[2] + (255 - rgb[2]) * amount)}`;
    }
    if (lum < 0.08) return vars.text;
    if (lum < 0.35) return vars.muted;
    if (lum < 0.6) return vars.text;
    return '#d7dbe2';
  };

  let out = source;
  // SVG <rect> backgrounds with near-white fills become the dark surface so light text remains readable.
  out = out.replace(
    /(<rect\b[^>]*\bfill\s*=\s*["'])(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|white)(["'])/gi,
    (match, prefix: string, color: string, suffix: string) => {
      const rgb = parseCssColor(color);
      if (rgb && luminance(rgb) > 0.78) return `${prefix}var(--surface)${suffix}`;
      return match;
    },
  );
  // CSS background declarations first so white page/panel backgrounds use the
  // theme surface rather than becoming a bright card.
  out = out.replace(
    /(background(?:-color)?\s*:\s*)(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|white\b)/g,
    (match, prefix: string, color: string) => {
      const rgb = parseCssColor(color);
      if (rgb && luminance(rgb) > 0.78) return `${prefix}var(--surface)`;
      return `${prefix}${mapColor(color, true)}`;
    },
  );
  // Every remaining literal colour (SVG attributes, inline styles, CSS rules).
  out = out.replace(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g, (token) => mapColor(token, false));
  out = out.replace(
    /(fill|stroke|color)(\s*[:=]\s*["']?)(white|black)\b/gi,
    (match, prop: string, sep: string, name: string) =>
      `${prop}${sep}${mapColor(name, false)}`,
  );
  return out;
}

function themeCss(vars: ThemeVars): string {
  const dark = themeIsDark(vars);
  return `:root{--bg:${vars.bg};--surface:${vars.surface};--text:${vars.text};--muted:${vars.muted};--accent:${vars.accent};--line:${vars.line};}*{box-sizing:border-box;}html,body{margin:0;padding:0;height:auto !important;min-height:0 !important;background:var(--bg);color:var(--text);color-scheme:${dark ? 'dark' : 'light'};}body{padding:8px;max-width:100%;overflow-x:hidden;font-family:system-ui,-apple-system,sans-serif;font-size:14px;}svg,canvas,img{max-width:100%;height:auto;}table{max-width:100%;border-collapse:collapse;}th,td{word-break:break-word;}${
    dark ? 'svg text{fill:var(--text);}' : ''
  }`;
}

const RUNTIME = `
<script>
(function(){
  var visualId = window.__VISUAL_ID__;
  function post(msg){ try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch(e){} try { window.parent && window.parent.postMessage(JSON.stringify(msg), '*'); } catch(e){} }
  var lastGesture = 0;
  function markGesture(){ lastGesture = Date.now(); }
  document.addEventListener('pointerdown', markGesture, true);
  document.addEventListener('keydown', markGesture, true);
  document.addEventListener('click', markGesture, true);

  function genId(){ return 'r'+Date.now()+Math.random().toString(36).slice(2); }
  function sendEnvelope(action, text, url){
    var env = {v:${PROTOCOL_VERSION},channel:'${CHANNEL}',visualId:visualId,action:action,requestId:genId(),gestureAt:lastGesture};
    if (action==='send') env.text = String(text||'');
    if (action==='open') env.url = String(url||'');
    post(env);
    return env.requestId;
  }

  var pending = {};
  var widgetState = (window.__SMAR_STATE__ && typeof window.__SMAR_STATE__ === 'object') ? window.__SMAR_STATE__ : {};
  window.SMAR = {
    send: function(text){ var rid = sendEnvelope('send', text, null); pending[rid] = {el:null}; return rid; },
    open: function(url){ var rid = sendEnvelope('open', null, url); pending[rid] = {el:null}; return rid; },
    getState: function(){ try { return JSON.parse(JSON.stringify(widgetState)); } catch(e){ return {}; } },
    setState: function(next){
      if (!next || typeof next !== 'object' || Array.isArray(next)) return;
      widgetState = Object.assign({}, widgetState, next);
      post({type:'smar-state', visualId:visualId, state:widgetState});
    }
  };

  // declarative: data-smar-send / data-smar-open on any element
  function handleDeclarative(e){
    var t = e.target;
    while (t && t.nodeType === 1) {
      if (t.getAttribute && t.getAttribute('data-smar-open')) {
        e.preventDefault();
        var u = t.getAttribute('data-smar-open');
        var rid = sendEnvelope('open', null, u);
        markPendingControl(t, rid);
        return;
      }
      if (t.getAttribute && t.getAttribute('data-smar-send')) {
        // forms handled separately
        if (t.tagName !== 'FORM') {
          e.preventDefault();
          var txt = t.getAttribute('data-smar-send');
          var rid2 = sendEnvelope('send', txt, null);
          markPendingControl(t, rid2);
          return;
        }
      }
      t = t.parentNode;
    }
  }
  document.addEventListener('click', handleDeclarative, true);

  // forms: data-smar-send with {{name}} substitution
  document.addEventListener('submit', function(e){
    var form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    var tmpl = form.getAttribute('data-smar-send');
    if (!tmpl) return;
    e.preventDefault();
    var data = new FormData(form);
    var text = tmpl;
    data.forEach(function(val, key){
      var safeKey = String(key).replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp('\\{\\{\\s*'+safeKey+'\\s*\\}\\}', 'g'), String(val));
    });
    var rid = sendEnvelope('send', text, null);
    markPendingControl(form, rid);
  }, true);

  function markPendingControl(el, rid){
    var els = [el];
    try {
      if (el && el.tagName === 'FORM' && el.querySelectorAll) {
        var btns = el.querySelectorAll('button, input[type="submit"]');
        for (var i = 0; i < btns.length; i++) els.push(btns[i]);
      }
      for (var j = 0; j < els.length; j++) {
        els[j].setAttribute('data-smar-pending', rid);
        els[j].style.opacity = '0.6';
        if ('disabled' in els[j]) els[j].disabled = true;
      }
    } catch(e){}
    pending[rid] = {els: els};
  }

  window.__smarAck = function(requestId, ok, reason){
    var p = pending[requestId];
    if (p && p.els) {
      for (var i = 0; i < p.els.length; i++) {
        var el = p.els[i];
        try {
          el.removeAttribute('data-smar-pending');
          el.style.opacity = '';
          if ('disabled' in el) el.disabled = false;
        } catch(e){}
        if (!ok) {
          try { el.setAttribute('data-smar-error', reason||'rejected'); setTimeout(function(){ el.removeAttribute('data-smar-error'); }, 1500); } catch(e){}
        } else {
          try { el.setAttribute('data-smar-sending', '1'); setTimeout(function(){ el.removeAttribute('data-smar-sending'); }, 800); } catch(e){}
        }
      }
    }
    delete pending[requestId];
  };
  window.__smarBusy = function(busy){
    try { document.documentElement.setAttribute('data-smar-busy', busy ? '1' : '0'); } catch(e){}
  };

  // stub dangerous globals
  window.alert = function(){};
  window.confirm = function(){ return false; };
  window.prompt = function(){ return null; };
  try { window.open = function(){ return null; }; } catch(e){}
  // prevent anchor navigation
  document.addEventListener('click', function(e){
    var t = e.target;
    while (t && t.nodeName !== 'A') t = t.parentNode;
    if (t) { e.preventDefault(); }
  }, true);
  // resize reporting
  function reportHeight(){
    var b = document.body;
    var h = b ? Math.ceil(Math.max(b.scrollHeight || 0, b.getBoundingClientRect().height || 0)) : (document.documentElement.scrollHeight || 0);
    post({type:'smar-resize', visualId:visualId, height:h});
  }
  if (typeof ResizeObserver !== 'undefined') {
    try { new ResizeObserver(reportHeight).observe(document.documentElement); } catch(e){}
  }
  window.addEventListener('load', function(){ setTimeout(reportHeight, 50); });
  setTimeout(reportHeight, 100);
  // heartbeat
  setInterval(function(){ post({type:'smar-heartbeat', visualId:visualId}); }, 2000);
  post({type:'smar-ready', visualId:visualId});
})();
</script>
`;

export interface BuildOptions {
  title: string;
  source: string;
  visualId: string;
  theme?: Partial<ThemeVars>;
  initialState?: Record<string, unknown>;
}

export function buildVisualDocument(opts: BuildOptions): string {
  const theme = { ...DEFAULT_THEME, ...(opts.theme ?? {}) };
  let safeSource = sanitizeVisualSource(opts.source);
  if (isFullDocument(safeSource)) {
    const headMatch = safeSource.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
    const bodyMatch = safeSource.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const headStyles = headMatch ? (headMatch[1].match(/<style[^>]*>[\s\S]*?<\/style>/gi) ?? []).join('\n') : '';
    const bodyInner = bodyMatch
      ? bodyMatch[1]
      : safeSource.replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<\/?(?:html|head|body)\b[^>]*>/gi, '');
    safeSource = `${headStyles}\n${bodyInner}`.trim();
  }
  // Ensure fixed-size <svg width="W" height="H"> without viewBox scales to phone width instead of clipping.
  safeSource = safeSource.replace(/<svg\b([^>]*)>/gi, (full, attrs: string) => {
    if (/\bviewBox\s*=/i.test(attrs)) return full;
    const wMatch = attrs.match(/\bwidth\s*=\s*["']?\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*["']?/i);
    const hMatch = attrs.match(/\bheight\s*=\s*["']?\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*["']?/i);
    if (!wMatch || !hMatch) return full;
    return `<svg${attrs} viewBox="0 0 ${wMatch[1]} ${hMatch[1]}">`;
  });
  if (themeIsDark(theme)) {
    safeSource = adaptSourceForDarkTheme(safeSource, theme);
  }
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>${themeCss(theme)}</style>
<script>window.__VISUAL_ID__ = ${JSON.stringify(opts.visualId)};window.__SMAR_STATE__ = ${JSON.stringify(opts.initialState ?? {})};</script>
${RUNTIME}
<script>
window.addEventListener('message', function(e) {
  var d = e && e.data;
  if (!d || typeof d !== 'object') return;
  if (d.type === 'smar-ack' && window.__smarAck) {
    window.__smarAck(d.requestId, d.ok, d.reason == null ? null : d.reason);
  } else if (d.type === 'smar-busy' && window.__smarBusy) {
    window.__smarBusy(!!d.busy);
  }
});
</script>
</head>
<body>
${safeSource}
</body>
</html>`;
}

export function isFullDocument(src: string): boolean {
  return /<html[\s>]/i.test(src) || /<!DOCTYPE/i.test(src);
}

export function byteSizeOf(src: string): number {
  try {
    return new TextEncoder().encode(src).length;
  } catch {
    return unescape(encodeURIComponent(src)).length;
  }
}

export { MAX_VISUAL_BYTES };


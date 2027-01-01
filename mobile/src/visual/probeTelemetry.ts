export interface VisualProbeTelemetry {
  scrollHeight: number;
  scrollWidth: number;
  clientWidth: number;
  overflowPx: number;
  clippedElements: number;
  hasContent: boolean;
  jsErrors: string[];
  svgTextOverlaps: number;
  svgClippedTexts: number;
  lowContrastCount: number;
  samples: string[];
}

export interface EvaluatedProbeResult {
  ok: boolean;
  errors: string[];
  telemetry: VisualProbeTelemetry;
}

/**
 * Injected into HiddenVisualProbe WebView to collect post-render DOM, layout,
 * SVG geometry, and contrast telemetry.
 */
export const PROBE_SCRIPT = `
(function(){
  if (window.__smarProbeInstalled) return;
  window.__smarProbeInstalled = true;
  var errors = [];
  window.addEventListener('error', function(e){
    errors.push(String(e && e.message ? e.message : 'Script error'));
  });
  window.addEventListener('unhandledrejection', function(e){
    var r = e && e.reason;
    errors.push(String(r && r.message ? r.message : r || 'Unhandled promise rejection'));
  });
  if (typeof console !== 'undefined' && console.error) {
    var origErr = console.error;
    console.error = function(){
      try {
        var msg = Array.prototype.slice.call(arguments).map(function(a){ return String(a); }).join(' ').slice(0, 180);
        if (msg) errors.push('console.error: ' + msg);
      } catch(e){}
      try { return origErr.apply(console, arguments); } catch(e){}
    };
  }

  function parseRgb(str){
    if (!str) return null;
    var m = String(str).match(/rgba?\\(\\s*([0-9.]+)\\s*,\\s*([0-9.]+)\\s*,\\s*([0-9.]+)(?:\\s*,\\s*([0-9.]+))?\\s*\\)/i);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  }
  function relLum(rgb){
    var c = [rgb[0]/255, rgb[1]/255, rgb[2]/255].map(function(v){
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(fg, bg){
    var l1 = relLum(fg), l2 = relLum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function findBg(el){
    var cur = el;
    while (cur && cur.nodeType === 1) {
      var st = getComputedStyle(cur);
      var bg = parseRgb(st.backgroundColor);
      if (bg && bg[3] > 0.25) return bg;
      cur = cur.parentElement;
    }
    var b = document.body ? parseRgb(getComputedStyle(document.body).backgroundColor) : null;
    return (b && b[3] > 0.25) ? b : [255, 255, 255, 1];
  }

  function report(){
    try {
      var body = document.body;
      var docEl = document.documentElement;
      var sh = body ? Math.ceil(Math.max(body.scrollHeight || 0, body.getBoundingClientRect().height || 0)) : 0;
      var sw = docEl ? Math.ceil(docEl.scrollWidth || 0) : 0;
      var cw = docEl ? Math.ceil(docEl.clientWidth || 360) : 360;
      var textLen = body ? (body.innerText || '').trim().length : 0;
      var hasGraphic = false;
      var graphics = document.querySelectorAll('svg, canvas, img, table, div, section');
      for (var i = 0; i < graphics.length; i++) {
        var rect = graphics[i].getBoundingClientRect();
        if (rect && rect.width > 4 && rect.height > 4) { hasGraphic = true; break; }
      }

      var samples = [];
      var clippedElements = 0;
      var containers = document.querySelectorAll('div, section, table, svg, pre, code');
      for (var c = 0; c < containers.length && c < 80; c++) {
        var el = containers[c];
        var cr = el.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) continue;
        if (cr.right > cw + 12) {
          clippedElements++;
          if (samples.length < 6) samples.push('Element <' + el.tagName.toLowerCase() + '> extends past viewport (' + Math.round(cr.right) + 'px > ' + cw + 'px)');
        }
      }

      var svgTextOverlaps = 0;
      var svgClippedTexts = 0;
      var svgs = document.querySelectorAll('svg');
      for (var s = 0; s < svgs.length; s++) {
        var svg = svgs[s];
        var sr = svg.getBoundingClientRect();
        if (sr.width < 8 || sr.height < 8) continue;
        var texts = svg.querySelectorAll('text');
        var boxes = [];
        for (var t = 0; t < texts.length; t++) {
          var txt = (texts[t].textContent || '').trim();
          if (!txt) continue;
          var tr = texts[t].getBoundingClientRect();
          if (tr.width <= 0 || tr.height <= 0) continue;
          if (tr.left < sr.left - 4 || tr.right > sr.right + 4 || tr.top < sr.top - 4 || tr.bottom > sr.bottom + 4) {
            svgClippedTexts++;
            if (samples.length < 6) samples.push('SVG text "' + txt.slice(0, 24) + '" clipped outside SVG bounds');
          }
          for (var prev = 0; prev < boxes.length; prev++) {
            var b = boxes[prev].rect;
            var ox = Math.min(tr.right, b.right) - Math.max(tr.left, b.left);
            var oy = Math.min(tr.bottom, b.bottom) - Math.max(tr.top, b.top);
            if (ox > 4 && oy > 4) {
              svgTextOverlaps++;
              if (samples.length < 6) samples.push('SVG text overlap: "' + boxes[prev].label.slice(0, 18) + '" & "' + txt.slice(0, 18) + '"');
            }
          }
          boxes.push({ rect: tr, label: txt });
        }
      }

      var lowContrastCount = 0;
      var textNodes = document.querySelectorAll('p, span, strong, b, em, i, small, code, div, td, th, li, h1, h2, h3, h4, label, button, a, svg text');
      for (var n = 0; n < textNodes.length && n < 120; n++) {
        var node = textNodes[n];
        var tag = node.tagName.toLowerCase();
        if (tag !== 'text' && node.children && node.children.length > 0) {
          var hasNonBrChild = false;
          for (var ch = 0; ch < node.children.length; ch++) {
            if (node.children[ch].tagName.toLowerCase() !== 'br') { hasNonBrChild = true; break; }
          }
          if (hasNonBrChild) continue;
        }
        var label = (node.textContent || '').trim();
        if (!label) continue;
        var nr = node.getBoundingClientRect();
        if (nr.width < 2 || nr.height < 2) continue;
        var st = getComputedStyle(node);
        if (st.visibility === 'hidden' || Number(st.opacity) < 0.1) continue;
        var fg = tag === 'text' ? (parseRgb(st.fill) || parseRgb(st.color)) : parseRgb(st.color);
        if (!fg || fg[3] < 0.2) continue;
        var bg = findBg(node);
        var ratio = contrastRatio(fg, bg);
        if (ratio < 2.5) {
          lowContrastCount++;
          if (samples.length < 6) samples.push('Low contrast (' + ratio.toFixed(1) + ':1) on "' + label.slice(0, 24) + '"');
        }
      }

      var msg = {
        type: 'smar-probe',
        errors: errors.slice(0, 6),
        scrollHeight: sh,
        scrollWidth: sw,
        clientWidth: cw,
        clippedElements: clippedElements,
        hasContent: textLen > 0 || hasGraphic,
        svgTextOverlaps: svgTextOverlaps,
        svgClippedTexts: svgClippedTexts,
        lowContrastCount: lowContrastCount,
        samples: samples
      };
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    } catch (err) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'smar-probe',
        errors: [String(err && err.message ? err.message : err)],
        scrollHeight: 0,
        scrollWidth: 0,
        clientWidth: 360,
        clippedElements: 0,
        hasContent: false,
        svgTextOverlaps: 0,
        svgClippedTexts: 0,
        lowContrastCount: 0,
        samples: []
      }));
    }
  }
  var reported = false;
  function scheduleReport(delay){
    setTimeout(function(){
      if (reported) return;
      reported = true;
      report();
    }, delay);
  }
  if (document.readyState === 'complete') {
    scheduleReport(150);
  } else {
    window.addEventListener('load', function(){ scheduleReport(150); });
    setTimeout(function(){ if (!reported && document.readyState === 'complete') scheduleReport(150); }, 500);
  }
})();
true;
`;

export function evaluateProbeReport(raw: Record<string, unknown>): EvaluatedProbeResult {
  const jsErrors = Array.isArray(raw.errors)
    ? raw.errors.map((e) => String(e ?? '').trim()).filter(Boolean).slice(0, 6)
    : [];
  const scrollHeight = Math.max(0, Number(raw.scrollHeight ?? 0) || 0);
  const scrollWidth = Math.max(0, Number(raw.scrollWidth ?? 0) || 0);
  const clientWidth = Math.max(1, Number(raw.clientWidth ?? 360) || 360);
  const overflowPx = Math.max(0, scrollWidth - clientWidth);
  const clippedElements = Math.max(0, Number(raw.clippedElements ?? 0) || 0);
  const hasContent = Boolean(raw.hasContent);
  const svgTextOverlaps = Math.max(0, Number(raw.svgTextOverlaps ?? 0) || 0);
  const svgClippedTexts = Math.max(0, Number(raw.svgClippedTexts ?? 0) || 0);
  const lowContrastCount = Math.max(0, Number(raw.lowContrastCount ?? 0) || 0);
  const samples = Array.isArray(raw.samples)
    ? raw.samples.map((s) => String(s ?? '').trim()).filter(Boolean).slice(0, 6)
    : [];

  const errors = [...jsErrors];
  if (!hasContent || scrollHeight < 16) {
    errors.push('Rendered visual is blank or has zero content height.');
  }
  if (overflowPx > 24) {
    errors.push(`Visual overflows mobile width (${scrollWidth}px > ${clientWidth}px).`);
  } else if (clippedElements > 0) {
    errors.push(`${clippedElements} element(s) extend past mobile viewport width.`);
  }
  if (svgTextOverlaps > 0) {
    errors.push(`${svgTextOverlaps} SVG text label overlap(s) detected.`);
  }
  if (svgClippedTexts > 0) {
    errors.push(`${svgClippedTexts} SVG text label(s) clipped outside SVG bounds.`);
  }
  if (lowContrastCount > 0) {
    errors.push(`${lowContrastCount} low-contrast text element(s) detected.`);
  }

  return {
    ok: errors.length === 0,
    errors,
    telemetry: {
      scrollHeight,
      scrollWidth,
      clientWidth,
      overflowPx,
      clippedElements,
      hasContent,
      jsErrors,
      svgTextOverlaps,
      svgClippedTexts,
      lowContrastCount,
      samples,
    },
  };
}

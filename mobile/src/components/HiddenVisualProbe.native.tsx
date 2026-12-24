import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView from 'react-native-webview';
import type { HiddenVisualProbeProps } from './HiddenVisualProbe';

const RNWebView = WebView as any;

const PROBE_SCRIPT = `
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
  function report(){
    try {
      var body = document.body;
      var sh = body ? body.scrollHeight : 0;
      var sw = document.documentElement ? document.documentElement.scrollWidth : 0;
      var cw = document.documentElement ? document.documentElement.clientWidth : 360;
      var textLen = body ? (body.innerText || '').trim().length : 0;
      var hasGraphic = false;
      var graphics = document.querySelectorAll('svg, canvas, img, table, div, section');
      for (var i = 0; i < graphics.length; i++) {
        var rect = graphics[i].getBoundingClientRect();
        if (rect && rect.width > 4 && rect.height > 4) { hasGraphic = true; break; }
      }
      var msg = {
        type: 'smar-probe',
        errors: errors.slice(0, 5),
        scrollHeight: sh,
        scrollWidth: sw,
        clientWidth: cw,
        hasContent: textLen > 0 || hasGraphic
      };
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    } catch (err) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'smar-probe',
        errors: [String(err && err.message ? err.message : err)],
        scrollHeight: 0,
        scrollWidth: 0,
        clientWidth: 360,
        hasContent: false
      }));
    }
  }
  if (document.readyState === 'complete') {
    setTimeout(report, 150);
  } else {
    window.addEventListener('load', function(){ setTimeout(report, 150); });
  }
})();
true;
`;

export function HiddenVisualProbe({ probe, onResult }: HiddenVisualProbeProps): React.ReactElement | null {
  const settledRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!probe) return;
    const probeId = probe.id;
    settledRef.current = null;
    timerRef.current = setTimeout(() => {
      if (settledRef.current === probeId) return;
      settledRef.current = probeId;
      onResult({
        id: probeId,
        ok: false,
        errors: ['Visual timed out during off-screen WebView render check.'],
      });
    }, 4000);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      // If the probe is swapped or the host unmounts before this WebView
      // reports, settle the old probe so the awaiting turn cannot hang.
      if (settledRef.current !== probeId) {
        settledRef.current = probeId;
        onResult({
          id: probeId,
          ok: false,
          errors: ['Visual render check was interrupted.'],
        });
      }
    };
  }, [probe?.id]);

  if (!probe) return null;

  const handleMessage = (e: { nativeEvent: { data: string } }) => {
    if (settledRef.current === probe.id) return;
    let msg: any = null;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg?.type !== 'smar-probe') return;

    settledRef.current = probe.id;
    if (timerRef.current) clearTimeout(timerRef.current);

    const errors: string[] = Array.isArray(msg.errors) ? [...msg.errors] : [];
    const scrollHeight = Number(msg.scrollHeight ?? 0);
    const scrollWidth = Number(msg.scrollWidth ?? 0);
    const clientWidth = Number(msg.clientWidth ?? 360);
    const hasContent = Boolean(msg.hasContent);

    if (!hasContent || scrollHeight < 16) {
      errors.push('Rendered visual is blank or has zero content height.');
    }
    if (clientWidth > 0 && scrollWidth > clientWidth + 24) {
      errors.push(`Visual overflows mobile width (${scrollWidth}px > ${clientWidth}px).`);
    }

    onResult({
      id: probe.id,
      ok: errors.length === 0,
      errors,
    });
  };

  return (
    <View style={styles.hidden} pointerEvents="none">
      <RNWebView
        key={probe.id}
        source={{ html: probe.document, baseUrl: 'about:blank' }}
        originWhitelist={['about:blank']}
        javaScriptEnabled
        domStorageEnabled={false}
        injectedJavaScript={PROBE_SCRIPT}
        onMessage={handleMessage}
        onError={() => {
          if (settledRef.current === probe.id) return;
          settledRef.current = probe.id;
          if (timerRef.current) clearTimeout(timerRef.current);
          onResult({
            id: probe.id,
            ok: false,
            errors: ['WebView failed to load the generated HTML document.'],
          });
        }}
        style={styles.webview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: 'absolute',
    left: -9999,
    top: -9999,
    width: 360,
    height: 240,
    opacity: 0,
  },
  webview: {
    width: 360,
    height: 240,
  },
});

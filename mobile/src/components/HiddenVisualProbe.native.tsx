import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView from 'react-native-webview';
import type { HiddenVisualProbeProps } from './HiddenVisualProbe';
import { evaluateProbeReport, PROBE_SCRIPT } from '../visual/probeTelemetry';

const RNWebView = WebView as any;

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

    const evaluated = evaluateProbeReport(msg as Record<string, unknown>);
    onResult({
      id: probe.id,
      ok: evaluated.ok,
      errors: evaluated.errors,
      telemetry: evaluated.telemetry,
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

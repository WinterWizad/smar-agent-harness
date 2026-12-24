import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Text, Pressable } from 'react-native';
import WebView from 'react-native-webview';
import { useTheme } from '../theme';
const RNWebView = WebView as any;

export interface ChatVisualProps {
  visualId: string;
  title: string;
  document: string;
  height?: number;
  busy?: boolean;
  ack?: { requestId: string; ok: boolean; reason?: string } | null;
  onMessage?: (msg: unknown) => void;
  onHeight?: (h: number) => void;
  onReady?: () => void;
  onTimeout?: () => void;
  onReload?: () => void;
}

const HANDSHAKE_TIMEOUT = 4000;

import { forwardRef, useImperativeHandle } from 'react';

export const ChatVisual = forwardRef<any, ChatVisualProps>(function ChatVisual(props, ref) {
  const { visualId, title, document, height = 240, busy, ack, onMessage, onHeight, onReady, onTimeout, onReload } = props;
  const { colors } = useTheme();
  const webRef = useRef<WebView>(null);
  const [timedOut, setTimedOut] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeat = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastHb = useRef<number>(Date.now());

  useEffect(() => {
    setTimedOut(false);
    lastHb.current = Date.now();
    timer.current = setTimeout(() => {
      setTimedOut(true);
      onTimeout?.();
    }, HANDSHAKE_TIMEOUT);
    heartbeat.current = setInterval(() => {
      if (Date.now() - lastHb.current > 6000) {
        setTimedOut(true);
        onTimeout?.();
        if (heartbeat.current) clearInterval(heartbeat.current);
      }
    }, 2000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (heartbeat.current) clearInterval(heartbeat.current);
    };
  }, [document, visualId]);

  useEffect(() => {
    webRef.current?.injectJavaScript(
      `window.__smarBusy && window.__smarBusy(${busy ? 'true' : 'false'}); true;`
    );
  }, [busy]);

  useEffect(() => {
    if (!ack) return;
    webRef.current?.injectJavaScript(
      `window.__smarAck && window.__smarAck(${JSON.stringify(ack.requestId)}, ${ack.ok ? 'true' : 'false'}, ${JSON.stringify(ack.reason ?? null)}); true;`
    );
  }, [ack]);

  const handleMessage = (e: { nativeEvent: { data: string } }) => {
    let msg: any = null;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg?.type === 'smar-ready') {
      if (timer.current) clearTimeout(timer.current);
      onReady?.();
      return;
    }
    if (msg?.type === 'smar-heartbeat') {
      lastHb.current = Date.now();
      return;
    }
    if (msg?.type === 'smar-resize' && typeof msg.height === 'number') {
      const h = Math.max(120, Math.min(600, msg.height));
      onHeight?.(h);
      return;
    }
    onMessage?.(msg);
  };

  if (timedOut) {
    return (
      <View style={[styles.card, { height, backgroundColor: colors.soft, borderColor: colors.line }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.fallback, { color: colors.muted }]}>Visual did not load.</Text>
        {onReload && (
          <Pressable onPress={onReload} style={styles.reload}>
            <Text style={[styles.reloadText, { color: colors.accent }]}>Reload visual</Text>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: colors.canvas, borderColor: colors.line }, busy && styles.busy]}>
      <View style={[styles.header, { backgroundColor: colors.soft, borderBottomColor: colors.line }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
      </View>
      <RNWebView
        ref={webRef}
        originWhitelist={['*']}
        source={{ html: document, baseUrl: 'about:blank' }}
        style={{ width: '100%', height }}
        androidLayerType="hardware"
        javaScriptEnabled
        domStorageEnabled={false}
        allowFileAccess={false}
        allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never"
        onMessage={handleMessage}
        // incognito-ish: disable cache
        cacheEnabled={false}
        incognito
      />
      {busy && <View style={styles.overlay} pointerEvents="auto" />}
    </View>
  );
});

// attach imperative ack/busy helpers
(ChatVisual as any).displayName = 'ChatVisual';

const styles = StyleSheet.create({
  card: { width: '100%', borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, marginVertical: 8 },
  header: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  label: { fontSize: 11, textTransform: 'uppercase' },
  title: { fontSize: 13, fontWeight: '600' },
  busy: { opacity: 0.6 },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.25)' },
  fallback: { padding: 12 },
  reload: { padding: 12 },
  reloadText: { fontWeight: '600' },
});
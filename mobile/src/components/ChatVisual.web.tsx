import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';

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

export function ChatVisual(props: ChatVisualProps) {
  const { title, document, height = 240, busy, ack, onMessage, onHeight, onReady, onTimeout, onReload } = props;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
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
  }, [document]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow as any;
    if (!win) return;
    try {
      win.__smarBusy?.(!!busy);
    } catch {
      // cross-origin sandboxed iframe: postMessage fallback
      win.postMessage({ type: 'smar-busy', busy: !!busy }, '*');
    }
  }, [busy]);

  useEffect(() => {
    if (!ack) return;
    const win = iframeRef.current?.contentWindow as any;
    if (!win) return;
    try {
      win.__smarAck?.(ack.requestId, ack.ok, ack.reason ?? null);
    } catch {
      win.postMessage({ type: 'smar-ack', requestId: ack.requestId, ok: ack.ok, reason: ack.reason ?? null }, '*');
    }
  }, [ack]);

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      let msg: any = null;
      try {
        msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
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
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [onMessage, onHeight, onReady]);

  if (timedOut) {
    return (
      <View style={[styles.card, { height }]}>
        <Text style={styles.label}>Generated visual</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.fallback}>Visual did not load.</Text>
        {onReload && (
          <Pressable onPress={onReload} style={styles.reload}>
            <Text style={styles.reloadText}>Reload visual</Text>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.card, busy && styles.busy]}>
      <View style={styles.header}>
        <Text style={styles.label}>Generated visual</Text>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
      </View>
      <iframe
        ref={iframeRef}
        srcDoc={document}
        sandbox="allow-scripts"
        style={{ width: '100%', height, border: 'none' }}
        title={title}
      />
      {busy && <View style={styles.overlay} pointerEvents="auto" />}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', borderRadius: 12, overflow: 'hidden', backgroundColor: '#fff', marginVertical: 8 },
  header: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 },
  label: { fontSize: 11, color: '#6b7280', textTransform: 'uppercase' },
  title: { fontSize: 13, fontWeight: '600', color: '#111' },
  busy: { opacity: 0.6 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.25)' },
  fallback: { padding: 12, color: '#6b7280' },
  reload: { padding: 12 },
  reloadText: { color: '#2563eb' },
});
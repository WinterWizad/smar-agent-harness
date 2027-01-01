import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import { MAX_ACTIVE_WEBVIEWS, VISUAL_HEIGHT_MAX, VISUAL_HEIGHT_MIN } from '../visual/contract';
import { ChatVisual } from './ChatVisual';
import { NativeVisualCard } from './NativeVisualCard';
import { buildVisualDocument } from '../visual/visualDocument';
import { canAcquireVisualSlot } from '../visual/parts';
import { parseDeclarativeVisual, type DeclarativeVisual } from '../visual/declarative';
import { getVisualState, setVisualState } from '../visual/visualState';
import { useTheme } from '../theme';

let activeVisuals = 0;
const slotListeners = new Set<() => void>();
function notifySlotListeners() {
  for (const fn of slotListeners) fn();
}

export interface VisualCardProps {
  visualId: string;
  title: string;
  status: 'ready' | 'unavailable';
  reason?: string;
  busy?: boolean;
  height?: number;
  version?: number;
  visible?: boolean;
  bypassSlotCap?: boolean;
  onAction?: (env: any) => { ok: boolean; reason?: string } | void;
  onGesture?: () => void;
  onExpand?: () => void;
}

export function VisualCard(props: VisualCardProps) {
  const { colors } = useTheme();
  const { visualId, title, status, reason, busy, height: initialHeight, version = 0, visible = true, bypassSlotCap = false } = props;
  const [allowed, setAllowed] = useState(false);
  const [slotTick, setSlotTick] = useState(0);
  const [revision, setRevision] = useState(0);
  const [nativeSpec, setNativeSpec] = useState<DeclarativeVisual | null>(null);

  useEffect(() => {
    const bump = () => setSlotTick((t) => t + 1);
    slotListeners.add(bump);
    return () => {
      slotListeners.delete(bump);
    };
  }, []);

  useEffect(() => {
    if (nativeSpec || !canAcquireVisualSlot(visible, status, activeVisuals, MAX_ACTIVE_WEBVIEWS, bypassSlotCap)) {
      setAllowed(false);
      return;
    }
    if (!bypassSlotCap) activeVisuals += 1;
    setAllowed(true);
    return () => {
      if (!bypassSlotCap) {
        activeVisuals = Math.max(0, activeVisuals - 1);
        notifySlotListeners();
      }
    };
  }, [nativeSpec, visible, status, slotTick, bypassSlotCap]);
  const [doc, setDoc] = useState<string | null>(null);
  const [height, setHeight] = useState(initialHeight ?? 240);
  const [failed, setFailed] = useState(false);
  const [ack, setAck] = useState<{ requestId: string; ok: boolean; reason?: string } | null>(null);

  useEffect(() => {
    setFailed(false);
    if (status !== 'ready' || !visualId) {
      setNativeSpec(null);
      setDoc(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const storeModule =
          Platform.OS === 'web'
            ? await import('../visual/visualStore.web')
            : await import('../visual/visualStore.native');
        const vstore = (storeModule as any).visualStore;
        const source = await vstore.get(visualId);
        if (cancelled) return;
        if (!source) {
          setFailed(true);
          return;
        }
        const parsedNative = parseDeclarativeVisual(source);
        if (parsedNative) {
          setNativeSpec(parsedNative);
          setDoc(null);
          return;
        }
        setNativeSpec(null);
        setDoc(
          buildVisualDocument({
            title,
            source,
            visualId,
            initialState: getVisualState(visualId),
            theme: {
              bg: colors.canvas,
              surface: colors.soft,
              text: colors.text,
              muted: colors.muted,
              accent: colors.accent,
              line: colors.line,
            },
          }),
        );
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visualId, title, status, version, colors.canvas, colors.soft, colors.text, colors.muted, colors.accent, colors.line]);

  if (status !== 'ready' || failed || !visualId) {
    return (
      <View style={[styles.fallback, { backgroundColor: colors.soft, borderColor: colors.line }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.reason, { color: colors.muted }]}>
          {reason ? `Unavailable: ${reason}` : 'Visual unavailable.'}
        </Text>
      </View>
    );
  }

  if (nativeSpec) {
    return (
      <NativeVisualCard
        visualId={visualId}
        title={title}
        spec={nativeSpec}
        busy={busy}
        onAction={props.onAction}
        onGesture={props.onGesture}
      />
    );
  }

  if (!doc) {
    return (
      <View style={[styles.fallback, { height, backgroundColor: colors.soft, borderColor: colors.line }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.reason, { color: colors.muted }]}>Loading…</Text>
      </View>
    );
  }

  if (!visible) {
    return (
      <View style={[styles.fallback, { height, backgroundColor: colors.soft, borderColor: colors.line }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.reason, { color: colors.muted }]}>Offscreen — scroll into view to load.</Text>
      </View>
    );
  }

  if (!allowed) {
    return (
      <View style={[styles.fallback, { backgroundColor: colors.soft, borderColor: colors.line }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.reason, { color: colors.muted }]}>Visual paused (too many active).</Text>
      </View>
    );
  }

  return (
    <View style={{ width: '100%' }} onTouchStart={() => props.onGesture?.()}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <Text style={[styles.label, { color: colors.muted, marginBottom: 0 }]}>Generated visual</Text>
        {props.onExpand && (
          <Pressable onPress={props.onExpand}>
            <Text style={{ fontSize: 11, color: colors.accent }}>Expand</Text>
          </Pressable>
        )}
      </View>
      <ChatVisual
        key={revision}
        visualId={visualId}
        title={title}
        document={doc}
        height={height}
        busy={busy}
        ack={ack}
        onHeight={(h) => setHeight(Math.max(VISUAL_HEIGHT_MIN, Math.min(VISUAL_HEIGHT_MAX, h)))}
        onReload={() => setRevision((r) => r + 1)}
        onMessage={(msg: any) => {
          if (msg?.type === 'smar-state' && msg.state && typeof msg.state === 'object') {
            setVisualState(visualId, msg.state);
            return;
          }
          if (msg && (msg.action === 'send' || msg.action === 'open')) {
            const res = props.onAction?.(msg);
            if (res && typeof msg.requestId === 'string') {
              setAck({ requestId: msg.requestId, ok: res.ok, reason: res.reason });
            }
          }
        }}
      />
      {ack && !ack.ok ? (
        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>
          Action blocked{ack.reason ? `: ${ack.reason}` : '.'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { width: '100%', borderRadius: 12, padding: 12, borderWidth: StyleSheet.hairlineWidth, marginVertical: 8 },
  label: { fontSize: 11, textTransform: 'uppercase' },
  title: { fontSize: 13, fontWeight: '600', marginTop: 2 },
  reason: { fontSize: 12, marginTop: 4 },
});
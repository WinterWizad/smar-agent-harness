import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme';
import { CHANNEL, PROTOCOL_VERSION, type VisualEnvelope } from '../visual/contract';
import type { DeclarativeVisual } from '../visual/declarative';
import { getVisualState, setVisualState } from '../visual/visualState';

export interface NativeVisualCardProps {
  visualId: string;
  title: string;
  spec: DeclarativeVisual;
  busy?: boolean;
  onAction?: (env: VisualEnvelope) => { ok: boolean; reason?: string } | void;
  onGesture?: () => void;
}

export function NativeVisualCard({ visualId, title, spec, busy, onAction, onGesture }: NativeVisualCardProps) {
  const { colors } = useTheme();
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() => {
    const saved = getVisualState(visualId)?.checked;
    return saved && typeof saved === 'object' && !Array.isArray(saved)
      ? { ...(saved as Record<string, boolean>) }
      : {};
  });
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const toggleCheck = (id: string, defaultChecked?: boolean) => {
    onGesture?.();
    const current = checkedMap[id] ?? !!defaultChecked;
    const next = { ...checkedMap, [id]: !current };
    setCheckedMap(next);
    setVisualState(visualId, { ...(getVisualState(visualId) ?? {}), checked: next });
  };

  const triggerAction = (item: { send?: string; open?: string }) => {
    if (busy) return;
    onGesture?.();
    const requestId = `nat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const env: VisualEnvelope = {
      channel: CHANNEL,
      v: PROTOCOL_VERSION,
      visualId,
      action: item.open ? 'open' : 'send',
      requestId,
      gestureAt: Date.now(),
      ...(item.open ? { url: item.open } : { text: item.send ?? '' }),
    };
    const res = onAction?.(env);
    if (res && !res.ok) {
      setStatusNote(res.reason ? `Action blocked: ${res.reason}` : 'Action blocked.');
    } else {
      setStatusNote(null);
    }
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.soft, borderColor: colors.line, opacity: busy ? 0.65 : 1 },
      ]}
      onTouchStart={() => onGesture?.()}
    >
      <Text style={[styles.label, { color: colors.muted }]}>Generated visual</Text>
      <Text style={[styles.title, { color: colors.text }]}>{spec.title || title}</Text>

      <View style={styles.body}>
        {spec.blocks.map((block, idx) => {
          if (block.type === 'text') {
            return (
              <Text key={idx} style={[styles.text, { color: block.muted ? colors.muted : colors.text }]}>
                {block.text}
              </Text>
            );
          }

          if (block.type === 'metrics') {
            return (
              <View key={idx} style={styles.metricsGrid}>
                {block.items.map((item, i) => (
                  <View
                    key={i}
                    style={[styles.metricBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}
                  >
                    <Text style={[styles.metricLabel, { color: colors.muted }]} numberOfLines={1}>
                      {item.label}
                    </Text>
                    <Text style={[styles.metricValue, { color: colors.text }]} numberOfLines={1}>
                      {item.value}
                    </Text>
                    {item.note ? (
                      <Text style={[styles.metricNote, { color: colors.muted }]} numberOfLines={1}>
                        {item.note}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            );
          }

          if (block.type === 'list') {
            return (
              <View key={idx} style={[styles.listBox, { borderColor: colors.line }]}>
                {block.items.map((item, i) => (
                  <View
                    key={i}
                    style={[
                      styles.listRow,
                      i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
                    ]}
                  >
                    <Text style={[styles.listLabel, { color: colors.muted }]}>{item.label}</Text>
                    <Text style={[styles.listValue, { color: colors.text }]}>{item.value}</Text>
                  </View>
                ))}
              </View>
            );
          }

          if (block.type === 'table') {
            return (
              <View key={idx} style={[styles.listBox, { borderColor: colors.line }]}>
                <View style={[styles.tableRow, { backgroundColor: colors.canvas }]}>
                  {block.columns.map((col, cIdx) => (
                    <Text key={cIdx} style={[styles.tableHead, { color: colors.muted }]} numberOfLines={1}>
                      {col}
                    </Text>
                  ))}
                </View>
                {block.rows.map((row, rIdx) => (
                  <View
                    key={rIdx}
                    style={[styles.tableRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}
                  >
                    {row.map((cell, cIdx) => (
                      <Text key={cIdx} style={[styles.tableCell, { color: colors.text }]} numberOfLines={2}>
                        {cell}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            );
          }

          if (block.type === 'checklist') {
            return (
              <View key={idx} style={styles.checklist}>
                {block.items.map((item) => {
                  const isChecked = checkedMap[item.id] ?? !!item.checked;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => toggleCheck(item.id, item.checked)}
                      style={styles.checkRow}
                    >
                      <Ionicons
                        name={isChecked ? 'checkbox' : 'square-outline'}
                        size={18}
                        color={isChecked ? colors.accent : colors.muted}
                      />
                      <Text
                        style={[
                          styles.checkLabel,
                          {
                            color: isChecked ? colors.muted : colors.text,
                            textDecorationLine: isChecked ? 'line-through' : 'none',
                          },
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            );
          }

          if (block.type === 'actions') {
            return (
              <View key={idx} style={styles.actionsRow}>
                {block.items.map((item, i) => (
                  <Pressable
                    key={i}
                    disabled={busy}
                    onPress={() => triggerAction(item)}
                    style={[
                      styles.actionBtn,
                      item.primary
                        ? { backgroundColor: colors.accent, borderColor: colors.accent }
                        : { backgroundColor: colors.canvas, borderColor: colors.line },
                    ]}
                  >
                    <Text
                      style={[
                        styles.actionText,
                        { color: item.primary ? '#ffffff' : colors.text },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            );
          }

          return null;
        })}
      </View>

      {statusNote ? <Text style={[styles.note, { color: colors.muted }]}>{statusNote}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', borderRadius: 12, padding: 12, borderWidth: StyleSheet.hairlineWidth, marginVertical: 4 },
  label: { fontSize: 11, textTransform: 'uppercase' },
  title: { fontSize: 14, fontWeight: '600', marginTop: 2 },
  body: { marginTop: 10, gap: 10 },
  text: { fontSize: 13, lineHeight: 18 },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metricBox: { flexGrow: 1, minWidth: 100, borderRadius: 8, padding: 10, borderWidth: StyleSheet.hairlineWidth },
  metricLabel: { fontSize: 11 },
  metricValue: { fontSize: 16, fontWeight: '700', marginTop: 2 },
  metricNote: { fontSize: 11, marginTop: 2 },
  listBox: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  listRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 8, gap: 12 },
  listLabel: { fontSize: 12, flexShrink: 0 },
  listValue: { fontSize: 12, fontWeight: '500', textAlign: 'right', flex: 1 },
  tableRow: { flexDirection: 'row', paddingHorizontal: 10, paddingVertical: 7, gap: 8 },
  tableHead: { flex: 1, fontSize: 11, fontWeight: '600' },
  tableCell: { flex: 1, fontSize: 12 },
  checklist: { gap: 8 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkLabel: { fontSize: 13, flex: 1 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionBtn: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth },
  actionText: { fontSize: 12, fontWeight: '600' },
  note: { fontSize: 11, marginTop: 8 },
});

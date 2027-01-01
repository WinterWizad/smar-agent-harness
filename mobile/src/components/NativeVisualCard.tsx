import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme';
import { CHANNEL, PROTOCOL_VERSION, type VisualEnvelope } from '../visual/contract';
import type { DeclarativeTone, DeclarativeVisual } from '../visual/declarative';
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
  const toneColor = (tone: DeclarativeTone): string => {
    if (tone === 'good') return '#16a34a';
    if (tone === 'warn') return '#d97706';
    if (tone === 'danger') return '#dc2626';
    if (tone === 'muted') return colors.muted;
    return colors.accent;
  };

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

          if (block.type === 'chart') {
            const maxVal = Math.max(1, ...block.items.map((it) => Math.max(0, it.value)));
            if (block.variant === 'bar') {
              return (
                <View key={idx} style={[styles.chartBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}>
                  <View style={styles.vBarRow}>
                    {block.items.map((item, i) => {
                      const pct = Math.max(4, Math.min(100, Math.round((Math.max(0, item.value) / maxVal) * 100)));
                      const valLabel = item.displayValue ?? `${item.value}${block.unit ? ` ${block.unit}` : ''}`;
                      return (
                        <View key={i} style={styles.vBarCol}>
                          <Text style={[styles.vBarVal, { color: colors.muted }]} numberOfLines={1}>
                            {valLabel}
                          </Text>
                          <View style={[styles.vBarTrack, { backgroundColor: colors.soft }]}>
                            <View
                              style={[
                                styles.vBarFill,
                                { height: `${pct}%`, backgroundColor: item.color ?? colors.accent },
                              ]}
                            />
                          </View>
                          <Text style={[styles.vBarLabel, { color: colors.text }]} numberOfLines={2}>
                            {item.label}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            }
            return (
              <View key={idx} style={[styles.chartBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}>
                {block.items.map((item, i) => {
                  const pct = Math.max(2, Math.min(100, Math.round((Math.max(0, item.value) / maxVal) * 100)));
                  const valLabel = item.displayValue ?? `${item.value}${block.unit ? ` ${block.unit}` : ''}`;
                  return (
                    <View key={i} style={styles.hBarItem}>
                      <View style={styles.hBarHeader}>
                        <Text style={[styles.hBarLabel, { color: colors.text }]} numberOfLines={1}>
                          {item.label}
                        </Text>
                        <Text style={[styles.hBarVal, { color: colors.muted }]} numberOfLines={1}>
                          {valLabel}
                        </Text>
                      </View>
                      <View style={[styles.hBarTrack, { backgroundColor: colors.soft }]}>
                        <View
                          style={[
                            styles.hBarFill,
                            { width: `${pct}%`, backgroundColor: item.color ?? colors.accent },
                          ]}
                        />
                      </View>
                      {item.note ? (
                        <Text style={[styles.metricNote, { color: colors.muted }]} numberOfLines={1}>
                          {item.note}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            );
          }

          if (block.type === 'progress') {
            return (
              <View key={idx} style={[styles.chartBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}>
                {block.items.map((item, i) => {
                  const pct = Math.max(0, Math.min(100, Math.round((Math.max(0, item.value) / item.max) * 100)));
                  return (
                    <View key={i} style={styles.hBarItem}>
                      <View style={styles.hBarHeader}>
                        <Text style={[styles.hBarLabel, { color: colors.text }]} numberOfLines={1}>
                          {item.label}
                        </Text>
                        <Text style={[styles.hBarVal, { color: colors.muted }]}>
                          {item.note ?? `${pct}%`}
                        </Text>
                      </View>
                      <View style={[styles.hBarTrack, { backgroundColor: colors.soft }]}>
                        <View style={[styles.hBarFill, { width: `${pct}%`, backgroundColor: toneColor(item.tone) }]} />
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          }

          if (block.type === 'timeline') {
            return (
              <View key={idx} style={[styles.chartBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}>
                {block.items.map((item, i) => {
                  const dotColor =
                    item.status === 'done'
                      ? '#16a34a'
                      : item.status === 'active'
                        ? colors.accent
                        : item.status === 'warn'
                          ? '#d97706'
                          : colors.muted;
                  return (
                    <View key={i} style={styles.timelineRow}>
                      <View style={styles.timelineRail}>
                        <View style={[styles.timelineDot, { backgroundColor: dotColor }]} />
                        {i < block.items.length - 1 ? (
                          <View style={[styles.timelineLine, { backgroundColor: colors.line }]} />
                        ) : null}
                      </View>
                      <View style={styles.timelineContent}>
                        <View style={styles.hBarHeader}>
                          <Text style={[styles.timelineTitle, { color: colors.text }]}>{item.title}</Text>
                          {item.time ? (
                            <Text style={[styles.timelineTime, { color: colors.muted }]}>{item.time}</Text>
                          ) : null}
                        </View>
                        {item.detail ? (
                          <Text style={[styles.timelineDetail, { color: colors.muted }]}>{item.detail}</Text>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          }

          if (block.type === 'matrix') {
            return (
              <View key={idx} style={styles.matrixWrap}>
                {block.yLabel || block.xLabel ? (
                  <Text style={[styles.matrixAxes, { color: colors.muted }]}>
                    {[block.yLabel ? `Y: ${block.yLabel}` : '', block.xLabel ? `X: ${block.xLabel}` : '']
                      .filter(Boolean)
                      .join('  ·  ')}
                  </Text>
                ) : null}
                <View style={styles.matrixGrid}>
                  {block.quadrants.map((q, i) => (
                    <View
                      key={i}
                      style={[
                        styles.matrixCell,
                        {
                          backgroundColor: colors.canvas,
                          borderColor: colors.line,
                          borderTopColor: toneColor(q.tone),
                          borderTopWidth: 2,
                        },
                      ]}
                    >
                      <Text style={[styles.matrixTitle, { color: colors.text }]} numberOfLines={2}>
                        {q.title}
                      </Text>
                      {q.items.map((it, j) => (
                        <Text key={j} style={[styles.matrixItem, { color: colors.muted }]}>
                          • {it}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              </View>
            );
          }

          if (block.type === 'scorecard') {
            const accent = toneColor(block.tone);
            return (
              <View key={idx} style={[styles.chartBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}>
                <View style={styles.scoreRow}>
                  <View style={[styles.scoreBadge, { borderColor: accent }]}>
                    <Text style={[styles.scoreNum, { color: accent }]}>{block.score}</Text>
                    {block.maxScore ? (
                      <Text style={[styles.scoreMax, { color: colors.muted }]}>/ {block.maxScore}</Text>
                    ) : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    {block.grade ? (
                      <Text style={[styles.scoreGrade, { color: accent }]}>{block.grade}</Text>
                    ) : null}
                    {block.summary ? (
                      <Text style={[styles.timelineDetail, { color: colors.text }]}>{block.summary}</Text>
                    ) : null}
                  </View>
                </View>
                {block.breakdown?.length ? (
                  <View style={[styles.listBox, { borderColor: colors.line, marginTop: 8 }]}>
                    {block.breakdown.map((b, i) => (
                      <View
                        key={i}
                        style={[
                          styles.listRow,
                          i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
                        ]}
                      >
                        <Text style={[styles.listLabel, { color: colors.muted }]}>{b.label}</Text>
                        <Text style={[styles.listValue, { color: colors.text }]}>{b.value}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          }

          if (block.type === 'diff') {
            return (
              <View key={idx} style={[styles.listBox, { backgroundColor: colors.canvas, borderColor: colors.line }]}>
                {block.title ? (
                  <View style={[styles.diffHeader, { borderBottomColor: colors.line }]}>
                    <Text style={[styles.tableHead, { color: colors.muted }]}>{block.title}</Text>
                  </View>
                ) : null}
                {block.lines.map((ln, i) => {
                  const bg =
                    ln.kind === 'add'
                      ? 'rgba(22, 163, 74, 0.14)'
                      : ln.kind === 'remove'
                        ? 'rgba(220, 38, 38, 0.14)'
                        : 'transparent';
                  const fg =
                    ln.kind === 'add' ? '#16a34a' : ln.kind === 'remove' ? '#dc2626' : colors.text;
                  const prefix = ln.kind === 'add' ? '+ ' : ln.kind === 'remove' ? '- ' : '  ';
                  return (
                    <View key={i} style={[styles.diffLine, { backgroundColor: bg }]}>
                      <Text style={[styles.diffText, { color: fg }]}>
                        {prefix}
                        {ln.text}
                      </Text>
                    </View>
                  );
                })}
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
  chartBox: { borderRadius: 8, padding: 10, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  hBarItem: { gap: 4 },
  hBarHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  hBarLabel: { fontSize: 12, fontWeight: '500', flex: 1 },
  hBarVal: { fontSize: 11, fontWeight: '600' },
  hBarTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  hBarFill: { height: 8, borderRadius: 4 },
  vBarRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6, height: 130 },
  vBarCol: { flex: 1, alignItems: 'center', gap: 4, height: '100%' },
  vBarVal: { fontSize: 10, fontWeight: '600' },
  vBarTrack: { flex: 1, width: '72%', maxWidth: 28, borderRadius: 4, justifyContent: 'flex-end', overflow: 'hidden' },
  vBarFill: { width: '100%', borderRadius: 4 },
  vBarLabel: { fontSize: 10, textAlign: 'center' },
  timelineRow: { flexDirection: 'row', gap: 10 },
  timelineRail: { alignItems: 'center', width: 14, paddingTop: 4 },
  timelineDot: { width: 8, height: 8, borderRadius: 4 },
  timelineLine: { width: 1.5, flex: 1, marginTop: 3 },
  timelineContent: { flex: 1, paddingBottom: 8 },
  timelineTitle: { fontSize: 13, fontWeight: '600', flex: 1 },
  timelineTime: { fontSize: 11 },
  timelineDetail: { fontSize: 12, marginTop: 2, lineHeight: 17 },
  matrixWrap: { gap: 6 },
  matrixAxes: { fontSize: 11, fontWeight: '500' },
  matrixGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  matrixCell: { width: '48%', flexGrow: 1, borderRadius: 8, padding: 10, borderWidth: StyleSheet.hairlineWidth, gap: 4 },
  matrixTitle: { fontSize: 12, fontWeight: '700', marginBottom: 2 },
  matrixItem: { fontSize: 11, lineHeight: 15 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  scoreBadge: { borderWidth: 2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', minWidth: 68 },
  scoreNum: { fontSize: 20, fontWeight: '800' },
  scoreMax: { fontSize: 11 },
  scoreGrade: { fontSize: 13, fontWeight: '700', marginBottom: 2 },
  diffHeader: { paddingHorizontal: 10, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  diffLine: { paddingHorizontal: 10, paddingVertical: 3 },
  diffText: { fontSize: 11, fontFamily: 'monospace' },
});

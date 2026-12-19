import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme, radius, space } from '../theme';
import type { AuditEntry } from '../services/terminal/auditLog';
import type { AuditTone } from '../services/terminal/auditViewer';
import { filterAuditEntries } from '../services/terminal/auditViewer';

const DISPLAY_LIMIT = 50;

/**
 * Settings → Linux terminal → Audit log. Read-only view of the durable audit
 * trail with action chips and a text filter; all rules come from the tested
 * auditViewer model.
 */
export function AuditLogPanel({ entries, discarded = 0 }: { entries: AuditEntry[]; discarded?: number }) {
  const { colors } = useTheme();
  const [action, setAction] = useState('all');
  const [query, setQuery] = useState('');
  const view = useMemo(
    () => filterAuditEntries(entries, { action, query }, DISPLAY_LIMIT, discarded),
    [entries, action, query, discarded],
  );

  const toneColor = (tone: AuditTone): string =>
    tone === 'error' || tone === 'warning' ? colors.accent : tone === 'ok' ? colors.success : colors.muted;

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Audit log · UTC</Text>
        <Text style={{ fontSize: 11, color: colors.muted }}>
          {entries.length ? `${entries.length} entries` : 'none yet'}
        </Text>
      </View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Filter by actor, action or text…"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Filter audit entries"
        style={[
          styles.search,
          { borderColor: colors.line, color: colors.text, backgroundColor: colors.soft },
        ]}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {view.actions.map((option) => (
          <Pressable
            key={option.action}
            accessibilityRole="button"
            accessibilityState={{ selected: option.active }}
            onPress={() => setAction(option.action)}
            style={[
              styles.chip,
              {
                backgroundColor: option.active ? colors.accent : colors.soft2,
                borderColor: option.active ? colors.accent : colors.line,
              },
            ]}
          >
            <Text style={{ fontSize: 10, fontWeight: '600', color: option.active ? colors.onAccent : colors.text2 }}>
              {option.label} {option.count}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <Text style={{ fontSize: 10, color: toneColor(view.tone), marginTop: 4 }}>{view.summary}</Text>
      {view.empty ? (
        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>{view.empty}</Text>
      ) : null}
      {view.rows.map((row, index) => (
        <View key={`${row.at}-${index}`} style={styles.row}>
          <Text style={styles.time}>{row.time.slice(5)}</Text>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, color: toneColor(row.tone) }} numberOfLines={1}>
              {row.action} · {row.actor}
            </Text>
            <Text style={{ fontSize: 11, color: colors.text2, lineHeight: 16 }} numberOfLines={2}>
              {row.summary}
            </Text>
            {row.correlationId ? (
              <Text style={{ fontSize: 9, color: colors.muted }} numberOfLines={1}>
                {row.correlationId.slice(0, 24)}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  search: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 11,
    marginTop: 6,
  },
  chips: {
    gap: 6,
    paddingVertical: 6,
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 6,
  },
  time: {
    fontFamily: 'monospace',
    fontSize: 9,
    color: '#888',
    width: 82,
  },
});

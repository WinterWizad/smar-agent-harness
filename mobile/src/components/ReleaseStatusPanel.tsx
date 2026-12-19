import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme, space } from '../theme';
import type { TerminalRuntime } from '../services/terminal/runtime';
import { describeReleaseFeed } from '../services/terminal/releaseStatus';

/**
 * Settings → Linux terminal → Engine release. A read-only report of the
 * configured release feed and engine setup state; all wording and tone rules
 * come from the tested releaseStatus view model.
 */
export function ReleaseStatusPanel({ runtime }: { runtime: TerminalRuntime }) {
  const { colors } = useTheme();
  const view = describeReleaseFeed(runtime);
  const tone =
    view.tone === 'ok' ? colors.success : view.tone === 'error' ? colors.accent : view.tone === 'warning' ? colors.accent : colors.muted;

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Engine release</Text>
        <Text style={{ fontSize: 11, color: tone }}>{view.engineLabel}</Text>
      </View>
      {view.rows.map((row) => (
        <View key={row.label} style={styles.row}>
          <Text style={{ width: 92, fontSize: 11, color: colors.muted }}>{row.label}</Text>
          <Text style={{ flex: 1, fontSize: 11, color: colors.text2 }} numberOfLines={2}>
            {row.value}
          </Text>
        </View>
      ))}
      <Text style={{ fontSize: 10, color: colors.muted, marginTop: 4 }}>{view.summary}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 3,
  },
});

import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme, radius, space } from '../theme';
import { Button } from './ui';
import type { DownloadRecord } from '../services/browser/controller';
import { deriveDownloadStaging, type DownloadStageTone } from '../services/browser/downloadStaging';

/**
 * Staged browser downloads: select completed files, import them (the parent
 * runs the verified, approval-bound send), or discard them. Selection is
 * ignored for anything that is not completed, per the tested staging model.
 */
export function BrowserDownloadsPanel({
  downloads,
  onImport,
  onSendToTerminal,
  onDiscard,
  busy,
}: {
  downloads: DownloadRecord[];
  onImport(ids: string[]): void;
  onSendToTerminal(ids: string[]): void;
  onDiscard(id: string): void;
  busy?: boolean;
}) {
  const { colors } = useTheme();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const view = deriveDownloadStaging(downloads, selected);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toneColor = (tone: DownloadStageTone): string =>
    tone === 'ok' ? colors.success : tone === 'error' || tone === 'warning' ? colors.accent : colors.muted;

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Downloads</Text>
        <Text style={{ fontSize: 11, color: toneColor(view.level === 'ok' ? 'info' : 'warning') }}>
          {view.summary}
        </Text>
      </View>
      {view.empty ? (
        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>{view.empty}</Text>
      ) : null}
      {view.rows.map((row) => (
        <View key={row.id} style={styles.row}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: row.selected, disabled: !row.canImport }}
            disabled={!row.canImport}
            onPress={() => toggle(row.id)}
            hitSlop={6}
            style={[
              styles.check,
              {
                borderColor: row.canImport ? colors.accent : colors.line,
                backgroundColor: row.selected ? colors.accent : 'transparent',
              },
            ]}
          >
            {row.selected ? <Text style={{ fontSize: 10, color: colors.onAccent }}>✓</Text> : null}
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12, color: colors.text2 }} numberOfLines={1}>
              {row.name}
            </Text>
            <Text style={{ fontSize: 10, color: toneColor(row.tone) }}>
              {row.statusLabel} · {row.sizeLabel}
              {row.reason ? ` · ${row.reason}` : ''}
            </Text>
          </View>
          {row.canDiscard ? (
            <Button label="Discard" variant="ghost" small disabled={busy} onPress={() => onDiscard(row.id)} />
          ) : null}
        </View>
      ))}
      {view.importable.length ? (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
          <Button
            label="Select all"
            variant="ghost"
            small
            disabled={busy || view.selectedIds.length === view.importable.length}
            onPress={() => setSelected(new Set(view.importable))}
          />
          <Button
            label={view.sendLabel}
            small
            disabled={busy || !view.canSend}
            onPress={() => onImport(view.selectedIds)}
          />
          <Button
            label={view.inboxLabel}
            variant="ghost"
            small
            disabled={busy || !view.canSend}
            onPress={() => onSendToTerminal(view.selectedIds)}
          />
        </View>
      ) : null}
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
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  check: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

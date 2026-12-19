import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useTheme, radius, space } from '../theme';
import { Button } from './ui';
import type { TerminalClient } from '../services/terminal/client';
import type { DiagnosticsBundle } from '../services/diagnostics/diagnostics';
import { buildDiagnosticsView, validateDiagnosticsBundle } from '../services/diagnostics/diagnostics';
import type { LogLevelFilter, LogTone } from '../services/diagnostics/logViewer';
import { filterLogLines } from '../services/diagnostics/logViewer';

const TAIL_LIMIT = 50;

/**
 * Settings → Linux terminal → Diagnostics. Pulls the engine's support bundle,
 * validates it, and shows the readable view, the filterable log tail and
 * copy/share. The share text is produced by the view model's redaction
 * boundary, never from the raw bundle.
 */
export function DiagnosticsPanel({ client }: { client?: TerminalClient }) {
  const { colors } = useTheme();
  const [bundle, setBundle] = useState<DiagnosticsBundle | null>(null);
  const [level, setLevel] = useState<LogLevelFilter>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    try {
      const validated = validateDiagnosticsBundle(await client.exportDiagnostics());
      if (!validated.ok) throw new Error(validated.error);
      setBundle(validated.value);
      setError(null);
    } catch (caught) {
      setError((caught as Error)?.message ?? 'Could not build diagnostics.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const view = bundle ? buildDiagnosticsView(bundle) : null;
  const logView = bundle ? filterLogLines(bundle.logs.lines, { level }, TAIL_LIMIT) : null;

  const copy = async () => {
    if (!view) return;
    try {
      await Clipboard.setStringAsync(view.shareText);
      setNotice('Copied to clipboard');
    } catch {
      setNotice('Could not copy');
    }
  };

  const share = async () => {
    if (!view) return;
    try {
      await Share.share({ title: 'SMAR engine diagnostics', message: view.shareText });
      setNotice('Shared');
    } catch {
      setNotice('Could not share');
    }
  };

  if (!client) {
    return (
      <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
        Connect the Linux engine to export diagnostics.
      </Text>
    );
  }

  const toneColor = (tone: LogTone): string =>
    tone === 'error' || tone === 'warning' ? colors.accent : tone === 'ok' ? colors.success : colors.muted;
  const tone = view ? (view.level === 'ok' ? colors.success : colors.accent) : colors.muted;

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Diagnostics</Text>
        <Button label={loading ? 'Reading…' : 'Refresh'} variant="ghost" disabled={loading} onPress={() => void refresh()} />
      </View>
      {!bundle && loading ? <ActivityIndicator color={colors.accent} /> : null}
      {error ? (
        <Text style={{ fontSize: 12, color: colors.accent, marginTop: 4, lineHeight: 17 }}>{error}</Text>
      ) : null}
      {view ? (
        <>
          <Text style={{ fontSize: 12, color: tone, marginTop: 4, lineHeight: 17 }}>{view.summary}</Text>
          {view.sections.map((section) => (
            <View key={section.key} style={{ marginTop: space.sm }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text2 }}>{section.title}</Text>
              {section.rows.map((row, index) => (
                <View key={`${section.key}-${index}`} style={styles.row}>
                  {row.label ? (
                    <Text style={{ width: 92, fontSize: 11, color: colors.muted }} numberOfLines={1}>
                      {row.label}
                    </Text>
                  ) : null}
                  <Text style={{ flex: 1, fontSize: 11, color: colors.text2 }} numberOfLines={3}>
                    {row.value}
                  </Text>
                </View>
              ))}
            </View>
          ))}

          {logView ? (
            <View style={{ marginTop: space.sm }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text2 }}>Log tail · UTC</Text>
              <View style={styles.chips}>
                {logView.levels.map((option) => (
                  <Pressable
                    key={option.level}
                    accessibilityRole="button"
                    accessibilityState={{ selected: option.active }}
                    onPress={() => setLevel(option.active && option.level !== 'all' ? 'all' : option.level)}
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
              </View>
              <Text style={{ fontSize: 10, color: toneColor(logView.tone), marginTop: 4 }}>{logView.summary}</Text>
              {logView.empty ? (
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>{logView.empty}</Text>
              ) : null}
              {logView.rows.map((row, index) => (
                <View key={`${row.at}-${index}`} style={styles.logRow}>
                  <Text style={styles.logMeta}>{row.time}</Text>
                  <Text style={[styles.logMeta, { width: 38, color: toneColor(row.tone) }]}>{row.level}</Text>
                  <Text style={{ flex: 1, fontSize: 10, color: colors.text2 }} numberOfLines={3}>
                    {row.tag ? `${row.tag}: ` : ''}
                    {row.message}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.actions}>
            <Button label="Copy" variant="ghost" onPress={() => void copy()} />
            <Button label="Share" variant="ghost" onPress={() => void share()} />
          </View>
          {notice ? <Text style={{ fontSize: 11, color: colors.muted }}>{notice}</Text> : null}
        </>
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
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 3,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 2,
  },
  logMeta: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#888',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: space.sm,
  },
});

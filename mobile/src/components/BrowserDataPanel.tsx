import React, { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useTheme, space } from '../theme';
import { Button } from './ui';
import type { ClearDataResult, DownloadRecord } from '../services/browser/controller';
import type { ClearDataReport } from '../services/browser/dataControls';
import { describeClearData, previewClearData } from '../services/browser/dataControls';

/**
 * Browser data controls: one destructive action behind a confirmation that
 * names what will be lost. The controller performs the clear; the panel shows
 * the resulting report and asks the runtime to clear the saved profile.
 */
export function BrowserDataPanel({
  downloads,
  activeActions,
  hasPage,
  onClear,
  onClearProfile,
}: {
  downloads: DownloadRecord[];
  activeActions: number;
  hasPage: boolean;
  onClear(): ClearDataResult;
  onClearProfile?: () => Promise<void>;
}) {
  const { colors } = useTheme();
  const [report, setReport] = useState<ClearDataReport | null>(null);
  const [profileNote, setProfileNote] = useState<string | null>(null);
  const preview = previewClearData({ downloads, activeActions, hasPage });

  const runClear = async () => {
    try {
      const result = onClear();
      const described = describeClearData(result);
      setReport(described);
      setProfileNote(null);
      if (described.needsProfileClear) {
        if (!onClearProfile) {
          setProfileNote('Saved cookies/cache could not be cleared by this runtime.');
          return;
        }
        try {
          await onClearProfile();
          setProfileNote('Cookies and cache were cleared too.');
        } catch {
          setProfileNote('Saved cookies/cache could not be cleared.');
        }
      }
    } catch (caught) {
      setReport({
        cleared: false,
        tone: 'info',
        summary: (caught as Error)?.message ?? 'Could not clear browser data.',
        needsProfileClear: false,
        cancelled: 0,
        discarded: 0,
      });
    }
  };

  const confirm = () => {
    Alert.alert('Clear browser data?', `${preview.summary}\n\nThis cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => void runClear() },
    ]);
  };

  const reportColor =
    report?.tone === 'ok' ? colors.success : report?.tone === 'warning' ? colors.accent : colors.muted;

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Browser data</Text>
        <Button label="Clear…" variant="danger" small onPress={confirm} />
      </View>
      <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4, lineHeight: 16 }}>{preview.summary}</Text>
      {report ? (
        <Text style={{ fontSize: 11, color: reportColor, marginTop: 4, lineHeight: 16 }}>{report.summary}</Text>
      ) : null}
      {profileNote ? (
        <Text style={{ fontSize: 10, color: colors.muted, marginTop: 2 }}>{profileNote}</Text>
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
});

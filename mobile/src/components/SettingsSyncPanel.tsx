import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTheme, space } from '../theme';
import { Button } from './ui';
import type { TerminalClient } from '../services/terminal/client';
import type { LocalTerminalSettings, SettingsSnapshot } from '../services/terminal/settingsSync';
import {
  buildSettingsSync,
  engineSettingsFromLocal,
  validateSettingsSnapshot,
  validateSettingsUpdate,
} from '../services/terminal/settingsSync';

/**
 * Settings → Linux terminal → Engine settings. Compares this app's settings
 * with the engine's mirror and sends only the differing fields. The diff,
 * bounds and pending update all come from the tested settingsSync model.
 */
export function SettingsSyncPanel({
  client,
  local,
  onNotice,
}: {
  client?: TerminalClient;
  local: LocalTerminalSettings;
  onNotice?: (message: string) => void;
}) {
  const { colors } = useTheme();
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    try {
      const validated = validateSettingsSnapshot(await client.getSettings());
      if (!validated.ok) throw new Error(validated.error);
      setSnapshot(validated.value);
      setError(null);
    } catch (caught) {
      setError((caught as Error)?.message ?? 'Could not read the engine settings.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const localSettings = engineSettingsFromLocal(local);
  const sync = snapshot ? buildSettingsSync(localSettings, snapshot.settings) : null;

  const apply = async () => {
    if (!client || !sync) return;
    const update = validateSettingsUpdate(sync.changes);
    if (!update.ok) {
      setError(update.error);
      return;
    }
    setSending(true);
    try {
      const validated = validateSettingsSnapshot(await client.updateSettings(update.value));
      if (!validated.ok) throw new Error(validated.error);
      setSnapshot(validated.value);
      setError(null);
      onNotice?.('Engine settings updated');
    } catch (caught) {
      setError((caught as Error)?.message ?? 'Could not update the engine settings.');
    } finally {
      setSending(false);
    }
  };

  if (!client) {
    return (
      <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
        Connect the Linux engine to compare its settings.
      </Text>
    );
  }

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Engine settings</Text>
        <Button label={loading ? 'Reading…' : 'Refresh'} variant="ghost" disabled={loading} onPress={() => void refresh()} />
      </View>
      {!snapshot && loading ? <ActivityIndicator color={colors.accent} /> : null}
      {error ? (
        <Text style={{ fontSize: 12, color: colors.accent, marginTop: 4, lineHeight: 17 }}>{error}</Text>
      ) : null}
      {sync ? (
        <>
          <Text
            style={{
              fontSize: 11,
              color: sync.pending ? colors.accent : colors.success,
              marginTop: 4,
            }}
          >
            {sync.summary}
          </Text>
          {sync.rows.map((row) => (
            <View key={row.key} style={styles.row}>
              <Text style={{ flex: 1, fontSize: 12, color: colors.text2 }}>{row.label}</Text>
              {row.same ? (
                <Text style={{ fontSize: 11, color: colors.muted }}>{row.engine}</Text>
              ) : (
                <Text style={{ fontSize: 11, color: colors.accent }}>
                  this app {row.local} · engine {row.engine}
                </Text>
              )}
            </View>
          ))}
          {snapshot ? (
            <Text style={{ fontSize: 10, color: colors.muted, marginTop: 4 }}>
              Engine {snapshot.engineVersion ?? 'unknown'} · epoch {snapshot.epoch.slice(0, 12)}
              {snapshot.rootfs ? ` · rootfs ${snapshot.rootfs.version}` : ''}
            </Text>
          ) : null}
          <Button
            label={sending ? 'Sending…' : sync.pending ? 'Send to engine' : 'In sync'}
            disabled={!sync.pending || sending}
            onPress={() => void apply()}
            style={{ marginTop: space.sm }}
          />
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
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
});

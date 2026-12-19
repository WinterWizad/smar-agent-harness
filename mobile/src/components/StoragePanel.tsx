import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTheme, radius, space } from '../theme';
import { Button } from './ui';
import type { TerminalClient } from '../services/terminal/client';
import type { PowerStorage, StorageView } from '../services/storage/storageBreakdown';
import {
  buildStorageView,
  createBreakdownCache,
  validateStorageSnapshot,
} from '../services/storage/storageBreakdown';

/**
 * Settings → Linux terminal → Storage. Reads the engine breakdown once, caches
 * it, and only recomputes on refresh; all sizing/level rules come from the
 * tested storage view model.
 */
export function StoragePanel({
  client,
  powerStorage,
}: {
  client?: TerminalClient;
  /** Workspace/browser-profile sizes are shown separately when known. */
  powerStorage?: PowerStorage;
}) {
  const { colors } = useTheme();
  const cache = useRef(createBreakdownCache()).current;
  const [view, setView] = useState<StorageView | null>(() => cache.peek(Date.now()) ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (force = false) => {
      if (!client) return;
      if (force) cache.invalidate();
      setLoading(true);
      try {
        const loaded = await cache.load(async () => {
          const validated = validateStorageSnapshot(await client.storageBreakdown());
          if (!validated.ok) throw new Error(validated.error);
          return buildStorageView(validated.value, powerStorage ?? { workspaceBytes: 0, browserProfileBytes: 0 });
        }, Date.now());
        setView(loaded);
        setError(null);
      } catch (caught) {
        setError((caught as Error)?.message ?? 'Could not read storage.');
      } finally {
        setLoading(false);
      }
    },
    [cache, client, powerStorage],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const tone = view ? (view.level === 'ok' ? colors.success : colors.accent) : colors.muted;

  if (!client) {
    return (
      <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
        Connect the Linux engine to see its storage breakdown.
      </Text>
    );
  }

  return (
    <View style={{ paddingVertical: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>Storage</Text>
        <Button label={loading ? 'Reading…' : 'Refresh'} variant="ghost" disabled={loading} onPress={() => void refresh(true)} />
      </View>
      {!view && loading ? <ActivityIndicator color={colors.accent} /> : null}
      {error ? (
        <Text style={{ fontSize: 12, color: colors.accent, marginTop: 4, lineHeight: 17 }}>{error}</Text>
      ) : null}
      {view ? (
        <>
          <View style={[styles.bar, { backgroundColor: colors.soft2 }]}>
            <View
              style={{
                height: 6,
                borderRadius: 3,
                width: `${Math.round(view.ratio * 100)}%`,
                backgroundColor: tone,
              }}
            />
          </View>
          <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>{view.label}</Text>
          {view.engineRows.map((row) => (
            <View key={row.area} style={styles.row}>
              <Text style={{ flex: 1, fontSize: 12, color: colors.text2 }}>{row.label}</Text>
              <Text style={{ fontSize: 11, color: colors.muted }}>{row.sizeLabel}</Text>
            </View>
          ))}
          {powerStorage ? (
            <>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text2, marginTop: space.sm }}>This app</Text>
              {view.powerRows.map((row) => (
                <View key={row.area} style={styles.row}>
                  <Text style={{ flex: 1, fontSize: 12, color: colors.text2 }}>{row.label}</Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>{row.sizeLabel}</Text>
                </View>
              ))}
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginTop: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
});

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useTheme, radius, space } from '../theme';
import { Button, SectionLabel } from './ui';
import type { TerminalClient } from '../services/terminal/client';
import {
  derivePackManager,
  describePackJob,
  mergePackJobs,
  removalPrompt,
  validatePackList,
  type PackJobResult,
  type PackListResult,
  type PackRow,
  type PackTone,
} from '../services/terminal/packManager';
import { packRemovalTarget } from '../services/terminal/approvalTargets';

/**
 * Settings → Linux terminal → Packs. Reads the engine's pack list, installs
 * and removes through the job API, confirms removals, and polls while a job is
 * active. All rules live in the pack view model; this file only renders them.
 */
export function PackManagerPanel({
  client,
  onNotice,
}: {
  client: TerminalClient;
  onNotice?: (message: string) => void;
}) {
  const { colors } = useTheme();
  const [list, setList] = useState<PackListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastJob, setLastJob] = useState<PackJobResult | null>(null);

  const refresh = useCallback(async () => {
    try {
      const validated = validatePackList(await client.listPacks());
      if (!validated.ok) {
        setError(validated.error);
        return;
      }
      setList(validated.value);
      setError(null);
    } catch (caught) {
      setError((caught as Error)?.message ?? 'Could not read the pack list.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const view = useMemo(() => (list ? derivePackManager(list) : null), [list]);
  const activeJobs = view?.activeJobs ?? [];

  // Poll only while something is actually running.
  useEffect(() => {
    if (!activeJobs.length) return;
    const timer = setInterval(() => {
      void refresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [activeJobs.length, refresh]);

  const run = async (action: () => Promise<PackJobResult>) => {
    setBusy(true);
    setError(null);
    try {
      const job = await action();
      setLastJob(job);
      onNotice?.(describePackJob(job).message);
      await refresh();
    } catch (caught) {
      setError((caught as Error)?.message ?? 'The pack action failed.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (jobId: string) => {
    try {
      const result = await client.cancelPack({ jobId });
      onNotice?.(result.cancelled ? 'Cancelling…' : 'That job already finished.');
      await refresh();
    } catch (caught) {
      setError((caught as Error)?.message ?? 'Could not cancel the job.');
    }
  };

  /**
   * Removal is approval-gated in the engine: the user's confirmation is the
   * decision, so request the hash-bound approval and consume it before the
   * remove call. If any step fails nothing is deleted.
   */
  const removePack = async (row: PackRow): Promise<PackJobResult> => {
    const approvalId = `pack-removal-${row.packId}-${Date.now().toString(36)}`;
    const requestHash = packRemovalTarget(row.packId, row.version ?? '');
    await client.requestApproval({
      approvalId,
      kind: 'pack-removal',
      requestHash,
      summary: `Remove ${row.packId}`,
    });
    await client.decideApproval({ approvalId, decision: 'approved', requestHash });
    return client.removePack({ packId: row.packId, approvalId });
  };

  const confirmRemove = (row: PackRow) => {
    Alert.alert('Remove pack?', removalPrompt(row.packId), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void run(() => removePack(row)),
      },
    ]);
  };

  const toneColor = (tone: PackTone): string =>
    tone === 'ok' ? colors.success : tone === 'info' ? colors.muted : colors.accent;

  const shownJobs = mergePackJobs(list?.jobs ?? [], lastJob);

  return (
    <View style={{ marginTop: space.md }}>
      <SectionLabel>Packs</SectionLabel>
      <View style={[styles.panel, { backgroundColor: colors.soft }]}>
        {loading && !list ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>Curated packs</Text>
              <Text style={{ fontSize: 11, color: colors.muted }}>{view?.storage.label ?? 'No storage data'}</Text>
            </View>
            {view ? (
              <View style={[styles.bar, { backgroundColor: colors.soft2 }]}>
                <View
                  style={{
                    height: 6,
                    borderRadius: 3,
                    width: `${Math.round(view.storage.ratio * 100)}%`,
                    backgroundColor: view.storage.level === 'ok' ? colors.success : colors.accent,
                  }}
                />
              </View>
            ) : null}
            {error ? (
              <Text style={{ fontSize: 12, color: colors.accent, marginTop: space.sm, lineHeight: 17 }}>{error}</Text>
            ) : null}
            {view?.catalog ? (
              <View style={{ marginTop: space.sm }}>
                <Text style={{ fontSize: 11, color: toneColor(view.catalog.tone) }}>
                  {view.catalog.label}
                  {view.catalog.hashShort ? ` · pinned ${view.catalog.hashShort}…` : ''}
                </Text>
                <Text style={{ fontSize: 10, color: colors.muted }}>
                  Catalog: {view.catalog.source}
                  {view.catalog.configured ? '' : ' · installs are unavailable'}
                </Text>
                {view.catalog.detail ? (
                  <Text style={{ fontSize: 11, color: colors.accent, lineHeight: 16 }}>{view.catalog.detail}</Text>
                ) : null}
              </View>
            ) : list ? (
              <Text style={{ fontSize: 10, color: colors.muted, marginTop: 4 }}>
                Catalog status is unavailable from this engine.
              </Text>
            ) : null}
            {view && view.rows.length === 0 ? (
              <Text style={{ fontSize: 13, color: colors.muted, marginTop: space.sm }}>
                No packs are available yet.
              </Text>
            ) : null}
            {view?.rows.map((row) => (
              <View
                key={row.packId}
                style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: space.sm, marginTop: space.sm }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>{row.packId}</Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>{row.sizeLabel}</Text>
                </View>
                <Text style={{ fontSize: 12, color: toneColor(row.tone), marginTop: 2 }}>
                  {row.stateLabel}
                  {row.detail ? ` · ${row.detail}` : ''}
                </Text>
                {row.canInstall || row.canRemove ? (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
                    {row.canInstall ? (
                      <Button
                        label="Install"
                        disabled={busy}
                        onPress={() => void run(() => client.installPack({ packId: row.packId }))}
                        style={{ flex: 1 }}
                      />
                    ) : null}
                    {row.canRemove ? (
                      <Button
                        label="Remove"
                        variant="danger"
                        disabled={busy}
                        onPress={() => confirmRemove(row)}
                        style={{ flex: 1 }}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ))}
            {shownJobs.length ? (
              <View style={{ marginTop: space.md }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text2 }}>Jobs</Text>
                {shownJobs.map((job) => {
                  const described = describePackJob(job);
                  return (
                    <View key={job.jobId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <Text style={{ flex: 1, fontSize: 12, color: toneColor(described.tone) }}>
                        {described.message}
                      </Text>
                      {described.terminal ? null : (
                        <Button label="Cancel" variant="ghost" onPress={() => void cancel(job.jobId)} />
                      )}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: radius,
    padding: 14,
  },
  bar: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginTop: space.sm,
  },
});

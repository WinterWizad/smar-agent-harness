import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme, radius, space } from '../theme';
import { Button, SectionLabel } from './ui';
import type { TerminalClient } from '../services/terminal/client';
import type { ApprovalRow, ApprovalTone } from '../services/terminal/approvalViewModel';
import type { ApprovalRequest, ApprovalKind } from '../services/terminal/approvals';
import { approvalKindOptions, buildApprovalView, describeDecision, filterApprovals, validateApprovalList } from '../services/terminal/approvalViewModel';

/**
 * Approval center: pending and settled approval cards with countdowns and
 * approve/deny. Every rule (ordering, expiry, tones, eligibility) comes from
 * the tested approval view model; this file only renders and calls the engine.
 */
export function ApprovalPanel({
  client,
  onNotice,
  kinds,
  title,
  onDecided,
  filterable,
  refreshKey,
}: {
  client: TerminalClient;
  onNotice?: (message: string) => void;
  /** Only show these approval kinds (all when omitted). */
  kinds?: readonly ApprovalKind[];
  title?: string;
  /** Called after a decision is applied, with the updated request. */
  onDecided?: (request: ApprovalRequest) => void;
  /** Show kind filter chips (the Settings approval center). */
  filterable?: boolean;
  /** Bump to re-read the engine list (a request was just created). */
  refreshKey?: number;
}) {
  const { colors } = useTheme();
  const [requests, setRequests] = useState<ApprovalRequest[] | null>(null);
  const [kind, setKind] = useState<ApprovalKind | 'all'>('all');
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const validated = validateApprovalList(await client.listApprovals());
      if (!validated.ok) {
        setError(validated.error);
        return;
      }
      setRequests(validated.value.requests);
      setNow(Date.now());
      setError(null);
    } catch (caught) {
      setError((caught as Error)?.message ?? 'Could not read approvals.');
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  const scoped = requests ? filterApprovals(requests, kinds) : [];
  const kindOptions = requests && filterable ? approvalKindOptions(scoped, kind) : [];
  const activeKind = kindOptions.find((option) => option.active)?.kind ?? 'all';
  const view = requests
    ? buildApprovalView(filterApprovals(scoped, activeKind === 'all' ? undefined : [activeKind]), now)
    : null;
  const pending = view?.pending ?? 0;

  // Countdowns tick only while something can still expire.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending]);

  const decide = async (row: ApprovalRow, decision: 'approved' | 'denied') => {
    setBusy(row.approvalId);
    try {
      const decided = await client.decideApproval({ approvalId: row.approvalId, decision, requestHash: row.requestHash });
      onNotice?.(`${row.kindLabel}: ${decision}.`);
      onDecided?.(decided);
      await refresh();
    } catch (caught) {
      const code = (caught as { code?: string })?.code;
      setError(describeDecision(code).message);
    } finally {
      setBusy(null);
    }
  };

  const toneColor = (tone: ApprovalTone): string =>
    tone === 'ok' ? colors.success : tone === 'info' ? colors.muted : colors.accent;

  return (
    <View style={{ marginTop: space.md }}>
      <SectionLabel>{title ?? 'Approvals'}</SectionLabel>
      <View style={[styles.panel, { backgroundColor: colors.soft }]}>
        {!view ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <>
            {view.banner ? (
              <Text style={{ fontSize: 12, color: toneColor(view.banner.tone), marginBottom: space.sm }}>
                {view.banner.text}
              </Text>
            ) : null}
            {kindOptions.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {kindOptions.map((option) => (
                  <Pressable
                    key={option.kind}
                    accessibilityRole="button"
                    accessibilityState={{ selected: option.active }}
                    onPress={() => setKind(option.kind)}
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
            ) : null}
            {error ? (
              <Text style={{ fontSize: 12, color: colors.accent, marginBottom: space.sm, lineHeight: 17 }}>{error}</Text>
            ) : null}
            {view.rows.length === 0 ? (
              <Text style={{ fontSize: 13, color: colors.muted }}>Nothing needs your approval.</Text>
            ) : null}
            {view.rows.map((row) => (
              <View
                key={row.approvalId}
                style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: space.sm, marginTop: space.sm }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>{row.kindLabel}</Text>
                  <Text style={{ fontSize: 11, color: toneColor(row.tone) }}>
                    {row.state} · {row.countdown}
                  </Text>
                </View>
                {row.summary ? (
                  <Text style={{ fontSize: 12, color: colors.text2, marginTop: 2 }}>{row.summary}</Text>
                ) : null}
                <Text style={{ fontSize: 10, color: colors.muted, marginTop: 2 }}>
                  {row.approvalId} · {row.hashShort}…
                </Text>
                {row.canApprove || row.canDeny ? (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
                    <Button
                      label="Approve"
                      disabled={busy === row.approvalId}
                      onPress={() => void decide(row, 'approved')}
                      style={{ flex: 1 }}
                    />
                    <Button
                      label="Deny"
                      variant="danger"
                      disabled={busy === row.approvalId}
                      onPress={() => void decide(row, 'denied')}
                      style={{ flex: 1 }}
                    />
                  </View>
                ) : null}
              </View>
            ))}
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
  chips: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: space.sm,
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});

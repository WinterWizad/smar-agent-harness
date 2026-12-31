import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, radius, space } from '../theme';
import { runProfileSpec } from '../services/agentRun';
import type { PlanItem, RunStatus, TaskRun } from '../types';

interface Props {
  run: TaskRun;
  onStop?: () => void;
  onContinue?: () => void;
  onDismiss?: () => void;
}

function statusLabel(status: RunStatus): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'waiting_approval':
      return 'Waiting approval';
    case 'waiting_user':
      return 'Needs input';
    case 'paused_budget':
      return 'Paused';
    case 'interrupted':
      return 'Interrupted';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Stopped';
  }
}

function stepIcon(status: PlanItem['status']): { name: keyof typeof Ionicons.glyphMap; colorKey: 'accent' | 'muted' | 'text2' } {
  switch (status) {
    case 'done':
      return { name: 'checkmark-circle', colorKey: 'accent' };
    case 'in_progress':
      return { name: 'ellipse-outline', colorKey: 'accent' };
    case 'failed':
      return { name: 'close-circle', colorKey: 'accent' };
    case 'skipped':
      return { name: 'remove-circle-outline', colorKey: 'muted' };
    default:
      return { name: 'radio-button-off', colorKey: 'muted' };
  }
}

export function TaskRunCard({ run, onStop, onContinue, onDismiss }: Props) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(
    run.status === 'running' ||
      run.status === 'paused_budget' ||
      run.status === 'interrupted' ||
      run.status === 'waiting_approval' ||
      run.status === 'waiting_user' ||
      run.plan.length > 0,
  );
  useEffect(() => {
    if (run.plan.length > 0 && run.status === 'running') {
      setExpanded(true);
    }
  }, [run.plan.length, run.status]);

  const doneCount = run.plan.filter((item) => item.status === 'done' || item.status === 'skipped').length;
  const canContinue =
    run.status === 'interrupted' ||
    run.status === 'paused_budget' ||
    run.status === 'waiting_user' ||
    run.status === 'waiting_approval';
  const canStop = run.status === 'running';
  const canDismiss = !canStop;
  const profileLabel = run.profile && run.profile !== 'general' ? runProfileSpec(run.profile).label : null;

  return (
    <View
      style={{
        marginHorizontal: space.md,
        marginBottom: 6,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: radius,
        borderWidth: 1,
        borderColor: colors.lineStrong,
        backgroundColor: colors.soft,
        gap: 6,
      }}
    >
      <Pressable
        onPress={() => setExpanded((v) => !v)}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
      >
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: colors.badge,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.accent }}>
              {statusLabel(run.status)}
            </Text>
          </View>
          {profileLabel ? (
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 999,
                backgroundColor: colors.soft2,
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: '600', color: colors.text2 }}>{profileLabel}</Text>
            </View>
          ) : null}
          <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: colors.text }} numberOfLines={1}>
            {run.goal || 'Task run'}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {run.plan.length > 0 ? (
            <Text style={{ fontSize: 11, color: colors.muted }}>
              {`${doneCount}/${run.plan.length}`}
            </Text>
          ) : null}
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={colors.muted}
          />
        </View>
      </Pressable>

      {expanded && run.plan.length > 0 ? (
        <View style={{ gap: 4, paddingTop: 2 }}>
          {run.plan.map((item) => {
            const icon = stepIcon(item.status);
            return (
              <View key={item.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
                <Ionicons name={icon.name} size={14} color={colors[icon.colorKey]} style={{ marginTop: 2 }} />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 12,
                    color: item.status === 'done' || item.status === 'skipped' ? colors.muted : colors.text2,
                    textDecorationLine: item.status === 'skipped' ? 'line-through' : 'none',
                  }}
                >
                  {item.title}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      {expanded && run.checks.length > 0 ? (
        <View style={{ gap: 3, paddingTop: 2 }}>
          {run.checks.map((c) => (
            <Text key={c.id} style={{ fontSize: 11, color: colors.text2 }} numberOfLines={2}>
              {`${c.status === 'passed' ? '✓' : c.status === 'failed' ? '✗' : '•'} ${c.description}${c.evidence ? ` (${c.evidence})` : ''}`}
            </Text>
          ))}
        </View>
      ) : null}

      {expanded && run.pending?.description ? (
        <Text style={{ fontSize: 11, color: colors.accent, lineHeight: 16 }} numberOfLines={2}>
          {run.pending.description}
        </Text>
      ) : null}

      {expanded && (run.checkpoint.summary || run.checkpoint.nextAction || run.checkpoint.lastError) ? (
        <Text style={{ fontSize: 11, color: colors.text2, lineHeight: 16 }} numberOfLines={3}>
          {run.checkpoint.lastError || run.checkpoint.nextAction || run.checkpoint.summary}
        </Text>
      ) : null}

      {expanded && run.checkpoint.artifacts.length > 0 ? (
        <Text style={{ fontSize: 10, color: colors.muted }} numberOfLines={2}>
          {`Artifacts: ${run.checkpoint.artifacts.join(', ')}`}
        </Text>
      ) : null}

      {(canStop || canContinue || canDismiss) ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 2 }}>
          <Text style={{ fontSize: 10, color: colors.muted }}>
            {`Rounds ${run.budget.roundsUsed}/${run.budget.roundsMax}`}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {canStop && onStop ? (
              <Pressable onPress={onStop} hitSlop={6}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>Stop</Text>
              </Pressable>
            ) : null}
            {canContinue && onContinue ? (
              <Pressable onPress={onContinue} hitSlop={6}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>Continue</Text>
              </Pressable>
            ) : null}
            {canDismiss && onDismiss ? (
              <Pressable onPress={onDismiss} hitSlop={6}>
                <Text style={{ fontSize: 12, color: colors.muted }}>Dismiss</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

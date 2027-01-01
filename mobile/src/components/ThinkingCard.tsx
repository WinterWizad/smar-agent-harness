import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { radius, space, useTheme } from '../theme';

export interface ThinkingStep {
  label: string;
  status?: 'running' | 'done' | 'error';
}

export interface ThinkingCardProps {
  /** True while the turn is active, false once completed. */
  live: boolean;
  /** Streamed or saved reasoning text. */
  thinkingText?: string;
  /** Final elapsed thinking/working duration in milliseconds. */
  durationMs?: number;
  /** Epoch timestamp (ms) when the turn started, used for the live 1s timer. */
  startedAt?: number;
  /** Fallback label shown when `thinkingText` is empty while live. */
  phaseLabel?: string;
  /** Tool/action steps executed during the turn. */
  steps?: Array<ThinkingStep | string>;
  /** Optional cancel callback shown while live. */
  onStop?: () => void;
}

function normalizeSteps(steps?: Array<ThinkingStep | string>): ThinkingStep[] {
  if (!steps || steps.length === 0) return [];
  return steps.map((step) =>
    typeof step === 'string' ? { label: step, status: 'done' } : step,
  );
}

function formatSeconds(ms?: number): number {
  if (ms == null || ms <= 0) return 0;
  return Math.max(1, Math.round(ms / 1000));
}

export function ThinkingCard({
  live,
  thinkingText,
  durationMs,
  startedAt,
  phaseLabel,
  steps,
  onStop,
}: ThinkingCardProps) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState<boolean>(live);
  const prevLiveRef = useRef<boolean>(live);
  const fallbackStartRef = useRef<number>(startedAt ?? Date.now());
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const pulseAnim = useRef(new Animated.Value(0.35)).current;

  const trimmedThinking = thinkingText?.trim() ?? '';
  const hasThinking = trimmedThinking.length > 0;
  const normalizedSteps = useMemo(() => normalizeSteps(steps), [steps]);

  const [elapsedSec, setElapsedSec] = useState<number>(() => {
    const base = startedAt ?? fallbackStartRef.current;
    return Math.max(1, Math.floor((Date.now() - base) / 1000));
  });

  // Auto-expand when entering live mode, auto-collapse when transitioning to completed.
  useEffect(() => {
    if (prevLiveRef.current !== live) {
      setExpanded(live);
      prevLiveRef.current = live;
    }
  }, [live]);

  // Live 1s elapsed timer.
  useEffect(() => {
    if (!live) return;
    const base = startedAt ?? fallbackStartRef.current;
    const update = () => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - base) / 1000)));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [live, startedAt]);

  // Pulsing accent dot animation while live.
  useEffect(() => {
    if (!live) {
      pulseAnim.stopAnimation();
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.3,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [live, pulseAnim]);

  if (!live && !hasThinking && normalizedSteps.length === 0) {
    return null;
  }

  const completedSeconds = formatSeconds(durationMs);
  const toolSuffix =
    normalizedSteps.length > 0
      ? ` · ${normalizedSteps.length} ${normalizedSteps.length === 1 ? 'tool' : 'tools'}`
      : '';

  const headerLabel = live
    ? hasThinking
      ? 'Thinking'
      : phaseLabel || 'Thinking…'
    : `${hasThinking ? 'Thought' : 'Worked'} for ${completedSeconds}s${toolSuffix}`;

  const hasBodyContent = hasThinking || normalizedSteps.length > 0;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.soft,
          borderColor: colors.line,
        },
      ]}
    >
      <Pressable
        onPress={() => setExpanded((prev) => !prev)}
        style={styles.header}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={headerLabel}
      >
        <View style={styles.headerLeft}>
          {live && (
            <Animated.View
              style={[
                styles.pulseDot,
                {
                  backgroundColor: colors.accent,
                  opacity: pulseAnim,
                },
              ]}
            />
          )}
          <Text
            style={[styles.headerLabel, { color: colors.text2 }]}
            numberOfLines={1}
          >
            {headerLabel}
          </Text>
        </View>

        <View style={styles.headerRight}>
          {live && onStop && (
            <Pressable
              onPress={(e) => {
                e.stopPropagation?.();
                onStop();
              }}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Stop the turn"
              style={({ pressed }) => ({
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: colors.lineStrong,
                backgroundColor: colors.canvas,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>Stop</Text>
            </Pressable>
          )}
          {live && (
            <Text style={[styles.timerText, { color: colors.muted }]}>
              {elapsedSec}s
            </Text>
          )}
          {live ? (
            <Ionicons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={colors.muted}
            />
          ) : (
            <Text style={[styles.completedChevron, { color: colors.muted }]}>
              {expanded ? '⌄' : '›'}
            </Text>
          )}
        </View>
      </Pressable>

      {expanded && hasBodyContent && (
        <View style={[styles.body, { borderTopColor: colors.line }]}>
          {hasThinking && (
            <ScrollView
              ref={scrollRef}
              style={styles.thinkingScroll}
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              onContentSizeChange={() => {
                if (live) {
                  scrollRef.current?.scrollToEnd({ animated: false });
                }
              }}
            >
              <Text style={[styles.thinkingText, { color: colors.text2 }]}>
                {trimmedThinking}
              </Text>
            </ScrollView>
          )}

          {normalizedSteps.length > 0 && (
            <View style={styles.stepsRow}>
              {normalizedSteps.map((step, index) => {
                const status = step.status ?? 'done';
                const prefix =
                  status === 'running' ? '◌' : status === 'error' ? '✕' : '✓';
                const pillColor =
                  status === 'error'
                    ? colors.accent
                    : status === 'done'
                      ? colors.success
                      : colors.muted;
                return (
                  <View
                    key={`${step.label}-${index}`}
                    style={[
                      styles.stepPill,
                      {
                        backgroundColor: colors.canvas,
                        borderColor: colors.line,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.stepPillText, { color: pillColor }]}
                      numberOfLines={1}
                    >
                      {`${prefix} ${step.label}`}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginBottom: space.xs,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    gap: space.sm,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pulseDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  headerLabel: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timerText: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  completedChevron: {
    fontSize: 14,
    lineHeight: 16,
    fontWeight: '600',
  },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs + 2,
    gap: space.xs + 2,
  },
  thinkingScroll: {
    maxHeight: 112,
  },
  thinkingText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  stepsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  stepPill: {
    borderRadius: radius - 2,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 7,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  stepPillText: {
    fontSize: 11,
    fontWeight: '500',
  },
});

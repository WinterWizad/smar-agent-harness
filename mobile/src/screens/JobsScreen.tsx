import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { formatJobTime, jobStatus, MAX_ATTEMPTS, parseTimeOfDay, type JobStatus } from '../lib/jobs';
import { cancelReminder } from '../services/notifications';
import type { ScheduledJob, ScheduledReminder } from '../types';
import { Avatar, Button, IconButton, SectionLabel, Sheet, Switch } from '../components/ui';
import type { RootStackParamList } from '../navigation';

const STATUS_LABEL: Record<JobStatus, string> = {
  done: 'Done today',
  pending: 'Pending',
  retrying: 'Retrying',
  failed: 'Failed',
  off: 'Paused',
};

function reminderSchedule(reminder: ScheduledReminder): string {
  const date = new Date(reminder.when);
  if (Number.isNaN(date.getTime())) return reminder.when;
  const clock = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (reminder.repeat === 'daily') return `Every day at ${clock}`;
  if (reminder.repeat === 'weekly') {
    return `Every ${date.toLocaleDateString(undefined, { weekday: 'long' })} at ${clock}`;
  }
  const past = date.getTime() < Date.now();
  return `${date.toLocaleString()}${past ? ' · sent' : ''}`;
}

export default function JobsScreen() {
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const reminders = state.reminders ?? [];
  const jobs = state.scheduledJobs ?? [];
  const [editingId, setEditingId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState('');
  const [timeDraft, setTimeDraft] = useState('');
  const styles = makeStyles(colors);
  // Status ("Done today", "Pending", "Retrying") depends on the wall clock;
  // tick while the screen is open so it changes without leaving the screen.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const openExampleInChat = (examplePrompt: string) => {
    const targetId = state.settings.defaultAgent || state.agents[0]?.id || 'builder';
    showToast(`Try asking: “${examplePrompt}”`);
    navigation.navigate('Chat', { agentId: targetId });
  };

  const openEdit = (job: ScheduledJob) => {
    setEditingId(job.id);
    setPromptDraft(job.prompt);
    setTimeDraft(formatJobTime(job));
  };

  const saveEdit = () => {
    if (!editingId) return;
    const prompt = promptDraft.trim();
    if (!prompt) {
      showToast('Add instructions for the daily routine');
      return;
    }
    const time = parseTimeOfDay(timeDraft);
    if (!time) {
      showToast('Use a time like 09:00');
      return;
    }
    update((draft) => {
      const job = (draft.scheduledJobs ?? []).find((item) => item.id === editingId);
      if (!job) return;
      job.prompt = prompt.slice(0, 500);
      job.hour = time.hour;
      job.minute = time.minute;
      // A new time starts a fresh cycle: old attempts do not count.
      job.attempts = 0;
      job.attemptsCycle = undefined;
      job.lastAttemptAt = undefined;
    });
    setEditingId(null);
    showToast(`Daily routine set to ${formatJobTime(time)}`);
  };

  const toggleJob = (job: ScheduledJob, enabled: boolean) => {
    update((draft) => {
      const target = (draft.scheduledJobs ?? []).find((item) => item.id === job.id);
      if (!target) return;
      target.enabled = enabled;
      if (enabled) {
        target.attempts = 0;
        target.attemptsCycle = undefined;
        target.lastAttemptAt = undefined;
      }
    });
    showToast(enabled ? 'Daily routine on' : 'Daily routine paused');
  };

  const deleteJob = (job: ScheduledJob) => {
    const helperName = state.agents.find((agent) => agent.id === job.agentId)?.name ?? 'Helper';
    Alert.alert(
      'Delete daily routine?',
      `${helperName} will stop running “${job.prompt.slice(0, 60)}” at ${formatJobTime(job)}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            update((draft) => {
              draft.scheduledJobs = (draft.scheduledJobs ?? []).filter((item) => item.id !== job.id);
            });
            showToast('Daily routine deleted');
          },
        },
      ],
    );
  };

  const cancelStoredReminder = (reminder: ScheduledReminder) => {
    Alert.alert('Cancel reminder?', `“${reminder.title}” will not fire again.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel reminder',
        style: 'destructive',
        onPress: () => {
          void cancelReminder(reminder.id).catch(() => {});
          update((draft) => {
            draft.reminders = (draft.reminders ?? []).filter((item) => item.id !== reminder.id);
          });
          showToast('Reminder cancelled');
        },
      },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <IconButton icon="chevron-back" label="Back" onPress={() => navigation.goBack()} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text }}>Reminders</Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {reminders.length} reminder{reminders.length === 1 ? '' : 's'} · {jobs.length} daily routine
            {jobs.length === 1 ? '' : 's'}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <View style={[styles.info, { backgroundColor: colors.soft }]}>
          <Ionicons name="time-outline" size={18} color={colors.text2} />
          <Text style={{ fontSize: 12, color: colors.text2, lineHeight: 18, flex: 1 }}>
            Reminders fire on this phone. Daily routines can be delayed when the phone sleeps.
          </Text>
        </View>

        <SectionLabel>Reminders</SectionLabel>
        {reminders.length === 0 ? (
          <View style={[styles.empty, { backgroundColor: colors.soft }]}>
            <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
              No reminders yet. Ask a helper in chat: “Remind me tomorrow at 08:00 to stretch.”
            </Text>
            <Button
              label="Ask a helper for a reminder"
              variant="primary"
              onPress={() => openExampleInChat('Remind me tomorrow at 08:00 to stretch.')}
              style={{ marginTop: space.sm }}
            />
          </View>
        ) : (
          <View style={[styles.panel, { backgroundColor: colors.soft }]}>
            {reminders.map((reminder, index) => (
              <View
                key={reminder.id}
                style={[
                  styles.item,
                  index > 0
                    ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }
                    : null,
                ]}
              >
                <Ionicons name="notifications-outline" size={18} color={colors.text2} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                    {reminder.title}
                  </Text>
                  {reminder.body ? (
                    <Text style={{ fontSize: 13, color: colors.text2, marginTop: 2, lineHeight: 18 }}>
                      {reminder.body}
                    </Text>
                  ) : null}
                  <Text style={{ fontSize: 12, color: colors.muted, marginTop: 3 }}>
                    {reminderSchedule(reminder)}
                  </Text>
                </View>
                <Pressable
                  onPress={() => cancelStoredReminder(reminder)}
                  accessibilityRole="button"
                  accessibilityLabel={`Cancel reminder ${reminder.title}`}
                  hitSlop={8}
                  style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, padding: 4 })}
                >
                  <Ionicons name="trash-outline" size={19} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </View>
        )}

        <SectionLabel>Daily routines</SectionLabel>
        {jobs.length === 0 ? (
          <View style={[styles.empty, { backgroundColor: colors.soft }]}>
            <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
              No daily routines yet. Ask a helper in chat: “Every day at 09:00, check my files and
              give me a short plan.”
            </Text>
            <Button
              label="Set up a daily routine"
              onPress={() => openExampleInChat('Every day at 09:00, check my files and give me a short plan.')}
              style={{ marginTop: space.sm }}
            />
          </View>
        ) : (
          jobs.map((job) => {
            const agent = state.agents.find((item) => item.id === job.agentId);
            const status = jobStatus(job, now);
            const statusColor =
              status === 'done'
                ? colors.success
                : status === 'failed'
                  ? colors.accent
                  : colors.muted;
            return (
              <View
                key={job.id}
                style={[styles.jobCard, { backgroundColor: colors.soft, marginBottom: space.sm }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {agent ? <Avatar agent={agent} size={32} /> : null}
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                      {agent?.name ?? 'Deleted helper'} · {formatJobTime(job)}
                    </Text>
                    <Text style={{ fontSize: 12, color: statusColor, marginTop: 2 }}>
                      {status === 'retrying'
                        ? `${STATUS_LABEL[status]} (${job.attempts ?? 0}/${MAX_ATTEMPTS})`
                        : STATUS_LABEL[status]}
                    </Text>
                  </View>
                  <Switch
                    label={`Daily routine at ${formatJobTime(job)}`}
                    value={job.enabled}
                    onChange={(value) => toggleJob(job, value)}
                  />
                </View>
                <Text style={{ fontSize: 13, color: colors.text2, marginTop: 10, lineHeight: 19 }}>
                  {job.prompt}
                </Text>
                {job.lastResult ? (
                  <Text
                    style={{ fontSize: 12, color: colors.muted, marginTop: 6, lineHeight: 17 }}
                    numberOfLines={3}
                  >
                    Last run: {job.lastResult}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: space.sm, marginTop: 10 }}>
                  <Pressable
                    onPress={() => openEdit(job)}
                    accessibilityRole="button"
                    accessibilityLabel="Edit daily routine"
                    style={({ pressed }) => [
                      styles.smallButton,
                      { borderColor: colors.lineStrong, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Ionicons name="pencil-outline" size={14} color={colors.text2} />
                    <Text style={{ fontSize: 12, color: colors.text2 }}>Edit</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => deleteJob(job)}
                    accessibilityRole="button"
                    accessibilityLabel="Delete daily routine"
                    style={({ pressed }) => [
                      styles.smallButton,
                      { borderColor: colors.lineStrong, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Ionicons name="trash-outline" size={14} color={colors.accent} />
                    <Text style={{ fontSize: 12, color: colors.accent }}>Delete</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      <Sheet
        visible={editingId !== null}
        onClose={() => setEditingId(null)}
        title="Edit daily routine"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Cancel" onPress={() => setEditingId(null)} style={{ flex: 1 }} />
            <Button label="Save routine" variant="primary" onPress={saveEdit} style={{ flex: 1 }} />
          </View>
        }
      >
        <Text style={{ fontSize: 12, color: colors.muted }}>Time</Text>
        <TextInput
          value={timeDraft}
          onChangeText={setTimeDraft}
          placeholder="09:00"
          placeholderTextColor={colors.muted}
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          style={styles.input}
        />
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: space.md }}>
          What the helper should do
        </Text>
        <TextInput
          value={promptDraft}
          onChangeText={setPromptDraft}
          placeholder="Check my files and give me a short plan."
          placeholderTextColor={colors.muted}
          multiline
          style={[styles.input, { minHeight: 96, textAlignVertical: 'top' }]}
        />
      </Sheet>
    </View>
  );
}

function makeStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: space.sm,
      paddingVertical: space.sm,
    },
    info: {
      flexDirection: 'row',
      gap: 8,
      alignItems: 'flex-start',
      borderRadius: radius,
      padding: space.md,
      marginTop: space.sm,
    },
    empty: { borderRadius: radius, padding: space.md },
    panel: { borderRadius: radius, paddingHorizontal: space.md },
    item: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingVertical: 12,
    },
    jobCard: { borderRadius: radius, padding: space.md },
    smallButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    input: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      borderRadius: radius,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.text,
      marginTop: 6,
    },
  });
}

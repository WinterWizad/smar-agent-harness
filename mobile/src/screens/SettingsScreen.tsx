import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space, ENERGY } from '../theme';
import { providerById } from '../lib/providers';
import { haptic, playSound, setSoundEnabled } from '../services/sound';
import { rescheduleReminders } from '../services/notifications';
import type { EnergyHue } from '../types';
import { Avatar, Divider, Panel, Segmented, Sheet, Switch } from '../components/ui';
import type { RootStackParamList } from '../navigation';

function SectionTitle({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text
      style={{
        color: colors.muted,
        fontSize: 12,
        fontWeight: '600',
        marginTop: space.lg,
        marginBottom: space.sm,
      }}
    >
      {children}
    </Text>
  );
}

export default function SettingsScreen() {
  const { state, apiKeys, update, setSetting, showToast, resetAll } = useStore();
  const { colors, mode, setMode, energy } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [defaultSheetOpen, setDefaultSheetOpen] = useState(false);
  const styles = makeStyles(colors);

  const provider = providerById(state.settings.provider);
  const helpers = state.agents.filter((agent) => agent.type === 'agent');
  const needsKey = provider.requiresKey && !apiKeys[provider.id];
  const soundsOn = !(state.settings.muteAll ?? false) && (state.settings.soundEnabled ?? true);
  const reminderCount = (state.reminders ?? []).length + (state.scheduledJobs ?? []).length;

  const toggleSounds = async (enabled: boolean) => {
    setSetting('muteAll', !enabled);
    setSetting('soundEnabled', enabled);
    setSoundEnabled(enabled);
    if (enabled) {
      playSound('spec');
      haptic('select');
    }
    const { restored, skipped } = await rescheduleReminders(state.reminders ?? [], !enabled);
    update((draft) => {
      draft.reminders = restored;
    });
    if (!enabled) showToast('Sounds are off');
    else if (skipped) showToast(`Sounds are on; ${skipped} reminder${skipped === 1 ? '' : 's'} could not be rescheduled`);
    else showToast('Sounds are on');
  };

  const confirmReset = () => {
    Alert.alert(
      'Reset all app data?',
      'Chats, helpers, files and saved keys on this phone are removed and the sample data is restored.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            void resetAll();
          },
        },
      ],
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text }}>Settings</Text>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm, marginBottom: space.md }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: radius,
              backgroundColor: colors.text,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="scan-outline" size={22} color={colors.canvas} />
          </View>
          <View>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>SMAR</Text>
            <Text style={{ fontSize: 12, color: colors.muted }}>Helpers and notes on this phone</Text>
          </View>
        </View>

        <Panel flush style={{ paddingHorizontal: space.md }}>
          <Pressable
            style={styles.row}
            onPress={() => navigation.navigate('Advanced', { section: 'ai' })}
            accessibilityRole="button"
          >
            <Ionicons name="sparkles-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>AI service</Text>
            <Text style={[styles.rowValue, needsKey ? { color: colors.accent } : null]} numberOfLines={1}>
              {needsKey
                ? 'Not set up — Add a key'
                : `${provider.id === 'custom' ? 'Custom' : provider.name} · ${state.settings.model}`}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <SectionTitle>Appearance</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <View style={{ paddingVertical: 12, gap: 8 }}>
            <Text style={styles.rowLabel}>Theme</Text>
            <Segmented
              label="Theme"
              options={['System', 'Light', 'Dark']}
              value={mode === 'system' ? 'System' : mode === 'light' ? 'Light' : 'Dark'}
              onChange={(value) => {
                const next = value.toLowerCase() as 'system' | 'light' | 'dark';
                setMode(next);
                setSetting('theme', next);
              }}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name={soundsOn ? 'volume-high-outline' : 'volume-mute-outline'} size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Sounds</Text>
            <Switch label="Sounds" value={soundsOn} onChange={(value) => void toggleSounds(value)} />
          </View>
          <Divider />
          <View style={{ paddingVertical: 12, gap: 8 }}>
            <Text style={styles.rowLabel}>Reply length</Text>
            <Segmented
              label="Reply length"
              options={['Short', 'Balanced', 'Detailed']}
              value={state.settings.length}
              onChange={(value) => setSetting('length', value)}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="image-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Visual replies</Text>
            <Switch
              label="Visual replies"
              value={state.settings.visualReplies !== false}
              onChange={(value) => {
                setSetting('visualReplies', value);
                showToast(value ? 'Visual replies on' : 'Visual replies off');
              }}
            />
          </View>
        </Panel>

        <SectionTitle>Helpers</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <Pressable style={styles.row} onPress={() => setDefaultSheetOpen(true)} accessibilityRole="button">
            <Ionicons name="person-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Default helper</Text>
            <Text style={styles.rowValue}>
              {state.agents.find((agent) => agent.id === state.settings.defaultAgent)?.name ?? 'Senku'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="create-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Helpers can save notes</Text>
            <Switch
              label="Helpers can save notes"
              value={state.settings.writes}
              onChange={(value) => {
                setSetting('writes', value);
                showToast(value ? 'Helpers may save notes' : 'Helpers can no longer save notes');
              }}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Ask before a helper saves</Text>
            <Switch
              label="Ask before a helper saves"
              value={state.settings.confirm}
              onChange={(value) => setSetting('confirm', value)}
            />
          </View>
          <Divider />
          <Pressable
            style={styles.row}
            onPress={() => navigation.navigate('Advanced', { section: 'activity' })}
            accessibilityRole="button"
          >
            <Ionicons name="time-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Show what helpers did</Text>
            <Text style={styles.rowValue}>
              {(state.auditLog ?? []).length ? `${(state.auditLog ?? []).length} updates` : 'Activity'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <SectionTitle>Safety</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <Pressable
            style={styles.row}
            onPress={() => navigation.navigate('Advanced', { section: 'activity' })}
            accessibilityRole="button"
          >
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Approvals</Text>
            <Text style={styles.rowValue}>Review requests</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable
            style={styles.row}
            onPress={() => navigation.navigate('Advanced', { section: 'permissions' })}
            accessibilityRole="button"
          >
            <Ionicons name="lock-closed-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>What helpers may do</Text>
            <Text style={styles.rowValue}>Computer & note access</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <SectionTitle>Reminders</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <Pressable style={styles.row} onPress={() => navigation.navigate('Jobs')} accessibilityRole="button">
            <Ionicons name="alarm-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Reminders</Text>
            <Text style={styles.rowValue}>{reminderCount ? `${reminderCount} active` : 'None yet'}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <SectionTitle>Extras</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <View style={styles.row}>
            <Ionicons name="watch-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Device look</Text>
            <Switch
              label="Device look"
              color={energy}
              value={state.settings.deviceMode ?? false}
              onChange={(value) => setSetting('deviceMode', value)}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="flash-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Effects</Text>
            <Switch
              label="Effects"
              color={energy}
              value={state.settings.omniEffects ?? true}
              onChange={(value) => setSetting('omniEffects', value)}
            />
          </View>
          <Divider />
          <View style={{ paddingVertical: 12, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.rowLabel}>Accent color</Text>
              <Text style={[styles.rowValue, { marginLeft: 'auto' }]}>
                {ENERGY[state.settings.energy ?? 'green'].name}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              {(Object.keys(ENERGY) as EnergyHue[]).map((hue) => {
                const active = (state.settings.energy ?? 'green') === hue;
                return (
                  <Pressable
                    key={hue}
                    accessibilityRole="button"
                    accessibilityLabel={`Accent color ${ENERGY[hue].name}`}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setSetting('energy', hue);
                      haptic('select');
                    }}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 16,
                      padding: 2,
                      borderWidth: 2,
                      borderColor: active ? colors.text : 'transparent',
                    }}
                  >
                    <View style={{ flex: 1, borderRadius: 12, backgroundColor: ENERGY[hue].color }} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Panel>

        <SectionTitle>Back up & restore</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <Pressable
            style={styles.row}
            onPress={() => navigation.navigate('Advanced', { section: 'backup' })}
            accessibilityRole="button"
          >
            <Ionicons name="cloud-upload-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Back up & restore</Text>
            <Text style={styles.rowValue}>Save or restore</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <SectionTitle>About</SectionTitle>
        <Panel flush style={{ paddingHorizontal: space.md }}>
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Version</Text>
            <Text style={styles.rowValue}>1.0</Text>
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="lock-closed-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Keys & chats</Text>
            <Text style={styles.rowValue}>Stay on this phone</Text>
          </View>
          <Divider />
          <Pressable style={styles.row} onPress={confirmReset} accessibilityRole="button">
            <Ionicons name="refresh-outline" size={18} color={colors.accent} />
            <Text style={[styles.rowLabel, { color: colors.accent }]}>Reset all app data</Text>
          </Pressable>
        </Panel>

        <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17, marginTop: space.sm }}>
          Chat requests go from this phone straight to the AI service you chose. No SMAR server in between. Keys stay in this phone's secure storage.
        </Text>

        <Panel flush style={{ paddingHorizontal: space.md, marginTop: space.lg }}>
          <Pressable style={styles.row} onPress={() => navigation.navigate('Advanced')} accessibilityRole="button">
            <Ionicons name="construct-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Advanced</Text>
            <Text style={styles.rowValue}>Computer, browser, tools</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>
      </ScrollView>

      <Sheet visible={defaultSheetOpen} onClose={() => setDefaultSheetOpen(false)} title="Default helper">
        <Text style={styles.sheetCopy}>Which helper opens first when you start the app.</Text>
        {helpers.map((agent, index) => {
          const active = state.settings.defaultAgent === agent.id;
          return (
            <Pressable
              key={agent.id}
              onPress={() => {
                setSetting('defaultAgent', agent.id);
                setDefaultSheetOpen(false);
                showToast('Default helper updated');
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingVertical: 11,
                borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: colors.line,
              }}
            >
              <Avatar agent={agent} size={30} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, color: colors.text }}>{agent.name}</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>{agent.role}</Text>
              </View>
              <Ionicons
                name={active ? 'radio-button-on' : 'radio-button-off'}
                size={17}
                color={active ? colors.accent : colors.muted}
              />
            </Pressable>
          );
        })}
      </Sheet>
    </View>
  );
}

function makeStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    header: { paddingHorizontal: space.md, paddingVertical: space.sm },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 48,
      paddingVertical: 12,
    },
    rowLabel: { flex: 1, fontSize: 14, color: colors.text },
    rowValue: { fontSize: 13, color: colors.muted, maxWidth: 170 },
    sheetCopy: { fontSize: 13, color: colors.muted, lineHeight: 19, marginBottom: space.sm },
  });
}

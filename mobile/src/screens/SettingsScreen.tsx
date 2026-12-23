import React, { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space, ENERGY } from '../theme';
import { PROVIDERS, providerById } from '../lib/providers';
import { requestProfileLine } from '../lib/modelProfile';
import { clearDemoData, hasDemoData, pushAudit } from '../lib/actions';
import { TERMINAL_SETTING_BOUNDS } from '../lib/terminalState';
import { appAuditLog, recordShellAccess, uiCorrelation } from '../services/terminal/auditService';
import { getTerminalRuntime } from '../services/terminal/runtime';
import { StoragePanel } from '../components/StoragePanel';
import { SettingsSyncPanel } from '../components/SettingsSyncPanel';
import { ReleaseStatusPanel } from '../components/ReleaseStatusPanel';
import { DiagnosticsPanel } from '../components/DiagnosticsPanel';
import { AuditLogPanel } from '../components/AuditLogPanel';
import { ApprovalPanel } from '../components/ApprovalPanel';
import type { AuditEntry } from '../services/terminal/auditLog';
import { buildDiagnostics, exportBackup, MAX_SHARE_CHARS, parseBackup } from '../lib/backup';
import { pingProvider } from '../services/llm';
import { haptic, playSound, setSoundEnabled } from '../services/sound';
import { rescheduleReminders } from '../services/notifications';
import type { EnergyHue, ProviderId } from '../types';
import { Avatar, Button, Divider, IconButton, SectionLabel, Segmented, Sheet, Switch } from '../components/ui';
import type { RootStackParamList } from '../navigation';

type SheetKind =
  | 'provider'
  | 'model'
  | 'keys'
  | 'key-edit'
  | 'mcp'
  | 'mcp-edit'
  | 'default'
  | 'agent-model'
  | 'endpoint'
  | 'params'
  | 'custom-model'
  | 'audit'
  | null;

const AUDIT_LABEL: Record<string, string> = {
  'mcp-add': 'Tool server added',
  'mcp-access': 'Tool server access changed',
  'mcp-remove': 'Tool server removed',
  'agent-update': 'Agent updated',
  'self-update': 'Agent updated itself',
};

const PARAM_META = {
  temperature: { label: 'Temperature', min: 0, max: 2, step: 0.1, decimals: 1 },
  topP: { label: 'Top P', min: 0, max: 1, step: 0.05, decimals: 2 },
  maxTokens: { label: 'Max tokens', min: 128, max: 32768, step: 128, decimals: 0 },
} as const;

type ParamKey = keyof typeof PARAM_META;

export default function SettingsScreen() {
  const { state, apiKeys, mcpSecrets, setMcpSecret, update, setSetting, setApiKey, showToast, resetAll, importSnapshot } = useStore();
  const { colors, mode, setMode, energy } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [keyProvider, setKeyProvider] = useState<ProviderId>('nvidia');
  const [keyDraft, setKeyDraft] = useState('');
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [agentForModel, setAgentForModel] = useState<string>('');
  const [customModel, setCustomModel] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [mcpEditId, setMcpEditId] = useState('');
  const [mcpDraft, setMcpDraft] = useState('');
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditDiscarded, setAuditDiscarded] = useState(0);
  const styles = makeStyles(colors);

  // Read-only view of the durable terminal audit log (never part of the snapshot).
  const loadAudit = async () => {
    try {
      const read = await appAuditLog().entries(100);
      setAuditEntries(read.entries);
      setAuditDiscarded(read.discarded);
    } catch {
      setAuditEntries([]);
      setAuditDiscarded(0);
    }
  };
  useEffect(() => {
    void loadAudit();
  }, []);

  const provider = providerById(state.settings.provider);
  const terminalClient = getTerminalRuntime().client;
  const agents = state.agents.filter((agent) => agent.type === 'agent');
  const keyCount = PROVIDERS.filter((item) => Boolean(apiKeys[item.id])).length;

  const openKey = (id: ProviderId) => {
    setKeyProvider(id);
    setKeyDraft(apiKeys[id] ?? '');
    setTestError(null);
    setSheet('key-edit');
  };

  const saveKey = () => {
    if (!keyDraft.trim()) {
      setApiKey(keyProvider, '');
      showToast('Key removed');
      setSheet('keys');
      return;
    }
    setApiKey(keyProvider, keyDraft.trim());
    setSheet('keys');
  };

  const testKey = async () => {
    setTesting(true);
    setTestError(null);
    try {
      await pingProvider(
        { ...state.settings, provider: keyProvider, model: pickModelForTest(keyProvider, state.settings.model) },
        { ...apiKeys, [keyProvider]: keyDraft.trim() },
      );
      showToast('Connection works');
    } catch (error) {
      setTestError((error as Error)?.message ?? 'Connection failed.');
    } finally {
      setTesting(false);
    }
  };

  const changeProvider = (id: ProviderId) => {
    const def = providerById(id);
    update((draft) => {
      draft.settings.provider = id;
      draft.settings.baseUrl = def.baseUrl;
      if (!def.models.includes(draft.settings.model)) {
        draft.settings.model = def.models[0] ?? draft.settings.model;
      }
    });
    setSheet(null);
    showToast(`${def.name} selected`);
  };

  const changeModel = (model: string) => {
    setSetting('model', model);
    setSheet(null);
    showToast(`Model set to ${model}`);
  };

  const addCustomModel = () => {
    const value = customModel.trim();
    if (!value) return;
    update((draft) => {
      if (!draft.settings.customModels.includes(value)) draft.settings.customModels.push(value);
      draft.settings.model = value;
    });
    setCustomModel('');
    setSheet(null);
    showToast('Custom model selected');
  };

  const stepParam = (key: ParamKey, direction: 1 | -1) => {
    const meta = PARAM_META[key];
    const current = Number(state.settings[key]);
    const next = Math.min(meta.max, Math.max(meta.min, current + direction * meta.step));
    const rounded = Number(next.toFixed(meta.decimals));
    setSetting(key, rounded);
  };

  const confirmClearDemo = () => {
    Alert.alert(
      'Clear demo data?',
      'This removes the sample agents, files and chats. Your own agents, files and chats stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear demo data',
          style: 'destructive',
          onPress: () => {
            update((draft) => clearDemoData(draft));
            showToast('Demo data cleared');
          },
        },
      ],
    );
  };

  const saveBackupFile = async (json: string, redacted: boolean) => {
    try {
      const permissions = await FileSystemLegacy.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permissions.granted) return;
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const name = `smar-${redacted ? 'redacted-' : ''}backup-${stamp}.json`;
      const uri = await FileSystemLegacy.StorageAccessFramework.createFileAsync(
        permissions.directoryUri,
        name,
        'application/json',
      );
      await FileSystemLegacy.StorageAccessFramework.writeAsStringAsync(uri, json, {
        encoding: FileSystemLegacy.EncodingType.UTF8,
      });
      showToast('Backup saved to the chosen folder');
    } catch {
      showToast('Could not save the backup file');
    }
  };

  const setAgentShell = (agentId: string, value: boolean) => {
    const agentName = state.agents.find((item) => item.id === agentId)?.name ?? agentId;
    update((draft) => {
      const target = draft.agents.find((item) => item.id === agentId);
      if (!target) return;
      target.terminalAccess = value;
      pushAudit(
        draft,
        { id: 'user', name: 'You' },
        'agent-update',
        `Shell access ${value ? 'enabled' : 'disabled'} for ${target.name}`,
      );
    });
    void recordShellAccess(appAuditLog(), {
      agentName,
      enabled: value,
      correlationId: uiCorrelation(),
    })
      .then(() => loadAudit())
      .catch(() => undefined);
    showToast(value ? 'Shell access enabled' : 'Shell access disabled');
  };

  const changeMuteAll = async (muted: boolean) => {
    setSetting('muteAll', muted);
    setSoundEnabled((state.settings.soundEnabled ?? true) && !muted);
    const { restored, skipped } = await rescheduleReminders(state.reminders ?? [], muted);
    update((draft) => {
      draft.reminders = restored;
    });
    if (muted) showToast('All sounds are off');
    else if (skipped) showToast(`Sounds are on; ${skipped} reminder${skipped === 1 ? '' : 's'} could not be rescheduled`);
    else showToast('Sounds are on');
  };

  const shareBackup = async (redacted: boolean) => {
    const json = exportBackup(state, redacted);
    if (json.length > MAX_SHARE_CHARS) {
      showToast('Backup is large. Choose a folder to save it.');
      await saveBackupFile(json, redacted);
      return;
    }
    try {
      await Share.share({
        title: redacted ? 'SMAR redacted backup' : 'SMAR backup',
        message: json,
      });
    } catch {
      showToast('Could not open the share sheet');
    }
  };

  const shareDiagnostics = async () => {
    try {
      await Share.share({ title: 'SMAR diagnostics', message: buildDiagnostics(state) });
    } catch {
      showToast('Could not open the share sheet');
    }
  };

  const pickImport = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const raw = await new File(result.assets[0].uri).text();
      const parsed = parseBackup(raw);
      if (!parsed.ok) {
        Alert.alert('Backup not loaded', parsed.error);
        return;
      }
      Alert.alert(
        'Replace current data?',
        `This replaces the chats, agents, files and settings on this phone with the backup.${parsed.warning ? ` ${parsed.warning}` : ''} API keys and tool tokens stay on this phone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Import',
            style: 'destructive',
            onPress: () => {
              void importSnapshot(parsed.state);
            },
          },
        ],
      );
    } catch (error) {
      Alert.alert('Backup not loaded', (error as Error)?.message ?? 'Could not read that file.');
    }
  };

  const confirmReset = () => {
    Alert.alert('Reset all app data?', 'Chats, agents, files and saved keys on this device are removed and the demo restored.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset',
        style: 'destructive',
        onPress: () => {
          void resetAll();
        },
      },
    ]);
  };

  const models = [...provider.models, ...state.settings.customModels.filter((model) => !provider.models.includes(model))];

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text }}>Settings</Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm }}>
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
            <Text style={{ fontSize: 12, color: colors.muted }}>Small Harness · local-first</Text>
          </View>
        </View>

        <SectionLabel>Workspace</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <Pressable
            style={styles.row}
            onPress={() => navigation.navigate('Tabs', { screen: 'Workspace' } as never)}
            accessibilityRole="button"
          >
            <Ionicons name="folder-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Files and storage</Text>
            <Text style={styles.rowValue}>{state.files.length} files</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          {hasDemoData(state) ? (
            <>
              <Divider />
              <Pressable style={styles.row} onPress={confirmClearDemo} accessibilityRole="button">
                <Ionicons name="sparkles-outline" size={18} color={colors.text2} />
                <Text style={styles.rowLabel}>Clear demo data</Text>
                <Text style={styles.rowValue}>Sample agents and files</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            </>
          ) : null}
          <Divider />
          <View style={styles.row}>
            <Ionicons name="arrow-up-circle-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Agents can write to workspace</Text>
            <Switch
              label="Agents can write to workspace"
              value={state.settings.writes}
              onChange={(value) => {
                setSetting('writes', value);
                showToast(value ? 'Agents may write' : 'Agents can no longer write');
              }}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Confirm before an agent saves</Text>
            <Switch
              label="Confirm before an agent saves"
              value={state.settings.confirm}
              onChange={(value) => setSetting('confirm', value)}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="volume-mute-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Mute all sounds</Text>
            <Switch
              label="Mute all sounds"
              value={state.settings.muteAll ?? false}
              onChange={(value) => void changeMuteAll(value)}
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Turns off every app sound: effects, error and warning tones, vibrations, and reminder notifications.
          </Text>
          <Divider />
          <View style={styles.row}>
            <Ionicons name={state.settings.soundEnabled ? 'volume-high-outline' : 'volume-mute-outline'} size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Sound effects & vibration</Text>
            <Switch
              label="Sound effects and vibration"
              value={state.settings.soundEnabled}
              onChange={(value) => {
                setSetting('soundEnabled', value);
                setSoundEnabled(value && !(state.settings.muteAll ?? false));
                if (value && !(state.settings.muteAll ?? false)) {
                  playSound('spec');
                  haptic('select');
                }
              }}
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Short UI sounds for sends, replies, saves and approvals. The device silent switch still silences them. Mute all sounds overrides this.
          </Text>
        </View>

        <SectionLabel>Chat visuals</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <View style={styles.row}>
            <Ionicons name="sparkles-outline" size={18} color={colors.text2} />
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
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Agent-generated charts and diagrams in chat. Off shows compact placeholders; no data is lost.
          </Text>
        </View>

        <SectionLabel>Linux terminal</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <View style={styles.row}>
            <Ionicons name="terminal-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Terminal & browser</Text>
            <Switch
              label="Linux terminal and browser"
              value={state.settings.terminalEnabled}
              onChange={(value) => {
                setSetting('terminalEnabled', value);
                showToast(value ? 'Terminal enabled' : 'Terminal hidden');
              }}
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Power build only: a Debian shell and an in-app browser in a separate engine app. Off hides both.
          </Text>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="globe-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Browser automation</Text>
            <Switch
              label="Browser automation"
              value={state.settings.terminalBrowserAutomation}
              onChange={(value) => setSetting('terminalBrowserAutomation', value)}
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Lets an agent click and type in the in-app browser. Passwords, OTP and checkout always hand control back to you.
          </Text>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="save-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Keep browser profile</Text>
            <Switch
              label="Keep browser profile"
              value={state.settings.terminalBrowserProfile}
              onChange={(value) => setSetting('terminalBrowserProfile', value)}
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Stays signed in between browser sessions. Cookies stay on this phone and can be cleared from the browser.
          </Text>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="cloud-download-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Engine update prompts</Text>
            <Switch
              label="Engine update prompts"
              value={state.settings.terminalEngineAutoUpdatePrompt}
              onChange={(value) => setSetting('terminalEngineAutoUpdatePrompt', value)}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="layers-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Shell sessions</Text>
            <Text style={styles.rowValue}>{state.settings.terminalMaxSessions}</Text>
          </View>
          <View style={{ paddingHorizontal: 12, paddingBottom: 10 }}>
            <Segmented
              options={['1', '2', '3', '4']}
              value={String(state.settings.terminalMaxSessions)}
              onChange={(value) => setSetting('terminalMaxSessions', Number(value))}
              label="Concurrent shell sessions"
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="server-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Storage budget</Text>
            <Text style={styles.rowValue}>{state.settings.terminalStorageBudgetMB} MB</Text>
            <IconButton
              icon="remove-circle-outline"
              label="Lower storage budget"
              size={18}
              onPress={() =>
                setSetting(
                  'terminalStorageBudgetMB',
                  Math.max(
                    TERMINAL_SETTING_BOUNDS.storageBudgetMB.min,
                    state.settings.terminalStorageBudgetMB - 512,
                  ),
                )
              }
            />
            <IconButton
              icon="add-circle-outline"
              label="Raise storage budget"
              size={18}
              onPress={() =>
                setSetting(
                  'terminalStorageBudgetMB',
                  Math.min(
                    TERMINAL_SETTING_BOUNDS.storageBudgetMB.max,
                    state.settings.terminalStorageBudgetMB + 512,
                  ),
                )
              }
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Soft budget for the Linux environment. Installs pause before the phone runs out of space; it never deletes your files.
          </Text>
          <ReleaseStatusPanel runtime={getTerminalRuntime()} />
          <Divider />
          <SettingsSyncPanel
            client={getTerminalRuntime().client}
            local={state.settings}
            onNotice={showToast}
          />
          <Divider />
          <StoragePanel client={getTerminalRuntime().client} />
          <Divider />
          <DiagnosticsPanel client={getTerminalRuntime().client} />
          <Divider />
          <AuditLogPanel entries={auditEntries} discarded={auditDiscarded} />
          {terminalClient ? (
            <>
              <Divider />
              <ApprovalPanel client={terminalClient} title="Approvals" filterable onNotice={showToast} />
            </>
          ) : null}
        </View>

        <SectionLabel>Shell access</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          {state.agents.map((item, index) => (
            <View key={item.id}>
              {index === 0 ? null : <Divider />}
              <View style={styles.row}>
                <Avatar agent={item} size={24} />
                <Text style={styles.rowLabel}>{item.name}</Text>
                <Switch
                  label={`Shell access for ${item.name}`}
                  value={item.terminalAccess === true}
                  onChange={(value) => setAgentShell(item.id, value)}
                />
              </View>
            </View>
          ))}
          <Text style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 2, paddingBottom: 4 }}>
            Senku starts with shell access; every other agent is opt-in. Changes are recorded in the permission log.
          </Text>
        </View>

        <SectionLabel>Models & providers</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <Pressable style={styles.row} onPress={() => setSheet('provider')} accessibilityRole="button">
            <Ionicons name="git-network-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Provider</Text>
            <Text style={styles.rowValue}>{provider.name}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable
            style={styles.row}
            onPress={() => {
              setEndpoint(state.settings.baseUrl);
              setSheet('endpoint');
            }}
            accessibilityRole="button"
          >
            <Ionicons name="link-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Endpoint</Text>
            <Text style={styles.rowValue} numberOfLines={2}>
              {state.settings.baseUrl.replace(/^https?:\/\//, '')}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('model')} accessibilityRole="button">
            <Ionicons name="cube-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Model</Text>
            <Text style={styles.rowValue} numberOfLines={2}>
              {state.settings.model}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('params')} accessibilityRole="button">
            <Ionicons name="options-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Parameters</Text>
            <Text style={styles.rowValue}>
              temp {state.settings.temperature.toFixed(1)} · {state.settings.maxTokens} tok
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="pulse-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Effective</Text>
            <Text style={styles.rowValue} numberOfLines={3}>
              {requestProfileLine(state.settings)}
            </Text>
          </View>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('keys')} accessibilityRole="button">
            <Ionicons name="key-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>API keys</Text>
            <Text style={styles.rowValue}>{keyCount ? `${keyCount} set` : 'None set'}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </View>

        <SectionLabel>Agent models</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          {agents.map((agent, index) => (
            <View key={agent.id}>
              {index > 0 ? <Divider /> : null}
              <Pressable
                style={styles.row}
                onPress={() => {
                  setAgentForModel(agent.id);
                  setSheet('agent-model');
                }}
                accessibilityRole="button"
                accessibilityLabel={`Model for ${agent.name}`}
              >
                <Avatar agent={agent} size={28} />
                <Text style={styles.rowLabel}>{agent.name}</Text>
                <Text style={styles.rowValue} numberOfLines={2}>
                  {state.settings.agentModels[agent.id] ?? state.settings.model}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </View>

        <SectionLabel>Tool servers (MCP)</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <Pressable style={styles.row} onPress={() => setSheet('mcp')} accessibilityRole="button">
            <Ionicons name="server-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Connected tool servers</Text>
            <Text style={styles.rowValue}>
              {(state.mcpServers ?? []).length
                ? `${(state.mcpServers ?? []).length} connected`
                : 'None yet'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Text style={{ fontSize: 12, color: colors.muted, paddingVertical: 8, lineHeight: 17 }}>
            Senku connects tool servers (one per job: search, email, files…) from chat. Tokens live only here, in the device secure store — never in chat.
          </Text>
        </View>

        <SectionLabel>Automation</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <Pressable style={styles.row} onPress={() => navigation.navigate('Jobs')} accessibilityRole="button">
            <Ionicons name="alarm-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Reminders and daily jobs</Text>
            <Text style={styles.rowValue}>
              {(state.reminders ?? []).length + (state.scheduledJobs ?? []).length
                ? `${(state.reminders ?? []).length + (state.scheduledJobs ?? []).length} scheduled`
                : 'None yet'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('audit')} accessibilityRole="button">
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Permission audit</Text>
            <Text style={styles.rowValue}>
              {(state.auditLog ?? []).length ? `${(state.auditLog ?? []).length} changes` : 'None yet'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Text style={{ fontSize: 12, color: colors.muted, paddingVertical: 8, lineHeight: 17 }}>
            See, pause, edit or delete what agents scheduled. Review MCP grant changes and agent updates.
          </Text>
        </View>

        <SectionLabel>Preferences</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <Pressable style={styles.row} onPress={() => setSheet('default')} accessibilityRole="button">
            <Ionicons name="person-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Default agent</Text>
            <Text style={styles.rowValue}>
              {state.agents.find((agent) => agent.id === state.settings.defaultAgent)?.name ?? 'Builder'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <View style={{ paddingVertical: 12, gap: 8 }}>
            <Text style={styles.rowLabel}>Response length</Text>
            <Segmented
              label="Response length"
              options={['Short', 'Balanced', 'Detailed']}
              value={state.settings.length}
              onChange={(value) => setSetting('length', value)}
            />
          </View>
          <Divider />
          <View style={{ paddingVertical: 12, gap: 8 }}>
            <Text style={styles.rowLabel}>Appearance</Text>
            <Segmented
              label="Appearance"
              options={['system', 'light', 'dark']}
              value={mode}
              onChange={(value) => {
                setMode(value);
                setSetting('theme', value);
              }}
            />
          </View>
          <Divider />
          <View style={{ paddingVertical: 12, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.rowLabel}>Energy</Text>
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
                    accessibilityLabel={`Energy ${ENERGY[hue].name}`}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setSetting('energy', hue);
                      haptic('select');
                    }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      padding: 2,
                      borderWidth: 2,
                      borderColor: active ? colors.text : 'transparent',
                    }}
                  >
                    <View style={{ flex: 1, borderRadius: 10, backgroundColor: ENERGY[hue].color }} />
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="watch-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Device mode</Text>
            <Switch
              label="Device mode"
              color={energy}
              value={state.settings.deviceMode ?? false}
              onChange={(value) => setSetting('deviceMode', value)}
            />
          </View>
          <Divider />
          <View style={styles.row}>
            <Ionicons name="flash-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Omni effects</Text>
            <Switch
              label="Omni effects"
              color={energy}
              value={state.settings.omniEffects ?? true}
              onChange={(value) => setSetting('omniEffects', value)}
            />
          </View>
        </View>

        <SectionLabel>Backup & diagnostics</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <Pressable style={styles.row} onPress={() => void shareBackup(false)} accessibilityRole="button">
            <Ionicons name="cloud-upload-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Export backup</Text>
            <Text style={styles.rowValue}>Share JSON file</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => void shareBackup(true)} accessibilityRole="button">
            <Ionicons name="eye-off-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Export redacted backup</Text>
            <Text style={styles.rowValue}>No personal text</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => void pickImport()} accessibilityRole="button">
            <Ionicons name="cloud-download-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Import backup</Text>
            <Text style={styles.rowValue}>Replace current data</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => void shareDiagnostics()} accessibilityRole="button">
            <Ionicons name="pulse-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Share diagnostics</Text>
            <Text style={styles.rowValue}>Counts and errors</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Text style={{ fontSize: 12, color: colors.muted, paddingVertical: 8, lineHeight: 17 }}>
            Backups hold chats, agents, settings and workspace text. API keys, tool tokens, chat photos
            and downloaded file bytes stay on this phone.
          </Text>
        </View>

        <SectionLabel>About</SectionLabel>
        <View style={[styles.panel, { backgroundColor: colors.soft }]}>
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Version</Text>
            <Text style={styles.rowValue}>1.0 · native</Text>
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
        </View>

        <Text style={{ fontSize: 11, color: colors.muted, lineHeight: 17, marginTop: space.md }}>
          Chat requests go directly from this phone to the provider you choose. There is no SMAR server in
          between. API keys are kept in the device secure store.
        </Text>
      </ScrollView>

      <Sheet visible={sheet === 'audit'} onClose={() => setSheet(null)} title="Permission audit" scroll>
        <Text style={styles.sheetCopy}>
          MCP access changes and agent updates made by agents, newest first. Kept on this phone only.
        </Text>
        {(state.auditLog ?? []).length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
            No changes recorded yet.
          </Text>
        ) : (
          [...(state.auditLog ?? [])].reverse().map((entry, index) => (
            <View
              key={entry.id}
              style={{
                paddingVertical: 10,
                borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: colors.line,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                {AUDIT_LABEL[entry.action] ?? entry.action}
              </Text>
              <Text style={{ fontSize: 12, color: colors.text2, marginTop: 2, lineHeight: 17 }}>
                {entry.summary}
              </Text>
              <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>
                {new Date(entry.at).toLocaleString()} · {entry.actorName}
              </Text>
            </View>
          ))
        )}
      </Sheet>

      <Sheet visible={sheet === 'provider'} onClose={() => setSheet(null)} title="Provider">
        <Text style={styles.sheetCopy}>Which OpenAI-compatible endpoint agents talk to.</Text>
        {PROVIDERS.map((item, index) => {
          const active = item.id === state.settings.provider;
          return (
            <Pressable
              key={item.id}
              onPress={() => changeProvider(item.id)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingVertical: 12,
                borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: colors.line,
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
            >
              <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={17} color={active ? colors.accent : colors.muted} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, color: colors.text, fontWeight: active ? '600' : '400' }}>{item.name}</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>{item.models[0] ?? 'Set a model id'}</Text>
              </View>
              {apiKeys[item.id] ? <Text style={{ fontSize: 11, color: colors.success }}>key set</Text> : null}
            </Pressable>
          );
        })}
      </Sheet>

      <Sheet visible={sheet === 'model'} onClose={() => setSheet(null)} title="Model">
        <Text style={styles.sheetCopy}>Used by new conversations and agents without an override.</Text>
        <ScrollView style={{ maxHeight: 360 }}>
          {models.map((model) => {
            const active = model === state.settings.model;
            return (
              <Pressable
                key={model}
                onPress={() => changeModel(model)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 }}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
              >
                <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={17} color={active ? colors.accent : colors.muted} />
                <Text style={{ fontSize: 14, color: colors.text }}>{model}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Button label="Add a custom model id" icon="add" onPress={() => setSheet('custom-model')} style={{ marginTop: space.sm }} />
        <Button
          label="Model documentation"
          variant="ghost"
          icon="open-outline"
          onPress={() => {
            if (provider.docsUrl) void Linking.openURL(provider.docsUrl);
          }}
          style={{ marginTop: 4 }}
        />
      </Sheet>

      <Sheet
        visible={sheet === 'custom-model'}
        onClose={() => setSheet('model')}
        title="Custom model"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Back" onPress={() => setSheet('model')} style={{ flex: 1 }} />
            <Button label="Use model" variant="primary" onPress={addCustomModel} style={{ flex: 1 }} />
          </View>
        }
      >
        <Text style={styles.sheetCopy}>
          Paste the exact model id from the provider. This is how future NVIDIA models are added without an app update.
        </Text>
        <TextInput
          value={customModel}
          onChangeText={setCustomModel}
          placeholder="e.g. nvidia/new-model-id"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
      </Sheet>

      <Sheet
        visible={sheet === 'endpoint'}
        onClose={() => setSheet(null)}
        title="Endpoint"
        footer={
          <Button
            label="Save endpoint"
            variant="primary"
            onPress={() => {
              const value = endpoint.trim().replace(/\/+$/, '');
              if (!/^https?:\/\//.test(value)) {
                showToast('Endpoint must start with http:// or https://');
                return;
              }
              setSetting('baseUrl', value);
              setSheet(null);
              showToast('Endpoint updated');
            }}
          />
        }
      >
        <Text style={styles.sheetCopy}>
          Must expose an OpenAI-compatible `/chat/completions`. For Ollama on a computer, use its LAN address.
        </Text>
        <TextInput
          value={endpoint}
          onChangeText={setEndpoint}
          placeholder="https://integrate.api.nvidia.com/v1"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
        />
      </Sheet>

      <Sheet visible={sheet === 'params'} onClose={() => setSheet(null)} title="Parameters">
        <Text style={styles.sheetCopy}>Defaults for every request. Per-agent models override the model only.</Text>
        {(Object.keys(PARAM_META) as ParamKey[]).map((key) => {
          const meta = PARAM_META[key];
          const value = state.settings[key];
          return (
            <View key={key} style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
              <Text style={{ flex: 1, fontSize: 14, color: colors.text }}>{meta.label}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Pressable onPress={() => stepParam(key, -1)} accessibilityLabel={`Decrease ${meta.label}`} hitSlop={8}>
                  <Ionicons name="remove-circle-outline" size={24} color={colors.muted} />
                </Pressable>
                <Text style={{ fontSize: 14, color: colors.text, minWidth: 58, textAlign: 'center' }}>
                  {key === 'maxTokens' ? value : Number(value).toFixed(meta.decimals)}
                </Text>
                <Pressable onPress={() => stepParam(key, 1)} accessibilityLabel={`Increase ${meta.label}`} hitSlop={8}>
                  <Ionicons name="add-circle-outline" size={24} color={colors.muted} />
                </Pressable>
              </View>
            </View>
          );
        })}
      </Sheet>

      <Sheet visible={sheet === 'keys'} onClose={() => setSheet(null)} title="API keys">
        <Text style={styles.sheetCopy}>
          Stored in the device secure store and sent only to that provider. Keys are never included in chat text.
        </Text>
        {PROVIDERS.map((item, index) => (
          <Pressable
            key={item.id}
            onPress={() => openKey(item.id)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingVertical: 12,
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              borderTopColor: colors.line,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, color: colors.text }}>{item.name}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {apiKeys[item.id]
                  ? `Saved · ends in ${apiKeys[item.id]?.slice(-4)}`
                  : item.requiresKey
                    ? 'Not set'
                    : 'Not required'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        ))}
      </Sheet>

      <Sheet
        visible={sheet === 'key-edit'}
        onClose={() => setSheet('keys')}
        title={`${providerById(keyProvider).name} key`}
        footer={
          <View style={{ gap: space.sm }}>
            <Button
              label={testing ? 'Testing…' : 'Test connection'}
              icon="pulse-outline"
              onPress={() => void testKey()}
              disabled={testing}
            />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                label="Remove key"
                variant="danger"
                onPress={() => {
                  setApiKey(keyProvider, '');
                  setKeyDraft('');
                  setSheet('keys');
                }}
                style={{ flex: 1 }}
              />
              <Button label="Save key" variant="primary" onPress={saveKey} style={{ flex: 1 }} />
            </View>
          </View>
        }
      >
        <TextInput
          value={keyDraft}
          onChangeText={setKeyDraft}
          placeholder="Paste the API key"
          placeholderTextColor={colors.muted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="API key"
          style={styles.input}
        />
        {testError ? (
          <Text style={{ fontSize: 12, color: colors.accent, marginTop: 8, lineHeight: 17 }}>{testError}</Text>
        ) : (
          <Text style={{ fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 }}>
            Test sends one 8-token request using {pickModelForTest(keyProvider, state.settings.model)}.
          </Text>
        )}
      </Sheet>

      <Sheet visible={sheet === 'mcp'} onClose={() => setSheet(null)} title="Tool servers (MCP)">
        <Text style={styles.sheetCopy}>
          Remote tool servers Senku connected. One server per job. Tokens are stored in the device secure store and never shown to agents or included in chat.
        </Text>
        {(state.mcpServers ?? []).length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
            None connected yet. Ask Senku, for example: "Set up web search for my agents" — he will connect the Exa search server himself. Custom servers: give Senku the URL in chat (never a token).
          </Text>
        ) : (
          (state.mcpServers ?? []).map((cfg, index) => (
            <View key={cfg.id}>
              <Pressable
                onPress={() => {
                  setMcpEditId(cfg.id);
                  setMcpDraft(mcpSecrets[cfg.id] ?? '');
                  setSheet('mcp-edit');
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingVertical: 12,
                  borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: colors.line,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, color: colors.text }}>{cfg.name}</Text>
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {cfg.url.replace(/^https?:\/\//, '')} · {cfg.enabled ? 'on' : 'off'} · {cfg.tools.length} tool{cfg.tools.length === 1 ? '' : 's'}
                    {mcpSecrets[cfg.id] ? ' · token set' : ''}
                  </Text>
                  {cfg.lastError ? (
                    <Text style={{ fontSize: 12, color: colors.accent, marginTop: 3 }}>{cfg.lastError}</Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            </View>
          ))
        )}
      </Sheet>

      <Sheet
        visible={sheet === 'mcp-edit'}
        onClose={() => setSheet('mcp')}
        title="Tool server token"
        footer={
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                label="Remove token"
                variant="danger"
                onPress={() => {
                  setMcpSecret(mcpEditId, '');
                  setMcpDraft('');
                  setSheet('mcp');
                }}
                style={{ flex: 1 }}
              />
              <Button
                label="Save token"
                variant="primary"
                onPress={() => {
                  setMcpSecret(mcpEditId, mcpDraft);
                  setSheet('mcp');
                }}
                style={{ flex: 1 }}
              />
            </View>
            <Button
              label="Disconnect server"
              variant="ghost"
              onPress={() => {
                update((draft) => {
                  draft.mcpServers = (draft.mcpServers ?? []).filter((s) => s.id !== mcpEditId);
                });
                setMcpSecret(mcpEditId, '');
                setSheet('mcp');
                showToast('Server disconnected');
              }}
            />
          </View>
        }
      >
        <Text style={styles.sheetCopy}>
          Paste this server's API token/key if it needs one. Exa works keyless at a free rate limit; a key raises limits. Leave empty and save to clear. The token is stored only on this device and is never sent to the model or chat.
        </Text>
        <TextInput
          value={mcpDraft}
          onChangeText={setMcpDraft}
          placeholder="Paste the server token (optional for many servers)"
          placeholderTextColor={colors.muted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="MCP server token"
          style={styles.input}
        />
      </Sheet>

      <Sheet visible={sheet === 'default'} onClose={() => setSheet(null)} title="Default agent">
        <Text style={styles.sheetCopy}>Which agent a fresh launch should surface first.</Text>
        {agents.map((agent, index) => {
          const active = state.settings.defaultAgent === agent.id;
          return (
            <Pressable
              key={agent.id}
              onPress={() => {
                setSetting('defaultAgent', agent.id);
                setSheet(null);
                showToast('Default agent updated');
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
              <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={17} color={active ? colors.accent : colors.muted} />
            </Pressable>
          );
        })}
      </Sheet>

      <Sheet
        visible={sheet === 'agent-model'}
        onClose={() => setSheet(null)}
        title={`${state.agents.find((agent) => agent.id === agentForModel)?.name ?? 'Agent'} model`}
      >
        <Text style={styles.sheetCopy}>Override the default model for this agent only.</Text>
        <Pressable
          onPress={() => {
            update((draft) => {
              delete draft.settings.agentModels[agentForModel];
            });
            setSheet(null);
            showToast('Using the default model');
          }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 }}
        >
          <Ionicons
            name={state.settings.agentModels[agentForModel] ? 'radio-button-off' : 'radio-button-on'}
            size={17}
            color={state.settings.agentModels[agentForModel] ? colors.muted : colors.accent}
          />
          <Text style={{ fontSize: 14, color: colors.text }}>Use default ({state.settings.model})</Text>
        </Pressable>
        {models
          .filter((model) => model !== state.settings.model)
          .map((model) => {
          const active = state.settings.agentModels[agentForModel] === model;
          return (
            <Pressable
              key={model}
              onPress={() => {
                update((draft) => {
                  draft.settings.agentModels[agentForModel] = model;
                });
                setSheet(null);
                showToast('Agent model updated');
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}
            >
              <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={17} color={active ? colors.accent : colors.muted} />
              <Text style={{ fontSize: 14, color: colors.text }}>{model}</Text>
            </Pressable>
          );
        })}
      </Sheet>
    </View>
  );
}

function pickModelForTest(provider: ProviderId, current: string): string {
  const def = providerById(provider);
  if (def.models.includes(current)) return current;
  return def.models[0] ?? current;
}

function makeStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    header: { paddingHorizontal: space.md, paddingVertical: space.sm },
    panel: { borderRadius: radius, paddingHorizontal: space.md },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
    },
    rowLabel: { flex: 1, fontSize: 14, color: colors.text },
    rowValue: { fontSize: 13, color: colors.muted, maxWidth: 160 },
    sheetCopy: { fontSize: 13, color: colors.muted, lineHeight: 19, marginBottom: space.sm },
    input: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      borderRadius: radius,
      paddingHorizontal: 12,
      paddingVertical: 11,
      fontSize: 15,
      color: colors.text,
      marginTop: space.sm,
    },
  });
}

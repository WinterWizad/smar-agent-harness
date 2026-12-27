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
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { PROVIDERS, providerById } from '../lib/providers';
import { CAPABILITY_PRESETS, requestProfileLine } from '../lib/modelProfile';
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
import { clearWhiteboxTurns, formatWhiteboxBundle, readWhiteboxTurns } from '../lib/whiteboxTrace';
import { pingProvider } from '../services/llm';
import type { CapabilityPreset, McpServerConfig, ProviderId, ReasoningMode } from '../types';
import { Avatar, Button, Divider, IconButton, Panel, Segmented, Sheet, Switch } from '../components/ui';
import type { RootStackParamList } from '../navigation';

type AdvancedSheetKind =
  | 'ai'
  | 'provider'
  | 'model'
  | 'custom-model'
  | 'endpoint'
  | 'params'
  | 'keys'
  | 'key-edit'
  | 'agent-model'
  | 'mcp'
  | 'mcp-edit'
  | 'permissions'
  | 'storage'
  | 'device'
  | 'activity'
  | 'backup'
  | null;

const PARAM_META = {
  temperature: { label: 'Creativity', tech: 'Temperature', min: 0, max: 2, step: 0.1, decimals: 1 },
  topP: { label: 'Variety', tech: 'Top P', min: 0, max: 1, step: 0.05, decimals: 2 },
  maxTokens: { label: 'Longest answer', tech: 'Max tokens', min: 128, max: 32768, step: 128, decimals: 0 },
} as const;

type ParamKey = keyof typeof PARAM_META;

const AUDIT_LABEL: Record<string, string> = {
  'mcp-add': 'App or tool added',
  'mcp-access': 'App or tool access changed',
  'mcp-remove': 'App or tool removed',
  'agent-create': 'Helper created',
  'agent-update': 'Helper updated',
  'agent-delete': 'Helper deleted',
  'self-update': 'Helper updated itself',
};

const MCP_JOB_LABELS: Record<string, string> = {
  exa: 'Web search — exa',
  aisense: 'Time and dates — aisense',
  latlng: 'Places — latlng',
  'geo-mcp': 'Geo data — geo-mcp',
};

function mcpLabel(cfg: McpServerConfig): string {
  const key = (cfg.preset || cfg.id || '').toLowerCase();
  if (MCP_JOB_LABELS[key]) return MCP_JOB_LABELS[key];
  for (const [k, label] of Object.entries(MCP_JOB_LABELS)) {
    if (cfg.name.toLowerCase().includes(k) || cfg.url.toLowerCase().includes(k)) return label;
  }
  return cfg.preset ? `${cfg.name} — ${cfg.preset}` : cfg.name;
}

function isAuthError(err?: string): boolean {
  if (!err) return false;
  return /401|unauthori[sz]ed|auth|sign.?in|token/i.test(err);
}

function plainModelLabel(model: string): string {
  if (!model) return 'Default';
  const short = model.includes('/') ? model.split('/').pop() ?? model : model;
  return short
    .replace(/-instruct$/i, '')
    .replace(/-latest$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function mapSectionParam(section?: string): AdvancedSheetKind {
  switch (section) {
    case 'apps':
    case 'mcp':
      return 'mcp';
    case 'ai':
    case 'provider':
    case 'keys':
    case 'params':
      return 'ai';
    case 'permissions':
      return 'permissions';
    case 'storage':
      return 'storage';
    case 'device':
      return 'device';
    case 'activity':
    case 'audit':
      return 'activity';
    case 'backup':
      return 'backup';
    default:
      return null;
  }
}

export function AdvancedScreen() {
  const { state, apiKeys, mcpSecrets, setMcpSecret, update, setSetting, setApiKey, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Advanced'>>();
  const [sheet, setSheet] = useState<AdvancedSheetKind>(() => mapSectionParam(route.params?.section));
  const [keyProvider, setKeyProvider] = useState<ProviderId>('nvidia');
  const [keyDraft, setKeyDraft] = useState('');
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [agentForModel, setAgentForModel] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [mcpEditId, setMcpEditId] = useState('');
  const [mcpDraft, setMcpDraft] = useState('');
  const [mcpDetailsOpen, setMcpDetailsOpen] = useState<Record<string, boolean>>({});
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditDiscarded, setAuditDiscarded] = useState(0);
  const styles = makeStyles(colors);

  useEffect(() => {
    const mapped = mapSectionParam(route.params?.section);
    if (mapped) setSheet(mapped);
  }, [route.params?.section]);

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
  const helpers = state.agents.filter((agent) => agent.type === 'agent');
  const keyCount = PROVIDERS.filter((item) => Boolean(apiKeys[item.id])).length;
  const models = [...provider.models, ...state.settings.customModels.filter((m) => !provider.models.includes(m))];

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
    showToast(`${def.id === 'custom' ? 'Custom' : def.name} selected`);
  };

  const changeModel = (model: string) => {
    setSetting('model', model);
    setSheet('ai');
    showToast(`Model set to ${plainModelLabel(model)}`);
  };

  const addCustomModel = () => {
    const value = customModel.trim();
    if (!value) return;
    update((draft) => {
      if (!draft.settings.customModels.includes(value)) draft.settings.customModels.push(value);
      draft.settings.model = value;
    });
    setCustomModel('');
    setSheet('ai');
    showToast('Custom model selected');
  };

  const applyPreset = (presetId: Exclude<CapabilityPreset, 'custom'>) => {
    const preset = CAPABILITY_PRESETS[presetId];
    update((draft) => {
      draft.settings.capabilityPreset = preset.id;
      draft.settings.reasoningMode = preset.reasoningMode;
      draft.settings.maxTokens = preset.maxTokens;
      draft.settings.historyBudgetTokens = preset.historyBudgetTokens;
      draft.settings.maxToolRounds = preset.maxToolRounds;
    });
    showToast(`${preset.label} preset applied`);
  };

  const setReasoningMode = (mode: ReasoningMode) => {
    update((draft) => {
      draft.settings.reasoningMode = mode;
      draft.settings.capabilityPreset = 'custom';
    });
  };

  const setHistoryBudget = (tokens: number) => {
    update((draft) => {
      draft.settings.historyBudgetTokens = tokens;
      draft.settings.capabilityPreset = 'custom';
    });
  };

  const stepRounds = (direction: 1 | -1) => {
    const current = state.settings.maxToolRounds ?? 48;
    const next = Math.min(96, Math.max(16, current + direction * 8));
    update((draft) => {
      draft.settings.maxToolRounds = next;
      draft.settings.capabilityPreset = 'custom';
    });
  };

  const stepParam = (key: ParamKey, direction: 1 | -1) => {
    const meta = PARAM_META[key];
    const current = Number(state.settings[key]);
    const next = Math.min(meta.max, Math.max(meta.min, current + direction * meta.step));
    const rounded = Number(next.toFixed(meta.decimals));
    update((draft) => {
      draft.settings[key] = rounded;
      if (key === 'maxTokens') draft.settings.capabilityPreset = 'custom';
    });
  };

  const confirmClearDemo = () => {
    Alert.alert(
      'Clear demo data?',
      'This removes the sample helpers, files and chats. Your own helpers, files and chats stay.',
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
        `Computer access ${value ? 'enabled' : 'disabled'} for ${target.name}`,
      );
    });
    void recordShellAccess(appAuditLog(), {
      agentName,
      enabled: value,
      correlationId: uiCorrelation(),
    })
      .then(() => loadAudit())
      .catch(() => undefined);
    showToast(value ? 'Computer access enabled' : 'Computer access disabled');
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
      await Share.share({ title: 'SMAR device report', message: buildDiagnostics(state) });
    } catch {
      showToast('Could not open the share sheet');
    }
  };

  const exportWhiteboxTrace = async () => {
    try {
      const turns = await readWhiteboxTurns();
      const audit = await appAuditLog()
        .entries(100)
        .then((res) => res.entries)
        .catch(() => []);
      const bundle = formatWhiteboxBundle({
        turns,
        diagnostics: buildDiagnostics(state),
        auditEntries: audit,
      });
      if (bundle.length > MAX_SHARE_CHARS) {
        const permissions = await FileSystemLegacy.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!permissions.granted) return;
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
        const uri = await FileSystemLegacy.StorageAccessFramework.createFileAsync(
          permissions.directoryUri,
          `smar-whitebox-${stamp}.json`,
          'application/json',
        );
        await FileSystemLegacy.StorageAccessFramework.writeAsStringAsync(uri, bundle, {
          encoding: FileSystemLegacy.EncodingType.UTF8,
        });
        showToast(`Whitebox trace (${turns.length} turns) saved`);
        return;
      }
      await Share.share({
        title: `SMAR whitebox trace (${turns.length} turns)`,
        message: bundle,
      });
    } catch {
      showToast('Could not export whitebox trace');
    }
  };

  const clearWhiteboxTrace = async () => {
    await clearWhiteboxTurns().catch(() => undefined);
    showToast('Whitebox traces cleared');
  };

  const { importSnapshot } = useStore();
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
        `This replaces the chats, helpers, files and settings on this phone with the backup.${parsed.warning ? ` ${parsed.warning}` : ''} Keys and tokens stay on this phone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Restore',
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

  const shellCount = state.agents.filter((a) => a.terminalAccess === true).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Back to Settings"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={20} color={colors.text} />
          <Text style={{ fontSize: 15, color: colors.text, fontWeight: '500' }}>Settings</Text>
        </Pressable>
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text, marginTop: 4 }}>
          Advanced
        </Text>
        <Text style={{ fontSize: 13, color: colors.muted, marginTop: 4, lineHeight: 18 }}>
          Power tools and engine details. Everything here works as before.
        </Text>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <Panel flush style={{ marginTop: space.sm, paddingHorizontal: space.md }}>
          <Pressable style={styles.row} onPress={() => navigation.navigate('Terminal')} accessibilityRole="button">
            <Ionicons name="terminal-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Computer</Text>
            <Text style={styles.rowValue}>{state.settings.terminalEnabled ? 'On' : 'Hidden'}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => navigation.navigate('Browser')} accessibilityRole="button">
            <Ionicons name="globe-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Browser</Text>
            <Text style={styles.rowValue}>
              {state.settings.terminalBrowserAutomation ? 'Helper control on' : 'Manual'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('mcp')} accessibilityRole="button">
            <Ionicons name="apps-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Apps & tools</Text>
            <Text style={styles.rowValue}>
              {(state.mcpServers ?? []).length ? `${(state.mcpServers ?? []).length} connected` : 'None yet'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('ai')} accessibilityRole="button">
            <Ionicons name="git-network-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>AI connection</Text>
            <Text style={styles.rowValue} numberOfLines={1}>
              {provider.id === 'custom' ? 'Custom' : provider.name} · {plainModelLabel(state.settings.model)}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('permissions')} accessibilityRole="button">
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>What helpers may do</Text>
            <Text style={styles.rowValue}>{shellCount} with computer access</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('storage')} accessibilityRole="button">
            <Ionicons name="server-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Storage on this phone</Text>
            <Text style={styles.rowValue}>{state.settings.terminalStorageBudgetMB} MB limit</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('device')} accessibilityRole="button">
            <Ionicons name="hardware-chip-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Device & engine info</Text>
            <Text style={styles.rowValue}>Diagnostics & sync</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('activity')} accessibilityRole="button">
            <Ionicons name="list-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Activity & approvals</Text>
            <Text style={styles.rowValue}>
              {(state.auditLog ?? []).length ? `${(state.auditLog ?? []).length} changes` : 'No changes'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('backup')} accessibilityRole="button">
            <Ionicons name="cloud-upload-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Back up & restore</Text>
            <Text style={styles.rowValue}>Save or restore</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>
      </ScrollView>

      {/* AI connection */}
      <Sheet visible={sheet === 'ai'} onClose={() => setSheet(null)} title="AI connection" scroll>
        <Text style={styles.sheetCopy}>Which AI service your helpers use.</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          {PROVIDERS.map((item, index) => {
            const active = item.id === state.settings.provider;
            const hasKey = Boolean(apiKeys[item.id]);
            const statusText = active
              ? hasKey || !item.requiresKey
                ? 'Connected'
                : 'Add a key'
              : hasKey
                ? 'Key saved'
                : item.requiresKey
                  ? 'Not set up'
                  : 'Ready';
            const displayModel = active
              ? plainModelLabel(state.settings.model)
              : plainModelLabel(item.models[0] ?? 'Custom');
            return (
              <View key={item.id}>
                {index > 0 ? <Divider /> : null}
                <Pressable
                  style={styles.row}
                  onPress={() => changeProvider(item.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                >
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={18}
                    color={active ? colors.accent : colors.muted}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, color: colors.text, fontWeight: active ? '600' : '400' }}>
                      {item.id === 'custom' ? 'Custom' : item.name}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.muted }}>{displayModel}</Text>
                  </View>
                  <Text style={{ fontSize: 12, color: active && (hasKey || !item.requiresKey) ? colors.success : colors.muted }}>
                    {statusText}
                  </Text>
                </Pressable>
              </View>
            );
          })}
        </Panel>

        <Text style={styles.sectionTitle}>Connection details</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <Pressable style={styles.row} onPress={() => setSheet('model')} accessibilityRole="button">
            <Ionicons name="cube-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Model</Text>
            <Text style={styles.rowValue} numberOfLines={1}>
              {plainModelLabel(state.settings.model)}
            </Text>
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
            <Text style={styles.rowLabel}>Service address</Text>
            <Text style={styles.rowValue} numberOfLines={1}>
              {state.settings.baseUrl.replace(/^https?:\/\//, '')}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('params')} accessibilityRole="button">
            <Ionicons name="options-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Model settings</Text>
            <Text style={styles.rowValue}>
              {state.settings.temperature.toFixed(1)} · {state.settings.maxTokens} · {state.settings.reasoningMode ?? 'auto'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => setSheet('keys')} accessibilityRole="button">
            <Ionicons name="key-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Keys</Text>
            <Text style={styles.rowValue}>{keyCount ? `${keyCount} saved` : 'None saved'}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <Text style={styles.sectionTitle}>Capability preset & reasoning</Text>
        <Panel flush style={{ paddingHorizontal: space.md, paddingVertical: 12, marginBottom: space.md, gap: 10 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>Capability preset</Text>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              {state.settings.capabilityPreset === 'custom'
                ? 'Custom'
                : CAPABILITY_PRESETS[state.settings.capabilityPreset ?? 'balanced'].label}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['fast', 'balanced', 'deep'] as const).map((id) => {
              const active = state.settings.capabilityPreset === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => applyPreset(id)}
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: radius,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.line,
                    backgroundColor: active ? colors.badge : colors.soft,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: active ? colors.accent : colors.text }}>
                    {CAPABILITY_PRESETS[id].label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {state.settings.capabilityPreset === 'custom'
              ? 'Custom limits active (manual values preserved).'
              : CAPABILITY_PRESETS[state.settings.capabilityPreset ?? 'balanced'].description}
          </Text>
          <Divider />
          <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>Reasoning effort</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {(['off', 'auto', 'low', 'medium', 'high'] as const).map((mode) => {
              const active = (state.settings.reasoningMode ?? 'auto') === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => setReasoningMode(mode)}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    borderRadius: radius,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.line,
                    backgroundColor: active ? colors.badge : colors.soft,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: active ? colors.accent : colors.text }}>
                    {mode}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Panel>

        <Text style={styles.sectionTitle}>Helper models</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          {helpers.map((agent, index) => (
            <View key={agent.id}>
              {index > 0 ? <Divider /> : null}
              <Pressable
                style={styles.row}
                onPress={() => {
                  setAgentForModel(agent.id);
                  setSheet('agent-model');
                }}
                accessibilityRole="button"
              >
                <Avatar agent={agent} size={26} />
                <Text style={styles.rowLabel}>{agent.name}</Text>
                <Text style={styles.rowValue} numberOfLines={1}>
                  {plainModelLabel(state.settings.agentModels[agent.id] ?? state.settings.model)}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </Panel>

        <Text style={styles.sectionTitle}>Reply checks</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <View style={styles.row}>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Always verify replies</Text>
            <Switch
              label="Always verify replies"
              value={state.settings.alwaysVerifyResponses === true}
              onChange={(value) => {
                setSetting('alwaysVerifyResponses', value);
                showToast(value ? 'Always verify on' : 'Smart verification');
              }}
            />
          </View>
          <Divider />
          <View style={{ paddingVertical: 10, gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>
              Fast verifier model (optional)
            </Text>
            <TextInput
              value={state.settings.verifierModel ?? ''}
              onChangeText={(value) => setSetting('verifierModel', value)}
              placeholder="Leave blank to use utility or helper model"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.compactInput}
            />
          </View>
          <Divider />
          <View style={{ paddingVertical: 10, gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>
              Fast utility model (summaries & fallback)
            </Text>
            <TextInput
              value={state.settings.utilityModel ?? ''}
              onChangeText={(value) => setSetting('utilityModel', value)}
              placeholder="Optional non-reasoning model for compaction"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.compactInput}
            />
          </View>
        </Panel>
      </Sheet>

      {/* Model */}
      <Sheet visible={sheet === 'model'} onClose={() => setSheet('ai')} title="Model">
        <Text style={styles.sheetCopy}>Used for new chats and helpers without their own model.</Text>
        <ScrollView style={{ maxHeight: 340 }}>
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
                <Ionicons
                  name={active ? 'radio-button-on' : 'radio-button-off'}
                  size={17}
                  color={active ? colors.accent : colors.muted}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, color: colors.text }}>{plainModelLabel(model)}</Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>{model}</Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
        <Button label="Add a custom model" icon="add" onPress={() => setSheet('custom-model')} style={{ marginTop: space.sm }} />
        {provider.docsUrl ? (
          <Button
            label="Model documentation"
            variant="ghost"
            icon="open-outline"
            onPress={() => void Linking.openURL(provider.docsUrl)}
            style={{ marginTop: 4 }}
          />
        ) : null}
      </Sheet>

      {/* Custom model */}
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
          Paste the exact model name from your AI service so new models work without an app update.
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

      {/* Service address */}
      <Sheet
        visible={sheet === 'endpoint'}
        onClose={() => setSheet('ai')}
        title="Service address"
        footer={
          <Button
            label="Save address"
            variant="primary"
            onPress={() => {
              const value = endpoint.trim().replace(/\/+$/, '');
              if (!/^https?:\/\//.test(value)) {
                showToast('Address must start with http:// or https://');
                return;
              }
              setSetting('baseUrl', value);
              setSheet('ai');
              showToast('Service address updated');
            }}
          />
        }
      >
        <Text style={styles.sheetCopy}>
          Web address for your AI service. For Ollama on a computer, use its local network address.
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

      {/* Model settings */}
      <Sheet visible={sheet === 'params'} onClose={() => setSheet('ai')} title="Model settings" scroll>
        <Text style={styles.sheetCopy}>Used for every chat unless a helper has its own model.</Text>
        {(Object.keys(PARAM_META) as ParamKey[]).map((key) => {
          const meta = PARAM_META[key];
          const value = state.settings[key];
          return (
            <View key={key} style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, color: colors.text }}>{meta.label}</Text>
                <Text style={{ fontSize: 11, color: colors.muted }}>{meta.tech}</Text>
              </View>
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
        <View style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, color: colors.text }}>Max tool rounds</Text>
            <Text style={{ fontSize: 11, color: colors.muted }}>Loop ceiling per turn</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable onPress={() => stepRounds(-1)} accessibilityLabel="Decrease max tool rounds" hitSlop={8}>
              <Ionicons name="remove-circle-outline" size={24} color={colors.muted} />
            </Pressable>
            <Text style={{ fontSize: 14, color: colors.text, minWidth: 58, textAlign: 'center' }}>
              {state.settings.maxToolRounds ?? 48}
            </Text>
            <Pressable onPress={() => stepRounds(1)} accessibilityLabel="Increase max tool rounds" hitSlop={8}>
              <Ionicons name="add-circle-outline" size={24} color={colors.muted} />
            </Pressable>
          </View>
        </View>
        <View style={{ paddingVertical: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }}>
          <Text style={{ fontSize: 14, color: colors.text }}>History token budget</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[9000, 24000, 48000, 64000].map((budget) => {
              const active = (state.settings.historyBudgetTokens ?? 24000) === budget;
              return (
                <Pressable
                  key={budget}
                  onPress={() => setHistoryBudget(budget)}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    borderRadius: radius,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.line,
                    backgroundColor: active ? colors.badge : colors.soft,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: active ? colors.accent : colors.text }}>
                    {Math.round(budget / 1000)}k
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View style={{ paddingVertical: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }}>
          <Text style={{ fontSize: 14, color: colors.text }}>Custom context window (optional)</Text>
          <Text style={{ fontSize: 11, color: colors.muted }}>
            Tokens (leave 0/blank to use model profile)
          </Text>
          <TextInput
            value={state.settings.contextWindowOverride ? String(state.settings.contextWindowOverride) : ''}
            onChangeText={(raw) => {
              const num = Number(raw.replace(/[^\d]/g, ''));
              setSetting('contextWindowOverride', Number.isFinite(num) && num > 0 ? num : 0);
            }}
            placeholder="Auto from model profile"
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            style={styles.compactInput}
          />
        </View>
      </Sheet>

      {/* Keys */}
      <Sheet visible={sheet === 'keys'} onClose={() => setSheet('ai')} title="Keys">
        <Text style={styles.sheetCopy}>
          Stored safely on this phone. Keys are sent only to that service and are never put in chat text.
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
              <Text style={{ fontSize: 14, color: colors.text }}>{item.id === 'custom' ? 'Custom' : item.name}</Text>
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

      {/* Key edit */}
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
          placeholder="Paste the key"
          placeholderTextColor={colors.muted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="AI service key"
          style={styles.input}
        />
        {testError ? (
          <Text style={{ fontSize: 12, color: colors.accent, marginTop: 8, lineHeight: 17 }}>{testError}</Text>
        ) : (
          <Text style={{ fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 }}>
            Test sends one short request using {plainModelLabel(pickModelForTest(keyProvider, state.settings.model))}.
          </Text>
        )}
      </Sheet>

      {/* Helper model override */}
      <Sheet
        visible={sheet === 'agent-model'}
        onClose={() => setSheet('ai')}
        title={`${state.agents.find((agent) => agent.id === agentForModel)?.name ?? 'Helper'} model`}
      >
        <Text style={styles.sheetCopy}>Use a different model for this helper only.</Text>
        <Pressable
          onPress={() => {
            update((draft) => {
              delete draft.settings.agentModels[agentForModel];
            });
            setSheet('ai');
            showToast('Using the default model');
          }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 }}
        >
          <Ionicons
            name={state.settings.agentModels[agentForModel] ? 'radio-button-off' : 'radio-button-on'}
            size={17}
            color={state.settings.agentModels[agentForModel] ? colors.muted : colors.accent}
          />
          <Text style={{ fontSize: 14, color: colors.text }}>
            Use default ({plainModelLabel(state.settings.model)})
          </Text>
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
                  setSheet('ai');
                  showToast('Helper model updated');
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}
              >
                <Ionicons
                  name={active ? 'radio-button-on' : 'radio-button-off'}
                  size={17}
                  color={active ? colors.accent : colors.muted}
                />
                <Text style={{ fontSize: 14, color: colors.text }}>{plainModelLabel(model)}</Text>
              </Pressable>
            );
          })}
      </Sheet>

      {/* Apps & tools (MCP) */}
      <Sheet visible={sheet === 'mcp'} onClose={() => setSheet(null)} title="Apps & tools" scroll>
        <Text style={styles.sheetCopy}>
          Apps and tools Senku connected. Keys stay safely on this phone and are never shown in chat.
        </Text>
        {(state.mcpServers ?? []).length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19, marginBottom: space.md }}>
            No apps or tools connected yet. Ask Senku in chat, for example: "Set up web search" — it will connect the search tool for you.
          </Text>
        ) : (
          (state.mcpServers ?? []).map((cfg, index) => {
            const authNeeded = isAuthError(cfg.lastError);
            const showDetails = Boolean(mcpDetailsOpen[cfg.id]);
            return (
              <View
                key={cfg.id}
                style={{
                  paddingVertical: 12,
                  borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: colors.line,
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Pressable
                    style={{ flex: 1 }}
                    onPress={() => {
                      setMcpEditId(cfg.id);
                      setMcpDraft(mcpSecrets[cfg.id] ?? '');
                      setSheet('mcp-edit');
                    }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '500', color: colors.text }}>{mcpLabel(cfg)}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <View
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                          borderRadius: 999,
                          backgroundColor: colors.soft2,
                        }}
                      >
                        <Text style={{ fontSize: 11, color: colors.text2 }}>Tools: {cfg.tools.length}</Text>
                      </View>
                      {mcpSecrets[cfg.id] ? (
                        <Text style={{ fontSize: 11, color: colors.muted }}>Key saved</Text>
                      ) : null}
                    </View>
                  </Pressable>
                  <Switch
                    label={`Enable ${mcpLabel(cfg)}`}
                    value={cfg.enabled}
                    onChange={(value) => {
                      update((draft) => {
                        const target = (draft.mcpServers ?? []).find((s) => s.id === cfg.id);
                        if (target) target.enabled = value;
                      });
                    }}
                  />
                </View>

                {cfg.lastError ? (
                  <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <Text style={{ fontSize: 12, color: colors.accent, flex: 1 }}>
                        {authNeeded ? 'Sign-in needed' : 'Could not connect'}
                      </Text>
                      {authNeeded ? (
                        <Button
                          label="Sign in"
                          variant="primary"
                          onPress={() => {
                            setMcpEditId(cfg.id);
                            setMcpDraft(mcpSecrets[cfg.id] ?? '');
                            setSheet('mcp-edit');
                          }}
                          style={{ paddingVertical: 6, paddingHorizontal: 12 }}
                        />
                      ) : null}
                      <Pressable
                        onPress={() =>
                          setMcpDetailsOpen((prev) => ({ ...prev, [cfg.id]: !prev[cfg.id] }))
                        }
                        hitSlop={8}
                      >
                        <Text style={{ fontSize: 12, color: colors.muted }}>
                          {showDetails ? 'Hide details' : 'Details'}
                        </Text>
                      </Pressable>
                    </View>
                    {showDetails ? (
                      <Text style={{ fontSize: 11, color: colors.muted, lineHeight: 16 }}>
                        {cfg.lastError} ({cfg.url})
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </Sheet>

      {/* Apps & tools token edit */}
      <Sheet
        visible={sheet === 'mcp-edit'}
        onClose={() => setSheet('mcp')}
        title="App sign-in & key"
        footer={
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                label="Remove key"
                variant="danger"
                onPress={() => {
                  setMcpSecret(mcpEditId, '');
                  setMcpDraft('');
                  setSheet('mcp');
                }}
                style={{ flex: 1 }}
              />
              <Button
                label="Save key"
                variant="primary"
                onPress={() => {
                  setMcpSecret(mcpEditId, mcpDraft);
                  setSheet('mcp');
                }}
                style={{ flex: 1 }}
              />
            </View>
            <Button
              label="Remove app"
              variant="ghost"
              onPress={() => {
                update((draft) => {
                  draft.mcpServers = (draft.mcpServers ?? []).filter((s) => s.id !== mcpEditId);
                });
                setMcpSecret(mcpEditId, '');
                setSheet('mcp');
                showToast('App removed');
              }}
            />
          </View>
        }
      >
        <Text style={styles.sheetCopy}>
          Paste this app's key if it asks for one. Exa works without a key at a free limit; a key raises limits. Stored only on this phone.
        </Text>
        <TextInput
          value={mcpDraft}
          onChangeText={setMcpDraft}
          placeholder="Paste the app key (optional)"
          placeholderTextColor={colors.muted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="App token"
          style={styles.input}
        />
      </Sheet>

      {/* What helpers may do */}
      <Sheet visible={sheet === 'permissions'} onClose={() => setSheet(null)} title="What helpers may do" scroll>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <View style={styles.row}>
            <Ionicons name="arrow-up-circle-outline" size={18} color={colors.text2} />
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
        </Panel>

        <Text style={styles.sectionTitle}>Computer access per helper</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.sm }}>
          {state.agents.map((item, index) => (
            <View key={item.id}>
              {index > 0 ? <Divider /> : null}
              <View style={styles.row}>
                <Avatar agent={item} size={24} />
                <Text style={styles.rowLabel}>{item.name}</Text>
                <Switch
                  label={`Computer access for ${item.name}`}
                  value={item.terminalAccess === true}
                  onChange={(value) => setAgentShell(item.id, value)}
                />
              </View>
            </View>
          ))}
        </Panel>
        <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17, marginBottom: space.md }}>
          Senku starts with computer access; every other helper is opt-in. Changes are recorded in Activity & approvals.
        </Text>
      </Sheet>

      {/* Storage on this phone */}
      <Sheet visible={sheet === 'storage'} onClose={() => setSheet(null)} title="Storage on this phone" scroll>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <StoragePanel client={terminalClient} />
          <Divider />
          <View style={styles.row}>
            <Ionicons name="server-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Space for the computer</Text>
            <Text style={styles.rowValue}>{state.settings.terminalStorageBudgetMB} MB</Text>
            <IconButton
              icon="remove-circle-outline"
              label="Lower storage limit"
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
              label="Raise storage limit"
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
          <Text style={{ fontSize: 12, color: colors.muted, paddingBottom: 10, lineHeight: 17 }}>
            Soft limit for the on-device computer. Installs pause before the phone runs out of space; it never deletes your files.
          </Text>
          {hasDemoData(state) ? (
            <>
              <Divider />
              <Pressable style={styles.row} onPress={confirmClearDemo} accessibilityRole="button">
                <Ionicons name="sparkles-outline" size={18} color={colors.text2} />
                <Text style={styles.rowLabel}>Clear demo data</Text>
                <Text style={styles.rowValue}>Sample helpers & files</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            </>
          ) : null}
        </Panel>
      </Sheet>

      {/* Device & engine info */}
      <Sheet visible={sheet === 'device'} onClose={() => setSheet(null)} title="Device & engine info" scroll>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <View style={styles.row}>
            <Ionicons name="pulse-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Effective</Text>
            <Text style={styles.rowValue} numberOfLines={3}>
              {requestProfileLine(state.settings)}
            </Text>
          </View>
          <Divider />
          <DiagnosticsPanel client={terminalClient} />
          <Divider />
          <SettingsSyncPanel client={terminalClient} local={state.settings} onNotice={showToast} />
          <Divider />
          <ReleaseStatusPanel runtime={getTerminalRuntime()} />
        </Panel>

        <Text style={styles.sectionTitle}>Whitebox testing</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <View style={styles.row}>
            <Ionicons name="bug-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Whitebox trace recording</Text>
            <Switch
              label="Whitebox trace recording"
              value={state.settings.whiteboxTraceEnabled === true}
              onChange={(value) => {
                setSetting('whiteboxTraceEnabled', value);
                showToast(value ? 'Whitebox trace recording enabled' : 'Whitebox trace recording disabled');
              }}
            />
          </View>
          <Divider />
          <Pressable style={styles.row} onPress={exportWhiteboxTrace} accessibilityRole="button">
            <Ionicons name="download-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Export whitebox trace</Text>
            <Text style={styles.rowValue}>Prompts, reasoning, tools</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={clearWhiteboxTrace} accessibilityRole="button">
            <Ionicons name="trash-outline" size={18} color={colors.accent} />
            <Text style={[styles.rowLabel, { color: colors.accent }]}>Clear whitebox traces</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>

        <Text style={styles.sectionTitle}>Computer & browser engine</Text>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <View style={styles.row}>
            <Ionicons name="terminal-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>On-device computer</Text>
            <Switch
              label="On-device computer"
              value={state.settings.terminalEnabled}
              onChange={(value) => {
                setSetting('terminalEnabled', value);
                showToast(value ? 'Computer enabled' : 'Computer hidden');
              }}
            />
          </View>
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
            <Text style={styles.rowLabel}>Computer sessions</Text>
            <Text style={styles.rowValue}>{state.settings.terminalMaxSessions}</Text>
          </View>
          <View style={{ paddingBottom: 12 }}>
            <Segmented
              options={['1', '2', '3', '4']}
              value={String(state.settings.terminalMaxSessions)}
              onChange={(value) => setSetting('terminalMaxSessions', Number(value))}
              label="Concurrent computer sessions"
            />
          </View>
        </Panel>
      </Sheet>

      {/* Activity & approvals */}
      <Sheet visible={sheet === 'activity'} onClose={() => setSheet(null)} title="Activity & approvals" scroll>
        {terminalClient ? (
          <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
            <ApprovalPanel client={terminalClient} title="Approvals" filterable onNotice={showToast} />
          </Panel>
        ) : null}

        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <AuditLogPanel entries={auditEntries} discarded={auditDiscarded} />
        </Panel>

        <Text style={styles.sectionTitle}>Permission changes</Text>
        <Text style={styles.sheetCopy}>
          App access changes and helper updates, newest first. Kept on this phone only.
        </Text>
        {(state.auditLog ?? []).length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19, marginBottom: space.md }}>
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

      {/* Back up & restore */}
      <Sheet visible={sheet === 'backup'} onClose={() => setSheet(null)} title="Back up & restore">
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.sm }}>
          <Pressable style={styles.row} onPress={() => void shareBackup(false)} accessibilityRole="button">
            <Ionicons name="cloud-upload-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Back up</Text>
            <Text style={styles.rowValue}>Save a file</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => void shareBackup(true)} accessibilityRole="button">
            <Ionicons name="eye-off-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Back up without personal text</Text>
            <Text style={styles.rowValue}>Redacted</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => void pickImport()} accessibilityRole="button">
            <Ionicons name="cloud-download-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Restore</Text>
            <Text style={styles.rowValue}>Replace current data</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
          <Divider />
          <Pressable style={styles.row} onPress={() => void shareDiagnostics()} accessibilityRole="button">
            <Ionicons name="pulse-outline" size={18} color={colors.text2} />
            <Text style={styles.rowLabel}>Send device report</Text>
            <Text style={styles.rowValue}>Counts and errors</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        </Panel>
        <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17 }}>
          Backups hold chats, helpers, settings and files text. Keys, tokens, chat photos and downloaded files stay on this phone.
        </Text>
      </Sheet>
    </View>
  );
}

export default AdvancedScreen;

function pickModelForTest(provider: ProviderId, current: string): string {
  const def = providerById(provider);
  if (def.models.includes(current)) return current;
  return def.models[0] ?? current;
}

function makeStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    header: { paddingHorizontal: space.md, paddingVertical: space.sm },
    backBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      minHeight: 44,
      alignSelf: 'flex-start',
      marginLeft: -4,
      paddingRight: 8,
    },
    sectionTitle: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: '600',
      marginTop: space.sm,
      marginBottom: space.xs,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 48,
      paddingVertical: 12,
    },
    rowLabel: { flex: 1, fontSize: 14, color: colors.text },
    rowValue: { fontSize: 13, color: colors.muted, maxWidth: 165 },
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
    compactInput: {
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      fontSize: 13,
      color: colors.text,
      backgroundColor: colors.canvas,
    },
  });
}

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState as NativeAppState } from 'react-native';
import type { AppState, Message, ProviderId, Settings } from '../types';
import { createSeedState, SNAPSHOT_VERSION } from '../data/seed';
import { setSoundEnabled } from '../services/sound';
import { cancelAllReminders, rescheduleReminders } from '../services/notifications';
import { clearWorkspaceFiles } from '../services/tools';
import { registerScheduler } from '../services/scheduler';
import { clearChatPhotos } from '../lib/photoStore';
import { collectReferencedVisualIds, finalizeStaleStreamingMessages, normalizeVisualSettings, shouldRunVisualGc } from '../visual/parts';

function runVisualGc(messages: AppState['messages']): void {
  const ids = collectReferencedVisualIds(messages);
  const isWeb = typeof window !== 'undefined' && typeof document !== 'undefined';
  const loader = isWeb ? import('../visual/visualStore.web') : import('../visual/visualStore.native');
  loader
    .then((m) => (m as any).visualStore?.gc?.(ids))
    .catch(() => {});
}
import { sanitizeMessageCards } from '../lib/cards';
import { normalizeAvatarSvg } from '../lib/avatarSvg';
import { normalizeCapabilitySettings } from '../lib/modelProfile';
import { normalizeRuns } from '../services/agentRun';
import { pruneOrphanedAgentFiles, pruneTempFiles } from '../lib/actions';
import { defaultTerminalAccess, normalizeTerminalSettings } from '../lib/terminalState';
import {
  ApiKeyMap,
  McpSecretMap,
  clearApiKeys,
  clearMcpSecrets,
  clearSnapshot,
  loadApiKeys,
  loadMcpSecrets,
  loadSnapshot,
  saveApiKeys,
  saveMcpSecrets,
  saveSnapshot,
} from '../lib/persistence';

interface StoreValue {
  state: AppState;
  ready: boolean;
  apiKeys: ApiKeyMap;
  mcpSecrets: McpSecretMap;
  setMcpSecret: (serverId: string, secret: string) => void;
  toastMessage: string | null;
  update: (recipe: (draft: AppState) => void) => void;
  /** Targeted message patch: avoids cloning the whole state per streamed token. */
  patchMessage: (agentId: string, messageId: string, patch: (message: Message) => void) => void;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  setApiKey: (provider: ProviderId, key: string) => void;
  showToast: (message: string) => void;
  resetAll: () => Promise<void>;
  /** Replaces all data with a validated backup and reschedules its reminders. */
  importSnapshot: (incoming: AppState) => Promise<void>;
}

const StoreContext = createContext<StoreValue | null>(null);

function clone(state: AppState): AppState {
  return JSON.parse(JSON.stringify(state)) as AppState;
}

/** Older snapshots may predate fields; fill them in without discarding data. */
export function normalize(state: AppState): AppState {
  const seed = createSeedState();
  const fromVersion = state.version ?? 1;
  // Snapshots from before capability presets existed kept manual limits
  // (e.g. maxTokens 8192). Label them Custom instead of claiming Balanced.
  const legacyCapability = typeof state.settings?.capabilityPreset !== 'string';
  const normalized: AppState = {
    ...seed,
    ...state,
    // A migrated snapshot is rewritten at the current version, otherwise the
    // same migration would run on every boot.
    version: SNAPSHOT_VERSION,
    settings: {
      ...normalizeTerminalSettings({ ...seed.settings, ...state.settings }),
      ...normalizeCapabilitySettings({ ...seed.settings, ...state.settings }),
      ...(legacyCapability ? { capabilityPreset: 'custom' as const } : {}),
      visualReplies: normalizeVisualSettings(state.settings),
    },
    dismissedCards: state.dismissedCards ?? [],
    mcpServers: state.mcpServers ?? [],
    scheduledJobs: state.scheduledJobs ?? [],
    reminders: state.reminders ?? [],
    auditLog: state.auditLog ?? [],
    runs: normalizeRuns(state.runs),
    agents: state.agents.map((agent) => ({
      ...agent,
      // Senku (the builder) is a general agent that runs tools, so it needs
      // full workspace access. Seed-era snapshots say "Agent Builder" with
      // the old pixel-art portrait; migrate that identity so existing
      // installs pick up the name and mascot. The portrait fix is NOT gated
      // on the name: a snapshot can already say "Senku" (renamed by an
      // earlier normalize pass) while still carrying the builder portrait
      // key, because that earlier pass only swapped the portrait when the
      // name still said "Agent Builder" — once renamed, the old portrait
      // was stuck forever (the pixel-art builder showing on the test phone,
      // DEVICE-QA row 15). Any pre-Senku builder portrait now maps to
      // Senku's, whatever the current name is.
      ...(agent.id === 'builder'
        ? {
            ...(agent.name === 'Agent Builder' ? { name: 'Senku' } : {}),
            portrait:
              !agent.portrait ||
              agent.portrait === 'portrait-builder.png' ||
              agent.portrait === 'portrait-builder.jpg'
                ? 'portrait-senku.jpg'
                : agent.portrait,
            tone: agent.tone ?? 'Scientist — direct, curious, explains the why',
          }
        : {}),
      memoryMode: agent.id === 'builder' ? 'workspace' : agent.memoryMode ?? 'workspace',
      mode: agent.id === 'builder' ? (agent.mode ?? 'auto') : agent.mode,
      autoApprove: agent.id === 'builder' ? (agent.autoApprove ?? true) : agent.autoApprove,
      canManageAgents: agent.id === 'builder' ? (agent.canManageAgents ?? true) : agent.canManageAgents,
      terminalAccess: agent.terminalAccess ?? defaultTerminalAccess(agent.id),
      avatarSvg: normalizeAvatarSvg(agent.avatarSvg),
      memory: agent.memory ?? 0,
      unread: agent.unread ?? 0,
    })),
    files: state.files.map((file) => {
      let path = file.path ?? file.name;
      // One-time folder migration: files owned by an agent move into that
      // agent's folder (fashion/style-profile.md). Root-level shared
      // documents (profile.md, pantry.md) stay at the root.
      const owner = state.agents.find((agent) => agent.id === file.agent);
      if (owner && owner.id !== 'builder' && path && !path.includes('/')) {
        path = `${owner.id}/${path}`;
      }
      return {
        ...file,
        path,
        name: file.name ?? path.split('/').pop() ?? '',
        notes: file.notes ?? '',
        rows: file.rows ?? [],
      };
    }),
    sessions: state.sessions ?? {},
    activeSessions: state.activeSessions ?? {},
  };

  // Snapshots saved before v3 have no demo flags on seed items. Mark the
  // known seed ids once so the demo banner and clear action work for
  // existing installs too. Real user items have other ids and stay unmarked.
  if (fromVersion < 3) {
    const demoAgents = new Set(['fashion', 'trip', 'fitness']);
    const demoFiles = new Set(['style-profile', 'measurements', 'wardrobe', 'profile', 'trip-notes', 'pantry']);
    const demoSessions = new Set(['sess-builder-1', 'sess-fashion-1', 'sess-trip-1', 'sess-fitness-1']);
    const demoMessages = new Set(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 't1', 't2', 't3', 'g1', 'g2', 'g3']);
    normalized.agents.forEach((agent) => {
      if (demoAgents.has(agent.id)) agent.demo = true;
    });
    normalized.files.forEach((file) => {
      if (demoFiles.has(file.id)) file.demo = true;
    });
    Object.values(normalized.sessions).forEach((list) => {
      (list ?? []).forEach((session) => {
        if (demoSessions.has(session.id)) session.demo = true;
      });
    });
    Object.values(normalized.messages).forEach((list) => {
      (list ?? []).forEach((message) => {
        if (demoMessages.has(message.id)) message.demo = true;
      });
    });
  }

  normalized.agents.forEach((agent) => {    if (!normalized.sessions[agent.id]?.length) {
      const session = {
        id: `sess-${agent.id}-1`,
        title: 'Original session',
        createdAt: agent.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      normalized.sessions[agent.id] = [session];
      normalized.activeSessions[agent.id] = session.id;
    }
    if (!normalized.activeSessions[agent.id]) {
      normalized.activeSessions[agent.id] = normalized.sessions[agent.id][0].id;
    }
    const active = normalized.activeSessions[agent.id];
    (normalized.messages[agent.id] ?? []).forEach((message) => {
      if (!message.sessionId) message.sessionId = active;
    });
  });

  // Prune expired (>24h) temp tool logs and any orphaned agent folders.
  pruneTempFiles(normalized);
  pruneOrphanedAgentFiles(normalized);

  // Finalize any in-progress streaming/Thinking placeholder left behind by a force-stop/crash.
  finalizeStaleStreamingMessages(normalized.messages);
  // Cards written by older versions (or restored from an old backup) may miss
  // fields the card views read; fill them before the chat ever renders.
  sanitizeMessageCards(normalized.messages);

  Object.values(normalized.messages).forEach((list) => {
    (list ?? []).forEach((message) => {
      if (message.card?.type === 'draft') {
        message.card.draft.avatarSvg = normalizeAvatarSvg(message.card.draft.avatarSvg);
      } else if (message.card?.type === 'memory' && message.card.agentPatch) {
        message.card.agentPatch.avatarSvg = normalizeAvatarSvg(message.card.agentPatch.avatarSvg);
      }
    });
  });

  // A crash mid-stream can persist an empty agent bubble; after reload it
  // would render as an endless "Thinking" spinner.
  Object.keys(normalized.messages).forEach((agentId) => {
    normalized.messages[agentId] = (normalized.messages[agentId] ?? []).filter(
      (message) =>
        message.kind !== 'text' ||
        (message.text ?? '').trim() ||
        message.attachments?.length ||
        (message.parts ?? []).some((part) => part.type === 'visual'),
    );
  });

  return normalized;
}

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>(() => createSeedState());
  const [ready, setReady] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeyMap>({});
  const [mcpSecrets, setMcpSecrets] = useState<McpSecretMap>({});
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [snapshot, keys, mcpSecs] = await Promise.all([loadSnapshot(), loadApiKeys(), loadMcpSecrets()]);
      if (cancelled) return;
      if (snapshot) {
        const next = normalize(snapshot);
        setState(next);
        runVisualGc(next.messages);
      }
      setApiKeys(keys);
      setMcpSecrets(mcpSecs);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the sound module's gate in sync with the persisted setting
  // (covers boot load, toggle changes, and reset-to-seed). Mute all sounds
  // wins over every other sound switch.
  useEffect(() => {
    setSoundEnabled((state.settings.soundEnabled ?? true) && !(state.settings.muteAll ?? false));
  }, [state.settings.soundEnabled, state.settings.muteAll]);

  // Hand the daily-jobs worker to the OS once the state is loaded.
  useEffect(() => {
    if (!ready) return;
    void registerScheduler();
  }, [ready]);

  // Debounced write-through. Also flushes when the app leaves the foreground.
  useEffect(() => {
    if (!ready) return undefined;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void saveSnapshot(state).then((ok) => {
        if (ok) return;
        // Never fail silently: a full disk means the next kill loses data.
        setToastMessage('Storage full: recent changes may not be saved');
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToastMessage(null), 2600);
      });
    }, 350);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [state, ready]);

  useEffect(() => {
    const subscription = NativeAppState.addEventListener('change', (next) => {
      if (!ready) return;
      if (next !== 'active') {
        void saveSnapshot(state);
        return;
      }
      setState((previous) => {
        const nextState = clone(previous);
        if (pruneTempFiles(nextState).length > 0) return nextState;
        return previous;
      });
    });
    return () => subscription.remove();
  }, [state, ready]);

  const update = useCallback<StoreValue['update']>((recipe) => {
    setState((previous) => {
      const next = clone(previous);
      recipe(next);
      if (shouldRunVisualGc(previous.messages, next.messages)) {
        runVisualGc(next.messages);
      }
      return next;
    });
  }, []);

  // Streaming updates only touch one message. The generic `update` clones the
  // whole state (attachments included) on every token, which janks the phone.
  const patchMessage = useCallback<StoreValue['patchMessage']>(
    (agentId, messageId, patch) => {
      setState((previous) => {
        const list = previous.messages[agentId];
        if (!list) return previous;
        const index = list.findIndex((message) => message.id === messageId);
        if (index < 0) return previous;
        const current = list[index];
        const nextMessage = { ...current };
        patch(nextMessage);
        if (
          nextMessage.text === current.text &&
          nextMessage.kind === current.kind &&
          nextMessage.status === current.status &&
          nextMessage.error === current.error &&
          nextMessage.card === current.card &&
          nextMessage.attachments === current.attachments
        ) {
          return previous;
        }
        const nextList = list.slice();
        nextList[index] = nextMessage;
        return { ...previous, messages: { ...previous.messages, [agentId]: nextList } };
      });
    },
    [],
  );

  const setSetting = useCallback<StoreValue['setSetting']>(
    (key, value) => {
      update((draft) => {
        draft.settings[key] = value;
      });
    },
    [update],
  );

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMessage(null), 2600);
  }, []);

  const setApiKey = useCallback(
    (provider: ProviderId, key: string) => {
      setApiKeys((previous) => {
        const next = { ...previous };
        if (key.trim()) next[provider] = key.trim();
        else delete next[provider];
        void saveApiKeys(next).then((ok) => {
          if (!ok) showToast('Could not store the key securely on this device');
        });
        return next;
      });
      showToast(key.trim() ? 'Key saved to this device' : 'Key removed');
    },
    [showToast],
  );

  const setMcpSecret = useCallback(
    (serverId: string, secret: string) => {
      setMcpSecrets((previous) => {
        const next = { ...previous };
        if (secret.trim()) next[serverId] = secret.trim();
        else delete next[serverId];
        void saveMcpSecrets(next).then((ok) => {
          if (!ok) showToast('Could not store the server token securely on this device');
        });
        return next;
      });
      showToast(secret.trim() ? 'Server token saved to this device' : 'Server token removed');
    },
    [showToast],
  );

  const importSnapshot = useCallback(
    async (incoming: AppState) => {
      const next = normalize(incoming);
      // OS reminder ids belong to the old install/device. Cancel what this
      // phone has and rebuild the imported reminders so they really fire.
      const { restored, skipped } = await rescheduleReminders(
        next.reminders ?? [],
        next.settings.muteAll ?? false,
      );
      next.reminders = restored;
      setState(next);
      runVisualGc(next.messages);
      showToast(
        skipped
          ? `Backup restored; ${skipped} reminder${skipped === 1 ? '' : 's'} could not be scheduled`
          : 'Backup restored',
      );
    },
    [showToast],
  );

  const resetAll = useCallback(async () => {
    await Promise.all([clearSnapshot(), clearApiKeys(), clearMcpSecrets(), cancelAllReminders()]);
    // Metadata alone is not a reset: downloaded bytes and chat photos would
    // stay on disk forever with no entry pointing at them.
    clearWorkspaceFiles();
    clearChatPhotos();
    setApiKeys({});
    setMcpSecrets({});
    const seed = createSeedState();
    setState(seed);
    runVisualGc(seed.messages);
    showToast('Demo data restored');
  }, [showToast]);

  const value = useMemo<StoreValue>(
    () => ({
      state,
      ready,
      apiKeys,
      mcpSecrets,
      setMcpSecret,
      toastMessage,
      update,
      patchMessage,
      setSetting,
      setApiKey,
      showToast,
      resetAll,
      importSnapshot,
    }),
    [state, ready, apiKeys, mcpSecrets, toastMessage, update, patchMessage, setSetting, setApiKey, setMcpSecret, showToast, resetAll, importSnapshot],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const context = useContext(StoreContext);
  if (!context) throw new Error('useStore must be used inside AppStoreProvider');
  return context;
}

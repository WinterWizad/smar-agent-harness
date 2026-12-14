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
import { clearWorkspaceFiles } from '../services/tools';
import { registerScheduler } from '../services/scheduler';
import { clearChatPhotos } from '../lib/photoStore';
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
}

const StoreContext = createContext<StoreValue | null>(null);

function clone(state: AppState): AppState {
  return JSON.parse(JSON.stringify(state)) as AppState;
}

/** Older snapshots may predate fields; fill them in without discarding data. */
function normalize(state: AppState): AppState {
  const seed = createSeedState();
  const normalized: AppState = {
    ...seed,
    ...state,
    // A migrated snapshot is rewritten at the current version, otherwise the
    // same migration would run on every boot.
    version: SNAPSHOT_VERSION,
    settings: { ...seed.settings, ...state.settings },
    dismissedCards: state.dismissedCards ?? [],
    mcpServers: state.mcpServers ?? [],
    scheduledJobs: state.scheduledJobs ?? [],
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

  // A crash mid-stream can persist an empty agent bubble; after reload it
  // would render as an endless "Thinking" spinner.
  Object.keys(normalized.messages).forEach((agentId) => {
    normalized.messages[agentId] = (normalized.messages[agentId] ?? []).filter(
      (message) =>
        message.kind !== 'text' || (message.text ?? '').trim() || message.attachments?.length,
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
      if (snapshot) setState(normalize(snapshot));
      setApiKeys(keys);
      setMcpSecrets(mcpSecs);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the sound module's gate in sync with the persisted setting
  // (covers boot load, toggle changes, and reset-to-seed).
  useEffect(() => {
    setSoundEnabled(state.settings.soundEnabled ?? true);
  }, [state.settings.soundEnabled]);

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
      if (next !== 'active' && ready) void saveSnapshot(state);
    });
    return () => subscription.remove();
  }, [state, ready]);

  const update = useCallback<StoreValue['update']>((recipe) => {
    setState((previous) => {
      const next = clone(previous);
      recipe(next);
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
        if (nextMessage.text === current.text && nextMessage.kind === current.kind) {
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
        void saveApiKeys(next);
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
        void saveMcpSecrets(next);
        return next;
      });
      showToast(secret.trim() ? 'Server token saved to this device' : 'Server token removed');
    },
    [showToast],
  );

  const resetAll = useCallback(async () => {
    await Promise.all([clearSnapshot(), clearApiKeys(), clearMcpSecrets()]);
    // Metadata alone is not a reset: downloaded bytes and chat photos would
    // stay on disk forever with no entry pointing at them.
    clearWorkspaceFiles();
    clearChatPhotos();
    setApiKeys({});
    setMcpSecrets({});
    setState(createSeedState());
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
    }),
    [state, ready, apiKeys, mcpSecrets, toastMessage, update, patchMessage, setSetting, setApiKey, setMcpSecret, showToast, resetAll],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const context = useContext(StoreContext);
  if (!context) throw new Error('useStore must be used inside AppStoreProvider');
  return context;
}

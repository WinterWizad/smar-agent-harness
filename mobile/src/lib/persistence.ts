import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { AppState, ProviderId } from '../types';
import { SNAPSHOT_VERSION } from '../data/seed';

const STATE_KEY = 'smar.state.v2';
const STATE_BACKUP_KEY = 'smar.state.backup';
const KEYS_KEY = 'smar.apiKeys.v1';

export type ApiKeyMap = Partial<Record<ProviderId, string>>;

function isAppState(value: unknown): value is AppState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as AppState;
  return (
    Array.isArray(candidate.agents) &&
    Array.isArray(candidate.files) &&
    typeof candidate.messages === 'object' &&
    !!candidate.settings
  );
}

/**
 * Loads the last snapshot. Older snapshots are kept and migrated by
 * `normalize()` in the store; a snapshot from a NEWER app version cannot be
 * understood, so it is backed up (never silently destroyed) and the seed is
 * used.
 */
export async function loadSnapshot(): Promise<AppState | null> {
  try {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isAppState(parsed)) return null;
    if (parsed.version !== SNAPSHOT_VERSION) {
      // Keep the raw snapshot so a bad migration never means data loss.
      await AsyncStorage.setItem(STATE_BACKUP_KEY, raw);
      if ((parsed.version ?? 0) > SNAPSHOT_VERSION) return null;
      // Older version: return it; normalize() fills in missing fields.
      return parsed;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveSnapshot(state: AppState): Promise<boolean> {
  try {
    await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
    return true;
  } catch {
    // Storage full (usually oversized image attachments). The session keeps
    // working in memory; the caller surfaces the warning to the user.
    return false;
  }
}

export async function clearSnapshot(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STATE_KEY);
  } catch {
    // ignore
  }
}

export async function loadApiKeys(): Promise<ApiKeyMap> {
  try {
    const raw = await SecureStore.getItemAsync(KEYS_KEY);
    return raw ? (JSON.parse(raw) as ApiKeyMap) : {};
  } catch {
    // SecureStore can be unavailable (web preview / locked device).
    return {};
  }
}

export async function saveApiKeys(keys: ApiKeyMap): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEYS_KEY, JSON.stringify(keys));
  } catch {
    // ignore
  }
}

export async function clearApiKeys(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEYS_KEY);
  } catch {
    // ignore
  }
}

const MCP_SECRETS_KEY = 'smar.mcpSecrets.v1';

/** MCP server tokens (serverId -> secret). Kept OUT of app state/chat on purpose. */
export type McpSecretMap = Record<string, string>;

export async function loadMcpSecrets(): Promise<McpSecretMap> {
  try {
    const raw = await SecureStore.getItemAsync(MCP_SECRETS_KEY);
    return raw ? (JSON.parse(raw) as McpSecretMap) : {};
  } catch {
    return {};
  }
}

export async function saveMcpSecrets(secrets: McpSecretMap): Promise<void> {
  try {
    await SecureStore.setItemAsync(MCP_SECRETS_KEY, JSON.stringify(secrets));
  } catch {
    // ignore
  }
}

export async function clearMcpSecrets(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(MCP_SECRETS_KEY);
  } catch {
    // ignore
  }
}

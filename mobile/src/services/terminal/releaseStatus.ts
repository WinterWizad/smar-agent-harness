/**
 * Release feed status for Settings.
 *
 * Reports what the process runtime actually has: the engine setup state and,
 * when a feed is configured, the manifest host, trusted key ids, installed
 * manifest version and ABI. Pure, so the wording and tone rules are covered by
 * smoke checks. The full manifest URL is deliberately not shown, only its host.
 */
import type { EngineStatus, TerminalRuntime } from './runtime';

export type ReleaseTone = 'ok' | 'info' | 'warning' | 'error';

export interface ReleaseStatusRow {
  label: string;
  value: string;
}

export interface ReleaseStatusView {
  configured: boolean;
  host?: string;
  keyIds: string[];
  engineLabel: string;
  engineTone: ReleaseTone;
  tone: ReleaseTone;
  summary: string;
  rows: ReleaseStatusRow[];
}

const ENGINE_META: Record<EngineStatus, { label: string; tone: ReleaseTone }> = {
  missing: { label: 'Not installed', tone: 'warning' },
  installing: { label: 'Installing', tone: 'info' },
  'not-provisioned': { label: 'Setup needed', tone: 'warning' },
  provisioning: { label: 'Setting up', tone: 'info' },
  ready: { label: 'Connected', tone: 'ok' },
  repairing: { label: 'Repairing', tone: 'info' },
  failed: { label: 'Failed', tone: 'error' },
};

function hostOf(raw: string): string | undefined {
  try {
    return new URL(raw).hostname || undefined;
  } catch {
    return undefined;
  }
}

export function describeReleaseFeed(runtime: TerminalRuntime): ReleaseStatusView {
  const engine = ENGINE_META[runtime.engine] ?? ENGINE_META.missing;
  const release = runtime.release;
  if (!release) {
    return {
      configured: false,
      keyIds: [],
      engineLabel: engine.label,
      engineTone: engine.tone,
      tone: engine.tone,
      summary: `Engine ${engine.label.toLowerCase()} · no release feed configured`,
      rows: [
        { label: 'Engine', value: engine.label },
        { label: 'Release feed', value: 'Not configured' },
      ],
    };
  }
  const host = hostOf(release.manifestUrl);
  const keyIds = [...release.trustedKeyIds];
  const manifest = release.installedManifestVersion > 0 ? `v${release.installedManifestVersion}` : 'none accepted';
  return {
    configured: true,
    ...(host ? { host } : {}),
    keyIds,
    engineLabel: engine.label,
    engineTone: engine.tone,
    tone: engine.tone,
    summary: `Engine ${engine.label.toLowerCase()} · ${host ?? 'release feed'} · ${keyIds.length} trusted key${
      keyIds.length === 1 ? '' : 's'
    }`,
    rows: [
      { label: 'Engine', value: engine.label },
      { label: 'Release feed', value: host ?? 'Invalid address' },
      { label: 'Trusted keys', value: keyIds.join(', ') },
      { label: 'Manifest', value: manifest },
      { label: 'ABI', value: release.abi ?? 'Not reported' },
    ],
  };
}

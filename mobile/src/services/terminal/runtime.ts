/**
 * Runtime seam for the Linux terminal.
 *
 * The Power native module installs a TerminalClient and reports the engine
 * status at boot; the normal build never does, so no terminal UI appears.
 * Process-local by design: this is not user state and must not be persisted.
 */
import type { TerminalClient } from './client';
import type { TerminalSurface } from './surface';
import type { EngineInstaller, ReleaseSource } from './releaseInstall';

export type EngineStatus =
  | 'missing'
  | 'installing'
  | 'not-provisioned'
  | 'provisioning'
  | 'ready'
  | 'repairing'
  | 'failed';

export interface EngineReleaseRuntime {
  /** https URL of the signed manifest document this feed came from. */
  manifestUrl: string;
  source: ReleaseSource;
  installer: EngineInstaller;
  /** Highest signed manifest version already installed or accepted. */
  installedManifestVersion: number;
  /** Key ids this app trusts for the release signature. */
  trustedKeyIds: string[];
  /** Device ABI as reported by the platform (arm64-v8a on supported phones). */
  abi?: string;
}

export interface TerminalRuntime {
  client?: TerminalClient;
  /** The terminal renderer (xterm.js in a WebView on device). Absent off-device. */
  Surface?: TerminalSurface;
  /** Release install/update wiring; absent until a release feed is configured. */
  release?: EngineReleaseRuntime;
  engine: EngineStatus;
  /** Short explanation shown on the setup screen when something failed. */
  detail?: string;
}

let runtime: TerminalRuntime = { engine: 'missing' };

export function getTerminalRuntime(): TerminalRuntime {
  return runtime;
}

export function setTerminalRuntime(next: TerminalRuntime): void {
  runtime = next;
}

/** Tests and engine teardown: back to "nothing connected". */
export function resetTerminalRuntime(): void {
  runtime = { engine: 'missing' };
}

/**
 * Terminal boot configuration.
 *
 * One place assembles the process runtime at startup: the engine client and
 * status, the optional xterm surface, and the optional release feed (validated
 * and assembled from its configuration). A bad release configuration installs
 * nothing at all, so the setup card can never run an install from a partial or
 * unverified feed.
 */
import type { Validation } from './contract';
import type { TerminalClient } from './client';
import type { TerminalSurface } from './surface';
import type { EngineReleaseRuntime, EngineStatus, TerminalRuntime } from './runtime';
import { getTerminalRuntime, setTerminalRuntime } from './runtime';
import type { ReleaseEnvironment } from './releaseConfig';
import { createReleaseRuntime, validateReleaseFeedConfig } from './releaseConfig';

export interface TerminalBootInput {
  client?: TerminalClient;
  engine: EngineStatus;
  detail?: string;
  Surface?: TerminalSurface;
  /** Raw release configuration plus the platform pieces that serve it. */
  release?: { config: unknown; environment: ReleaseEnvironment };
}

/** Builds the runtime without touching the process singleton. */
export function buildTerminalRuntime(input: TerminalBootInput): Validation<TerminalRuntime> {
  let release: EngineReleaseRuntime | undefined;
  if (input.release) {
    const config = validateReleaseFeedConfig(input.release.config);
    if (!config.ok) return { ok: false, error: `Release configuration: ${config.error}` };
    release = createReleaseRuntime(config.value, input.release.environment);
  }
  return {
    ok: true,
    value: {
      engine: input.engine,
      ...(input.client ? { client: input.client } : {}),
      ...(input.detail ? { detail: input.detail } : {}),
      ...(input.Surface ? { Surface: input.Surface } : {}),
      ...(release ? { release } : {}),
    },
  };
}

/** Installs the boot runtime; a bad release configuration installs nothing. */
export function configureTerminalRuntime(input: TerminalBootInput): Validation<TerminalRuntime> {
  const built = buildTerminalRuntime(input);
  if (!built.ok) return built;
  setTerminalRuntime(built.value);
  return built;
}

/**
 * Adds or replaces just the release feed on the installed runtime. This is the
 * entry the platform boot code calls when it has a release configuration, so
 * the setup card finds it without manual wiring. Invalid configuration changes
 * nothing.
 */
export function configureTerminalRelease(input: {
  config: unknown;
  environment: ReleaseEnvironment;
}): Validation<EngineReleaseRuntime> {
  const config = validateReleaseFeedConfig(input.config);
  if (!config.ok) return { ok: false, error: `Release configuration: ${config.error}` };
  const release = createReleaseRuntime(config.value, input.environment);
  setTerminalRuntime({ ...getTerminalRuntime(), release });
  return { ok: true, value: release };
}

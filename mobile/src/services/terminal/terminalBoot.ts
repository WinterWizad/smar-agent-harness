/**
 * Boot hook for the Linux terminal.
 *
 * Installs the native engine client when the Power build provides the
 * `SmarEngine` bridge. A missing bridge or an unreachable engine leaves the
 * Terminal tab in its setup state with an explanation instead of a dead UI.
 */
import { configureTerminalRuntime } from './boot';
import { NativeTerminalClient, engineBridge } from './nativeClient';
import { PROTOCOL_VERSION } from './protocol';
import type { EngineStatus } from './runtime';
import { hasActiveRootfs } from './rootfs';

export async function bootTerminal(): Promise<void> {
  const bridge = engineBridge();
  if (!bridge) {
    configureTerminalRuntime({ engine: 'missing', detail: 'The engine bridge is not in this build.' });
    return;
  }
  const client = new NativeTerminalClient(bridge);
  try {
    // Handshake first: the engine records the protocol it is speaking to us.
    await bridge.call(
      'hello',
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        engineVersion: 'smar-power',
      }),
    );
    // A cheap round-trip proves the service is bound and answering.
    await client.list();
    // A running engine is not usable until its Linux base (rootfs) is active.
    let engine: EngineStatus = 'ready';
    let detail: string | undefined;
    try {
      const rootfs = await client.rootfsStatus();
      if (rootfs.state !== 'unavailable' && !hasActiveRootfs(rootfs)) {
        if (rootfs.state === 'failed') {
          engine = 'failed';
          detail = rootfs.error ?? 'The Linux environment setup failed.';
        } else if (
          rootfs.busy ||
          rootfs.state === 'downloading' ||
          rootfs.state === 'verifying' ||
          rootfs.state === 'extracting' ||
          rootfs.state === 'activating'
        ) {
          engine = 'provisioning';
        } else {
          engine = 'not-provisioned';
        }
      } else if (rootfs.state === 'unavailable') {
        // Engine doesn't report rootfs status - assume not provisioned.
        engine = 'not-provisioned';
      }
    } catch {
      // If rootfs status check fails entirely, assume not provisioned.
      engine = 'not-provisioned';
    }
    configureTerminalRuntime({ engine, client, ...(detail ? { detail } : {}) });
  } catch (error) {
    configureTerminalRuntime({
      engine: 'missing',
      detail: (error as Error)?.message ?? 'The Linux engine is not reachable.',
    });
  }
}

/**
 * Shared lazy auto-wake & launch helper for Engine-managed local web apps.
 *
 * Used by both Chat App Cards and the Browser's Saved Apps launcher. If Android
 * killed the background app process since the card was created, this
 * transparently restarts it on a fresh loopback port before opening it in
 * SMAR Browser.
 */
import { browserStore } from '../browser/browserStore';
import { getBrowserRuntime } from '../browser/runtime';
import { reduceBrowserResult } from '../browser/browserSession';
import type { BrowserClient } from '../browser/client';
import type { TerminalClient } from './client';
import { buildAppUrl, type ManagedAppSummary } from './apps';

export type WakeAndOpenResult =
  | { ok: true; app: ManagedAppSummary; url: string; port: number; woken: boolean }
  | { ok: false; error: string };

export async function wakeAndOpenManagedApp(params: {
  terminal?: TerminalClient;
  appId: string;
  fallbackName?: string;
  browserClient?: BrowserClient;
}): Promise<WakeAndOpenResult> {
  const { terminal, appId, fallbackName } = params;
  if (!terminal?.startApp || !terminal?.appStatus) {
    return {
      ok: false,
      error: 'SMAR Linux Engine is not connected. Start the engine to launch this app.',
    };
  }

  let app: ManagedAppSummary;
  let woken = false;
  try {
    const current = await terminal.appStatus({ appId }).catch(() => undefined);
    if (current && current.status === 'running' && current.port && current.url) {
      app = (await terminal.touchApp?.({ appId }).catch(() => current)) ?? current;
    } else {
      app = await terminal.startApp({ appId });
      woken = true;
    }
  } catch (err) {
    return {
      ok: false,
      error: (err as Error)?.message ?? `Failed to start app "${appId}".`,
    };
  }

  const port = app.port;
  if (!port) {
    return {
      ok: false,
      error: app.error ?? `App "${appId}" did not report a listening port.`,
    };
  }
  const url = app.url || buildAppUrl(port);
  const name = app.name || fallbackName || appId;

  browserStore.setActiveApp({ appId, name, url, port });
  browserStore.clearTakeoverForUserNavigation();

  const client = params.browserClient ?? getBrowserRuntime().client;
  if (client) {
    try {
      const result = await client.open(url);
      browserStore.applyResult(result, url);
    } catch (err) {
      // Even if user was in control or WebView wasn't mounted yet, keep session URL ready.
      browserStore.session = reduceBrowserResult(
        browserStore.session,
        { url, generation: (browserStore.session.generation ?? 0) + 1, note: `Opened ${name}` },
        url,
      );
      browserStore.notifyChanged();
      if ((err as Error)?.message?.includes('User has control')) {
        // User has control; surface the URL without failing the wake.
      }
    }
  } else {
    browserStore.session = reduceBrowserResult(
      browserStore.session,
      { url, generation: (browserStore.session.generation ?? 0) + 1, note: `Ready at ${url}` },
      url,
    );
    browserStore.notifyChanged();
  }

  return { ok: true, app, url, port, woken };
}

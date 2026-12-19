/**
 * Runtime seam for the in-app browser.
 *
 * The Power WebView automation runtime installs a BrowserClient at boot; the
 * normal build never does, so the browser screen explains that it is not
 * connected instead of pretending a page exists. Process-local by design: this
 * is not user state and must not be persisted.
 */
import type { BrowserClient } from './client';
import type { BrowserPageSurface } from './pageSurface';

export interface BrowserRuntime {
  client?: BrowserClient;
  /** The page renderer (WebView on device). Absent off-device. */
  PageSurface?: BrowserPageSurface;
  /** Reads a completed download's staged bytes; supplied by the WebView runtime. */
  readDownload?: (id: string) => Promise<Uint8Array | null>;
  /** Clears the saved WebView profile (cookies, cache, storage) when data is cleared. */
  clearProfile?: () => Promise<void>;
}

let runtime: BrowserRuntime = {};

export function getBrowserRuntime(): BrowserRuntime {
  return runtime;
}

export function setBrowserRuntime(next: BrowserRuntime): void {
  runtime = next;
}

/** Tests and teardown: back to "nothing connected". */
export function resetBrowserRuntime(): void {
  runtime = {};
}

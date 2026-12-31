/**
 * Shared process-local store for the in-app browser.
 *
 * Both BrowserScreen and the agent's BrowserClient read and mutate this single
 * store so there is one BrowserController (page lease, control ownership,
 * action queue), one BrowserSessionState, and one set of confirmed private
 * origins.
 */
import type { BrowserActionResult } from './client';
import { BrowserController, type ControlOwner } from './controller';
import {
  EMPTY_BROWSER_SESSION,
  reduceBrowserClosed,
  reduceBrowserError,
  reduceBrowserResult,
  type BrowserSessionState,
} from './browserSession';

export interface SurfaceLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ActiveManagedApp {
  appId: string;
  name: string;
  url: string;
  origin: string;
  port: number;
}

export interface BrowserStoreSnapshot {
  session: BrowserSessionState;
  owner: ControlOwner;
  epoch: number;
  pendingHandoff: boolean;
  browserScreenVisible: boolean;
  surfaceLayout: SurfaceLayout | null;
  activeApp: ActiveManagedApp | null;
}

type Listener = () => void;

class BrowserStore {
  readonly controller = new BrowserController();
  readonly confirmedOrigins = new Set<string>();
  session: BrowserSessionState = EMPTY_BROWSER_SESSION;
  pendingHandoff = false;
  browserScreenVisible = false;
  surfaceLayout: SurfaceLayout | null = null;
  activeApp: ActiveManagedApp | null = null;
  private resumeHandler: (() => void) | null = null;
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  getSnapshot(): BrowserStoreSnapshot {
    return {
      session: this.session,
      owner: this.controller.control(),
      epoch: this.controller.controlEpoch(),
      pendingHandoff: this.pendingHandoff,
      browserScreenVisible: this.browserScreenVisible,
      surfaceLayout: this.surfaceLayout,
      activeApp: this.activeApp,
    };
  }

  setActiveApp(app: { appId: string; name: string; url: string; port: number } | null): void {
    if (!app) {
      if (!this.activeApp) return;
      this.activeApp = null;
      this.notify();
      return;
    }
    let origin = '';
    try {
      origin = new URL(app.url).origin;
    } catch {
      origin = `http://127.0.0.1:${app.port}`;
    }
    this.confirmedOrigins.add(origin);
    this.activeApp = {
      appId: app.appId,
      name: app.name,
      url: app.url,
      origin,
      port: app.port,
    };
    this.notify();
  }

  clearActiveApp(): void {
    this.setActiveApp(null);
  }

  setBrowserScreenVisible(visible: boolean): void {
    if (this.browserScreenVisible === visible) return;
    this.browserScreenVisible = visible;
    this.notify();
  }

  setSurfaceLayout(layout: SurfaceLayout | null): void {
    const prev = this.surfaceLayout;
    if (
      prev &&
      layout &&
      prev.x === layout.x &&
      prev.y === layout.y &&
      prev.width === layout.width &&
      prev.height === layout.height
    ) {
      return;
    }
    if (!prev && !layout) return;
    this.surfaceLayout = layout;
    this.notify();
  }

  setResumeHandler(handler: (() => void) | null): void {
    this.resumeHandler = handler;
  }

  applyResult(result: BrowserActionResult, requestedUrl?: string): void {
    this.session = reduceBrowserResult(this.session, result, requestedUrl);
    const nextUrl = this.session.url;
    const nextGen = result.generation ?? this.session.generation ?? 0;
    const current = this.controller.page();
    if (nextUrl && (!current || current.url !== nextUrl || current.generation !== nextGen)) {
      this.controller.openPage({ url: nextUrl, generation: nextGen });
    }
    if (this.activeApp && nextUrl) {
      try {
        const nextOrigin = new URL(nextUrl).origin;
        if (nextOrigin !== this.activeApp.origin) {
          this.activeApp = null;
        }
      } catch {
        // Keep activeApp if URL is transient/malformed.
      }
    }
    this.notify();
  }

  applyError(error: unknown): void {
    this.session = reduceBrowserError(this.session, error);
    this.notify();
  }

  applyClosed(): void {
    this.controller.closePage();
    this.session = reduceBrowserClosed();
    this.pendingHandoff = false;
    this.activeApp = null;
    this.notify();
  }

  takeOver(markHandoff = true): void {
    this.controller.takeOver();
    if (markHandoff) {
      this.pendingHandoff = true;
    }
    this.notify();
  }

  resumeAgent(): void {
    const wasHandoff = this.pendingHandoff;
    this.controller.resumeAgent();
    this.pendingHandoff = false;
    this.notify();
    if (wasHandoff && this.resumeHandler) {
      this.resumeHandler();
    }
  }

  /**
   * Release user-control lock before a user-initiated navigation (such as
   * launching or reloading a managed local app) without triggering the
   * agent-browsing resume handler.
   */
  clearTakeoverForUserNavigation(): void {
    if (this.controller.control() === 'user') {
      this.controller.resumeAgent();
    }
    this.pendingHandoff = false;
    this.notify();
  }

  notifyChanged(): void {
    this.notify();
  }

  reset(): void {
    this.controller.closePage();
    if (this.controller.control() !== 'agent') {
      this.controller.resumeAgent();
    }
    this.confirmedOrigins.clear();
    this.session = EMPTY_BROWSER_SESSION;
    this.pendingHandoff = false;
    this.browserScreenVisible = false;
    this.surfaceLayout = null;
    this.activeApp = null;
    this.resumeHandler = null;
    this.notify();
  }
}

export const browserStore = new BrowserStore();

export function resetBrowserStore(): void {
  browserStore.reset();
}

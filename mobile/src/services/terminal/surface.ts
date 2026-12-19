/**
 * The terminal surface contract.
 *
 * A runtime supplies a component that renders terminal output (on device:
 * xterm.js inside a WebView). The screen feeds it through an imperative handle
 * so output is written once, not re-rendered as a growing string, and forwards
 * user input back to the session.
 */
import type { ComponentType } from 'react';
import type { SessionState } from './protocol';

export interface TerminalSurfaceHandle {
  /** Append already-sanitised text to the surface. */
  write(text: string): void;
  /** Replace the surface contents (session switch, clear, reattach). */
  reset(text?: string): void;
  close(): void;
}

export interface TerminalSurfaceProps {
  sessionId: string;
  status?: SessionState;
  exitCode?: number;
  /**
   * Called with the handle once the surface is ready, and with null when it
   * unmounts. The screen writes output through the handle.
   */
  onReady(handle: TerminalSurfaceHandle | null): void;
  /** The user typed in the surface; the screen sends it to the session. */
  onData(text: string): void;
  /** The user interacted with the surface; agent automation should pause. */
  onTakeOver?(): void;
}

export type TerminalSurface = ComponentType<TerminalSurfaceProps>;

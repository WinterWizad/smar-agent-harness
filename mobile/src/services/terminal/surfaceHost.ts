/**
 * Terminal surface host state.
 *
 * The xterm surface is supplied by the runtime (a WebView on device). When it
 * is absent, the plain-text terminal view is the fallback and the host says so
 * instead of pretending a rich surface exists. Pure rules for the smoke checks.
 */

export type TerminalSurfaceKind = 'no-session' | 'surface' | 'text';

export interface TerminalSurfaceHostState {
  kind: TerminalSurfaceKind;
  title: string;
  body: string;
  /** Mount the runtime's terminal surface. */
  showSurface: boolean;
}

export function describeTerminalSurfaceHost(input: {
  connected: boolean;
  hasSurface: boolean;
  sessionId?: string;
}): TerminalSurfaceHostState {
  if (!input.sessionId) {
    return {
      kind: 'no-session',
      title: 'No shell yet',
      body: 'Start a shell to run commands in the Linux environment.',
      showSurface: false,
    };
  }
  if (input.connected && input.hasSurface) {
    return { kind: 'surface', title: '', body: '', showSurface: true };
  }
  return {
    kind: 'text',
    title: 'Text view',
    body: 'The xterm page view is not connected; showing plain text output.',
    showSurface: false,
  };
}

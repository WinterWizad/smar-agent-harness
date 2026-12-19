import React from 'react';
import { Text } from 'react-native';
import { useTheme } from '../theme';
import { TerminalView } from './TerminalView';
import type { SessionState } from '../services/terminal/protocol';
import type { TerminalSurface, TerminalSurfaceHandle } from '../services/terminal/surface';
import { describeTerminalSurfaceHost } from '../services/terminal/surfaceHost';

/**
 * The output area of the terminal tab.
 *
 * Mounts the runtime's terminal surface (on device: xterm.js in a WebView)
 * when one is connected; otherwise falls back to the plain text view with a
 * short explanation. No WebView dependency is imported here.
 */
export function TerminalSurfaceHost({
  connected,
  sessionId,
  surface: Surface,
  text,
  status,
  statusTone,
  sessionStatus,
  exitCode,
  onData,
  onReady,
}: {
  connected: boolean;
  sessionId?: string;
  surface?: TerminalSurface;
  text: string;
  status?: string;
  statusTone?: 'ok' | 'warning';
  sessionStatus?: SessionState;
  exitCode?: number;
  onData(text: string): void;
  onReady(handle: TerminalSurfaceHandle | null): void;
}) {
  const { colors } = useTheme();
  const state = describeTerminalSurfaceHost({
    connected,
    hasSurface: Surface !== undefined,
    ...(sessionId ? { sessionId } : {}),
  });

  if (state.showSurface && Surface && sessionId) {
    return (
      <Surface
        sessionId={sessionId}
        {...(sessionStatus ? { status: sessionStatus } : {})}
        {...(exitCode !== undefined ? { exitCode } : {})}
        onReady={onReady}
        onData={onData}
      />
    );
  }

  return (
    <>
      <TerminalView text={text} {...(status ? { status } : {})} {...(statusTone ? { statusTone } : {})} />
      {state.kind === 'text' ? (
        <Text style={{ fontSize: 10, color: colors.muted, marginTop: 2 }}>{state.body}</Text>
      ) : null}
    </>
  );
}

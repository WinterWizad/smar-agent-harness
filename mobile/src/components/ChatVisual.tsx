import React from 'react';

export interface ChatVisualProps {
  visualId: string;
  title: string;
  document: string;
  height?: number;
  busy?: boolean;
  ack?: { requestId: string; ok: boolean; reason?: string } | null;
  onMessage?: (msg: unknown) => void;
  onHeight?: (h: number) => void;
  onReady?: () => void;
  onTimeout?: () => void;
  onReload?: () => void;
}

export function ChatVisual(props: ChatVisualProps): React.ReactElement {
  return React.createElement('View', null);
}
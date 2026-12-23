import React from 'react';

export interface ChatVisualProps {
  visualId: string;
  title: string;
  document: string;
  height?: number;
  busy?: boolean;
  onMessage?: (msg: unknown) => void;
  onHeight?: (h: number) => void;
  onReady?: () => void;
  onTimeout?: () => void;
  onReload?: () => void;
}

export function ChatVisual(props: ChatVisualProps): React.ReactElement {
  return React.createElement('View', null);
}
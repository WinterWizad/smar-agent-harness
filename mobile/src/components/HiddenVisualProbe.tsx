import React from 'react';

export interface VisualProbeRequest {
  id: string;
  document: string;
}

export interface VisualProbeResult {
  id: string;
  ok: boolean;
  errors: string[];
}

export interface HiddenVisualProbeProps {
  probe: VisualProbeRequest | null;
  onResult: (result: VisualProbeResult) => void;
}

export function HiddenVisualProbe(_props: HiddenVisualProbeProps): React.ReactElement | null {
  return null;
}

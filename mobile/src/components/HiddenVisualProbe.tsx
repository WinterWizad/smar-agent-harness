import React from 'react';
import type { VisualProbeTelemetry } from '../visual/probeTelemetry';

export type { VisualProbeTelemetry };

export interface VisualProbeRequest {
  id: string;
  document: string;
}

export interface VisualProbeResult {
  id: string;
  ok: boolean;
  errors: string[];
  telemetry?: VisualProbeTelemetry;
}

export interface HiddenVisualProbeProps {
  probe: VisualProbeRequest | null;
  onResult: (result: VisualProbeResult) => void;
}

export function HiddenVisualProbe(_props: HiddenVisualProbeProps): React.ReactElement | null {
  return null;
}

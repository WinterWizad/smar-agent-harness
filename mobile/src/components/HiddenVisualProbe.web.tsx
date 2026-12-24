import { useEffect } from 'react';
import type { HiddenVisualProbeProps } from './HiddenVisualProbe';

export function HiddenVisualProbe({ probe, onResult }: HiddenVisualProbeProps): null {
  useEffect(() => {
    if (!probe) return;
    onResult({ id: probe.id, ok: true, errors: [] });
  }, [probe?.id]);

  return null;
}

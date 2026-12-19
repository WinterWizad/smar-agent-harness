/**
 * The page surface contract.
 *
 * A runtime supplies a component that renders the actual page (on device:
 * Android System WebView). The host component only mounts it and forwards
 * lifecycle callbacks, so no WebView dependency is required off-device.
 */
import type { ComponentType } from 'react';

export interface BrowserPageSurfaceProps {
  url: string;
  generation?: number;
  control: 'agent' | 'user';
  /** The user interacted with the page; automation is fenced. */
  onTakeOver(): void;
  onLoaded?(): void;
  onLoadError?(message: string): void;
}

export type BrowserPageSurface = ComponentType<BrowserPageSurfaceProps>;

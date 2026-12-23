/** Contract constants for agent-generated visuals in chat. Single source of truth. */

export const FENCE_TAG = 'smar-ui';
export const CHANNEL = 'smar-visual-v1';
export const PROTOCOL_VERSION = 1;
export const ACTIONS = ['send', 'open'] as const;
export type VisualAction = (typeof ACTIONS)[number];

export const MAX_VISUALS_PER_MESSAGE = 2;
export const MAX_VISUAL_BYTES = 24 * 1024; // UTF-8 bytes, not JS string length
export const MAX_TITLE_CHARS = 120;
export const MAX_SEND_CHARS = 2000;
export const VISUAL_QUOTA_BYTES = 20 * 1024 * 1024;
export const MAX_ACTIVE_WEBVIEWS = 3;
export const HANDSHAKE_TIMEOUT_MS = 4000;

export const VISUAL_HEIGHT_MIN = 120;
export const VISUAL_HEIGHT_MAX = 600;
export const VISUAL_HEIGHT_DEFAULT = 240;

export type VisualStatus = 'ready' | 'unavailable';
export type VisualUnavailableReason = 'incomplete' | 'oversize' | 'quota' | 'expired' | 'malformed' | 'limit';

/** Envelope sent from the sandboxed visual to the host. */
export interface VisualEnvelope {
  channel?: string;
  v: number;
  visualId: string;
  action: VisualAction;
  requestId: string;
  text?: string;
  url?: string;
  gestureAt?: number;
}

/** Ack returned by the host. */
export interface VisualAck {
  type: 'ack';
  requestId: string;
  ok: boolean;
  reason?: string;
}

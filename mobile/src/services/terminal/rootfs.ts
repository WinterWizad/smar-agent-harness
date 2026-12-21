/**
 * Rootfs setup status from the engine.
 *
 * The engine bundles the Debian ARM64 base (the root filesystem, "rootfs") and
 * sets it up on request through its provisioning journal. Power reads this
 * status to decide whether the terminal is usable and whether to offer the
 * one-time setup. Values come from the wire, so they are validated here.
 */
import type { ProvisioningState } from './protocol';

export type RootfsState = ProvisioningState | 'unavailable';

export interface RootfsStatus {
  state: RootfsState;
  /** True while the setup worker is running. */
  busy: boolean;
  /** Present only when a rootfs is active (state `ready`). */
  activeVersion?: string;
  activeSchema?: number;
  error?: string;
  jobId?: string;
}

const ROOTFS_STATES: readonly RootfsState[] = [
  'idle',
  'downloading',
  'verifying',
  'extracting',
  'activating',
  'ready',
  'failed',
  'repairing',
  'resetting',
  'unavailable',
];

/** Validates an engine response; null when the shape is not usable. */
export function validateRootfsStatus(raw: unknown): RootfsStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const state = ROOTFS_STATES.find((candidate) => candidate === value.state);
  if (!state) return null;
  const status: RootfsStatus = { state, busy: value.busy === true };
  if (typeof value.activeVersion === 'string' && value.activeVersion.trim()) {
    status.activeVersion = value.activeVersion.trim().slice(0, 64);
  }
  if (Number.isInteger(value.activeSchema) && Number(value.activeSchema) > 0) {
    status.activeSchema = Number(value.activeSchema);
  }
  if (typeof value.error === 'string' && value.error.trim()) {
    status.error = value.error.trim().slice(0, 200);
  }
  if (typeof value.jobId === 'string' && value.jobId.trim()) {
    status.jobId = value.jobId.trim().slice(0, 128);
  }
  return status;
}

/** True when a rootfs is active and terminal sessions can start. */
export function hasActiveRootfs(status: RootfsStatus | undefined): boolean {
  return status?.state === 'ready' && Boolean(status.activeVersion);
}

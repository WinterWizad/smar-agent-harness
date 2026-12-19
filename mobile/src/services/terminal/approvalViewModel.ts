/**
 * Approval view model: the cards the user decides on.
 *
 * Pure projection of the engine's approval list. Expiry is default-deny, so a
 * pending request past its deadline is shown as expired and offers no action.
 */
import type { Validation } from './contract';
import { parseApprovalRequest, type ApprovalKind, type ApprovalRequest } from './approvals';

export interface ApprovalListResult {
  requests: ApprovalRequest[];
}

export interface ApprovalRequestArgs {
  approvalId: string;
  kind: ApprovalKind;
  requestHash: string;
  summary?: string;
  ttlMs?: number;
}

export interface ApprovalDecisionArgs {
  approvalId: string;
  decision: 'approved' | 'denied';
  requestHash: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validates one `approval.list` result as a whole. */
export function validateApprovalList(raw: unknown): Validation<ApprovalListResult> {
  if (!isObject(raw)) return { ok: false, error: 'The approval list is not an object.' };
  if (!Array.isArray(raw.requests)) return { ok: false, error: 'requests must be an array.' };
  if (raw.requests.length > 64) return { ok: false, error: 'Too many approval records.' };
  const requests: ApprovalRequest[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  raw.requests.forEach((item: unknown, index: number) => {
    const request = parseApprovalRequest(item);
    if (!request) {
      errors.push(`Approval ${index + 1} is invalid.`);
      return;
    }
    if (seen.has(request.approvalId)) {
      errors.push(`Approval "${request.approvalId}" is listed twice.`);
      return;
    }
    seen.add(request.approvalId);
    requests.push(request);
  });
  if (errors.length) return { ok: false, error: errors.join(' ') };
  return { ok: true, value: { requests } };
}

export type ApprovalTone = 'ok' | 'info' | 'warning' | 'error';

/**
 * Narrows a list to the approval kinds a screen cares about. An empty or
 * missing filter means "all kinds".
 */
export function filterApprovals(requests: ApprovalRequest[], kinds?: readonly ApprovalKind[]): ApprovalRequest[] {
  if (!kinds?.length) return requests;
  const wanted = new Set(kinds);
  return requests.filter((request) => wanted.has(request.kind));
}

export interface ApprovalRow {
  approvalId: string;
  kind: ApprovalKind;
  kindLabel: string;
  summary: string;
  state: string;
  tone: ApprovalTone;
  createdAt: number;
  expiresAt: number;
  expiresInMs: number;
  expired: boolean;
  countdown: string;
  /** The exact target hash the decision must echo. */
  requestHash: string;
  hashShort: string;
  canApprove: boolean;
  canDeny: boolean;
  canConsume: boolean;
}

export interface ApprovalView {
  rows: ApprovalRow[];
  pending: number;
  approved: number;
  expired: number;
  /** A pending request expires within a minute (or already has). */
  attention: boolean;
  banner?: { tone: ApprovalTone; text: string };
}

const APPROVAL_KIND_LABELS: Record<ApprovalKind, string> = {
  import: 'Import files',
  overwrite: 'Overwrite a file',
  upload: 'Upload',
  'private-network': 'Open a private address',
  payment: 'Payment',
  password: 'Password',
  'engine-reset': 'Reset the engine',
  'pack-removal': 'Remove a pack',
  'inbox-staging': 'Send files to the terminal',
};

export function approvalKindLabel(kind: ApprovalKind): string {
  return APPROVAL_KIND_LABELS[kind];
}

export interface ApprovalKindOption {
  kind: ApprovalKind | 'all';
  label: string;
  count: number;
  active: boolean;
}

/**
 * Filter chips for the approval center: All plus each kind present, busiest
 * first (ties alphabetical by label). The selection is clamped to "All" when
 * that kind is no longer present.
 */
export function approvalKindOptions(
  requests: ApprovalRequest[],
  selected: ApprovalKind | 'all' = 'all',
): ApprovalKindOption[] {
  const counts = new Map<ApprovalKind, number>();
  for (const request of requests) counts.set(request.kind, (counts.get(request.kind) ?? 0) + 1);
  const active = selected !== 'all' && counts.has(selected) ? selected : 'all';
  return [
    { kind: 'all', label: 'All', count: requests.length, active: active === 'all' },
    ...[...counts.entries()]
      .sort((a, b) => b[1] - a[1] || APPROVAL_KIND_LABELS[a[0]].localeCompare(APPROVAL_KIND_LABELS[b[0]]))
      .map(([kind, count]) => ({
        kind,
        label: APPROVAL_KIND_LABELS[kind],
        count,
        active: active === kind,
      })),
  ];
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return 'expired';
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
}

export function buildApprovalView(requests: ApprovalRequest[], now: number): ApprovalView {
  const rows: ApprovalRow[] = requests.map((request) => {
    const expiresInMs = Math.max(0, request.expiresAt - now);
    const expired = now >= request.expiresAt;
    const pending = request.state === 'pending' && !expired;
    const approved = request.state === 'approved' && !request.consumed && !expired;
    const tone: ApprovalTone =
      request.state === 'pending'
        ? expiresInMs <= 60_000
          ? 'warning'
          : 'info'
        : request.state === 'approved'
          ? 'ok'
          : request.state === 'denied'
            ? 'info'
            : 'warning';
    return {
      approvalId: request.approvalId,
      kind: request.kind,
      kindLabel: APPROVAL_KIND_LABELS[request.kind],
      summary: request.summary,
      state: expired && request.state === 'pending' ? 'expired' : request.state,
      tone,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
      expiresInMs,
      expired,
      countdown: formatCountdown(expiresInMs),
      requestHash: request.requestHash,
      hashShort: request.requestHash.slice(0, 12),
      canApprove: pending,
      canDeny: pending,
      canConsume: approved,
    };
  });
  // Pending first (soonest to expire), then approved, then settled ones.
  rows.sort((a, b) => {
    const rankOf = (row: ApprovalRow) => (row.state === 'pending' ? 0 : row.state === 'approved' ? 1 : 2);
    return rankOf(a) - rankOf(b) || (rankOf(a) === 0 ? a.expiresAt - b.expiresAt : b.createdAt - a.createdAt);
  });

  const pending = rows.filter((row) => row.state === 'pending').length;
  const approved = rows.filter((row) => row.state === 'approved').length;
  const expired = rows.filter((row) => row.state === 'expired').length;
  const attention = rows.some((row) => row.state === 'pending' && row.expiresInMs <= 60_000);
  const banner = attention
    ? { tone: 'warning' as const, text: 'An approval expires in under a minute.' }
    : pending > 0
      ? { tone: 'info' as const, text: `${pending} approval${pending === 1 ? '' : 's'} waiting for you.` }
      : expired > 0
        ? { tone: 'warning' as const, text: `${expired} approval${expired === 1 ? '' : 's'} expired.` }
        : undefined;
  return { rows, pending, approved, expired, attention, ...(banner ? { banner } : {}) };
}

/** Message for a decision response or its error code. */
export function describeDecision(code?: string): { tone: ApprovalTone; message: string } {
  switch (code) {
    case undefined:
      return { tone: 'ok', message: 'Decision saved.' };
    case 'NOT_FOUND':
      return { tone: 'error', message: 'That request is gone.' };
    case 'NOT_PENDING':
      return { tone: 'warning', message: 'That request was already decided.' };
    case 'EXPIRED':
      return { tone: 'warning', message: 'That request expired; nothing was approved.' };
    case 'HASH_MISMATCH':
      return { tone: 'error', message: 'The target changed; the request was invalidated.' };
    case 'LIMIT':
      return { tone: 'error', message: 'Too many approvals are waiting.' };
    case 'DUPLICATE':
      return { tone: 'warning', message: 'That request already exists.' };
    default:
      return { tone: 'error', message: 'The decision could not be applied.' };
  }
}

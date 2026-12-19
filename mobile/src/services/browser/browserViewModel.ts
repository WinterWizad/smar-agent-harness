/**
 * Browser tab view model: what the in-app browser UI shows.
 *
 * Pure projection of the controller state, the raw page snapshot and the
 * download records. It never talks to the WebView and never re-implements the
 * policy: element refs are scoped to a page generation, sensitive fields come
 * from guardAction, and the snapshot text/counts come from compileSnapshot.
 */
import { guardAction, refGeneration, type FieldLike } from './policy';
import type { RawSnapshot, RawSnapshotElement } from './snapshot';
import { compileSnapshot, type CompiledSnapshot } from './snapshot';
import type { BrowserAction, BrowserPage, ControlOwner, DownloadRecord } from './controller';

export type Tone = 'ok' | 'info' | 'warning' | 'error';

export interface AddressState {
  url: string;
  draft: string;
  valid: boolean;
  reason?: string;
}

export interface SnapshotRow {
  kind: 'link' | 'button' | 'input' | 'iframe';
  label: string;
  ref?: string;
  href?: string;
  sensitive: boolean;
  stale: boolean;
  disabled: boolean;
}

export interface BrowserBanner {
  tone: Tone;
  text: string;
  action?: 'resume' | 'close';
}

export interface ActionRow {
  id: string;
  tool: string;
  state: string;
  tone: Tone;
  ageMs: number;
}

export interface DownloadRow {
  id: string;
  name: string;
  status: string;
  bytes: number;
  tone: Tone;
  reason?: string;
}

export interface BrowserViewInput {
  page?: BrowserPage;
  control: ControlOwner;
  epoch: number;
  actions: BrowserAction[];
  downloads: DownloadRecord[];
  snapshot?: RawSnapshot;
  addressDraft?: string;
  now?: number;
  note?: string;
  error?: string;
}

export interface BrowserViewModel {
  title: string;
  generation?: number;
  address: AddressState;
  banner?: BrowserBanner;
  snapshot?: CompiledSnapshot & { rows: SnapshotRow[] };
  actions: ActionRow[];
  downloads: DownloadRow[];
  buttons: {
    open: boolean;
    back: boolean;
    close: boolean;
    resume: boolean;
    takeOver: boolean;
    screenshot: boolean;
    importDownload: boolean;
  };
  busy: boolean;
  note?: string;
  error?: string;
}

const MAX_URL = 2048;
const MAX_LABEL = 200;

/** Address bar state. Policy (private hosts, confirmations) stays in policy.ts. */
export function inspectAddress(raw: string): AddressState {
  const draft = String(raw ?? '').trim();
  if (!draft) return { url: '', draft, valid: false, reason: 'Enter an address.' };
  if (draft.length > MAX_URL) return { url: draft, draft, valid: false, reason: 'The address is too long.' };
  if (/[\u0000-\u001f\u007f]/.test(draft)) {
    return { url: draft, draft, valid: false, reason: 'The address has control characters.' };
  }
  let url: URL;
  try {
    url = new URL(draft);
  } catch {
    return { url: draft, draft, valid: false, reason: 'Not a valid URL.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { url: draft, draft, valid: false, reason: 'Only http and https are allowed.' };
  }
  if (url.username || url.password) {
    return { url: draft, draft, valid: false, reason: 'Addresses cannot contain credentials.' };
  }
  if (!url.hostname) return { url: draft, draft, valid: false, reason: 'The address has no host.' };
  return { url: url.toString(), draft, valid: true };
}

const ACTION_TONES: Record<string, Tone> = {
  queued: 'info',
  executing: 'info',
  done: 'ok',
  timeout: 'error',
  cancelled: 'info',
  stale: 'warning',
  user_taken_over: 'warning',
};

const DOWNLOAD_TONES: Record<string, Tone> = {
  downloading: 'info',
  completed: 'ok',
  failed: 'error',
  imported: 'ok',
  discarded: 'info',
};

function label(value: unknown, max = MAX_LABEL): string {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function row(kind: SnapshotRow['kind'], item: RawSnapshotElement, generation: number | undefined): SnapshotRow {
  const ref = String(item.ref ?? '').trim();
  const refGen = ref ? refGeneration(ref) : null;
  const elementLabel = label(item.text ?? item.label ?? item.placeholder ?? item.name ?? item.type ?? kind);
  const sensitive = kind === 'input'
    ? !guardAction({ fields: [item as FieldLike] }).ok
    : kind === 'button' || kind === 'link'
      ? !guardAction({ buttonText: elementLabel }).ok
      : false;
  return {
    kind,
    label: elementLabel,
    ...(ref ? { ref } : {}),
    ...(item.href ? { href: label(item.href, 512) } : {}),
    sensitive,
    stale: refGen !== null && (generation === undefined || refGen !== generation),
    disabled: item.disabled === true,
  };
}

export function buildBrowserViewModel(input: BrowserViewInput): BrowserViewModel {
  const now = Math.max(0, Number(input.now) || 0);
  const page = input.page;
  const generation = page?.generation;
  const address = inspectAddress(input.addressDraft ?? page?.url ?? '');

  const rows: SnapshotRow[] = [];
  if (input.snapshot) {
    for (const item of input.snapshot.links ?? []) rows.push(row('link', item, generation));
    for (const item of input.snapshot.buttons ?? []) rows.push(row('button', item, generation));
    for (const item of input.snapshot.inputs ?? []) rows.push(row('input', item, generation));
    for (const item of input.snapshot.iframes ?? []) {
      if (!item.src) continue;
      rows.push({
        kind: 'iframe',
        label: label(item.src),
        sensitive: false,
        stale: false,
        disabled: false,
      });
    }
  }

  const actions: ActionRow[] = input.actions.map((action) => ({
    id: action.id,
    tool: action.tool,
    state: action.state,
    tone: ACTION_TONES[action.state] ?? 'info',
    ageMs: Math.max(0, now - action.enqueuedAt),
  }));
  const busy = input.actions.some((action) => action.state === 'executing');

  const downloads: DownloadRow[] = input.downloads.map((item) => ({
    id: item.id,
    name: item.finalName ?? item.name,
    status: item.status,
    bytes: Math.max(0, item.bytes),
    tone: DOWNLOAD_TONES[item.status] ?? 'info',
    ...(item.reason ? { reason: label(item.reason) } : {}),
  }));

  const banner: BrowserBanner | undefined = input.error
    ? { tone: 'error', text: label(input.error) }
    : input.control === 'user'
      ? {
          tone: 'warning',
          text: `You have control${input.epoch > 0 ? ` (epoch ${input.epoch})` : ''}. The agent is paused.`,
          action: 'resume',
        }
      : page
        ? undefined
        : { tone: 'info', text: 'No page is open.' };

  const title = label(input.snapshot?.title ?? '') || (page ? hostOf(page.url) : 'Browser');

  return {
    title,
    ...(generation !== undefined ? { generation } : {}),
    address,
    ...(banner ? { banner } : {}),
    ...(input.snapshot
      ? { snapshot: { ...compileSnapshot(input.snapshot), rows } }
      : undefined),
    actions,
    downloads,
    buttons: {
      open: address.valid && !busy,
      back: page !== undefined,
      close: page !== undefined,
      resume: input.control === 'user',
      takeOver: page !== undefined && input.control === 'agent',
      screenshot: page !== undefined && input.control === 'agent' && !busy,
      importDownload: downloads.some((item) => item.status === 'completed'),
    },
    busy,
    ...(input.note ? { note: label(input.note) } : {}),
    ...(input.error ? { error: label(input.error) } : {}),
  };
}

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname || 'Browser';
  } catch {
    return 'Browser';
  }
}

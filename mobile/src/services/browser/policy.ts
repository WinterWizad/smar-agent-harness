/**
 * Browser automation policy: pure rules the in-app WebView tools enforce.
 *
 * Three jobs:
 *  1. Navigation: only http(s), no embedded credentials, and private/LAN hosts
 *     (or public hosts resolving to private IPs) are blocked until the user
 *     confirms that exact origin. Loopback is allowed for local previews.
 *  2. Element references: a ref belongs to one page generation; a navigation
 *     makes every earlier ref stale instead of silently retargeting.
 *  3. Sensitive actions: password, card/payment, OTP and CAPTCHA targets are
 *     refused (takeover required) rather than attempted. Fail closed: an
 *     uncertain field is treated as sensitive.
 *
 * The guard is a best-effort safety rail, not a security boundary against a
 * hostile page (the page shares the JS environment). It exists so the agent
 * never types a secret or submits a payment by accident.
 */
import { isPrivateHost } from '../mcp';
import { LIMITS } from '../terminal/protocol';

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '');
}

/** Loopback is allowed without confirmation: local previews and local servers. */
export function isLoopbackHost(hostname: string): boolean {
  const host = bareHost(hostname);
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host);
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

export type NavigationReason =
  | 'invalid-url'
  | 'unsupported-scheme'
  | 'credentials-in-url'
  | 'empty-host'
  | 'private-network';

export type NavigationDecision =
  | { allow: true; url: string; origin: string }
  | { allow: false; reason: NavigationReason; origin?: string; host?: string };

export interface NavigationOptions {
  /** Origins the user explicitly confirmed for this browsing session. */
  confirmedOrigins?: Iterable<string>;
  /** Addresses the hostname resolved to (the caller resolves DNS, not this module). */
  resolvedIps?: string[];
}

function originSet(origins: Iterable<string> | undefined): Set<string> {
  const set = new Set<string>();
  for (const origin of origins ?? []) {
    try {
      set.add(new URL(origin).origin);
    } catch {
      // Ignore malformed confirmations: they can never match.
    }
  }
  return set;
}

/**
 * Decide whether the browser may navigate to `raw`.
 *
 * A private host or a public host that resolves to a private address is
 * refused with `private-network` until the caller passes its origin in
 * `confirmedOrigins` (after the user approved a card bound to that origin).
 * Redirects must be checked hop by hop with `checkRedirectChain`.
 */
export function checkNavigation(raw: string, options: NavigationOptions = {}): NavigationDecision {
  let url: URL;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    return { allow: false, reason: 'invalid-url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { allow: false, reason: 'unsupported-scheme' };
  }
  if (url.username || url.password) {
    return { allow: false, reason: 'credentials-in-url' };
  }
  if (!url.hostname) {
    return { allow: false, reason: 'empty-host' };
  }

  const origin = url.origin;
  if (isLoopbackHost(url.hostname)) {
    return { allow: true, url: url.toString(), origin };
  }

  const privateByHost = isPrivateHost(url.hostname);
  const privateByAddress = (options.resolvedIps ?? []).some((ip) => isPrivateHost(ip));
  if (!privateByHost && !privateByAddress) {
    return { allow: true, url: url.toString(), origin };
  }

  if (originSet(options.confirmedOrigins).has(origin)) {
    return { allow: true, url: url.toString(), origin };
  }
  return { allow: false, reason: 'private-network', origin, host: url.hostname };
}

/** Check every hop. Returns the first denial, or the final allowed decision. */
export function checkRedirectChain(urls: string[], options: NavigationOptions = {}): NavigationDecision {
  let last: NavigationDecision = { allow: false, reason: 'invalid-url' };
  for (const url of urls) {
    last = checkNavigation(url, options);
    if (!last.allow) return last;
  }
  return last;
}

// ---------------------------------------------------------------------------
// Page generations and element references
// ---------------------------------------------------------------------------

export type RefResolution =
  | { ok: true; ref: string; generation: number }
  | { ok: false; reason: 'malformed' | 'stale' | 'unknown' };

export type IssuedRef =
  | { ok: true; ref: string; generation: number }
  | { ok: false; reason: 'cap' };

/** Generation encoded in a ref (`e<generation>:<index>`), or null when malformed. */
export function refGeneration(ref: string): number | null {
  const match = /^e(\d{1,6}):(\d{1,6})$/.exec(String(ref ?? '').trim());
  return match ? Number(match[1]) : null;
}

/**
 * Issues opaque refs for one page at a time. `nextGeneration()` is called on
 * every top-level navigation or reload and invalidates everything issued
 * before it: refs embed their generation, so an old ref is reported as stale
 * instead of resolving to a new element with the same index.
 */
export class PageRefRegistry {
  private generation = 0;
  private nextIndex = 1;
  private live = new Set<string>();

  constructor(private readonly maxRefs: number = LIMITS.browserSnapshotMaxRefs) {}

  currentGeneration(): number {
    return this.generation;
  }

  size(): number {
    return this.live.size;
  }

  nextGeneration(): number {
    this.generation += 1;
    this.nextIndex = 1;
    this.live.clear();
    return this.generation;
  }

  issue(): IssuedRef {
    if (this.live.size >= this.maxRefs) return { ok: false, reason: 'cap' };
    const ref = `e${this.generation}:${this.nextIndex}`;
    this.nextIndex += 1;
    this.live.add(ref);
    return { ok: true, ref, generation: this.generation };
  }

  resolve(ref: string): RefResolution {
    const clean = String(ref ?? '').trim();
    const generation = refGeneration(clean);
    if (generation === null) return { ok: false, reason: 'malformed' };
    if (generation !== this.generation) return { ok: false, reason: 'stale' };
    if (!this.live.has(clean)) return { ok: false, reason: 'unknown' };
    return { ok: true, ref: clean, generation };
  }
}

// ---------------------------------------------------------------------------
// Sensitive actions
// ---------------------------------------------------------------------------

export interface FieldLike {
  type?: string;
  autocomplete?: string;
  name?: string;
  id?: string;
  placeholder?: string;
  label?: string;
}

export interface ActionContext {
  /** Fields the action would type into or submit. */
  fields?: FieldLike[];
  /** Text of the button/link the action would press. */
  buttonText?: string;
  /** Visible page text, used for CAPTCHA/OTP notices. */
  pageText?: string;
}

export type SensitiveReason = 'password' | 'payment-field' | 'otp' | 'payment-action' | 'captcha';

export type GuardResult =
  | { ok: true }
  | { ok: false; reason: SensitiveReason; detail: string };

const PAYMENT_HINTS =
  /(card|cvc|cvv|security code|expir(y|ation)|iban|account number|routing|sort code|credit card|debit card)/i;
const PAYMENT_ACTION =
  /\b(pay|payment|purchase|buy now|place order|complete order|confirm order|checkout|donate)\b/i;
const OTP_HINTS = /(otp|one[- ]time|verification code|2fa|two[- ]factor|authenticator)/i;
const CAPTCHA_HINTS = /(captcha|recaptcha|hcaptcha|i'?m not a robot)/i;

function fieldBlob(field: FieldLike): string {
  return [field.name, field.id, field.placeholder, field.label, field.autocomplete]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/**
 * Refuse actions that would touch a secret or money. Returns `ok` only when
 * nothing in the target looks sensitive; anything ambiguous is refused so the
 * user takes over.
 */
export function guardAction(context: ActionContext): GuardResult {
  for (const field of context.fields ?? []) {
    const type = (field.type ?? '').toLowerCase();
    const autocomplete = (field.autocomplete ?? '').toLowerCase();
    const blob = fieldBlob(field);
    if (type === 'password' || autocomplete.includes('password')) {
      return { ok: false, reason: 'password', detail: 'Password fields are filled by you, never by the agent.' };
    }
    if (autocomplete.startsWith('cc-') || PAYMENT_HINTS.test(blob)) {
      return { ok: false, reason: 'payment-field', detail: 'Card or bank details are entered by you, never by the agent.' };
    }
    if (autocomplete === 'one-time-code' || OTP_HINTS.test(blob)) {
      return { ok: false, reason: 'otp', detail: 'One-time codes are entered by you.' };
    }
  }

  const button = (context.buttonText ?? '').toLowerCase();
  if (PAYMENT_ACTION.test(button)) {
    return { ok: false, reason: 'payment-action', detail: 'Checkout and payment buttons are pressed by you.' };
  }
  if (CAPTCHA_HINTS.test(button) || CAPTCHA_HINTS.test(context.pageText ?? '')) {
    return { ok: false, reason: 'captcha', detail: 'CAPTCHA challenges are solved by you; SMAR does not bypass them.' };
  }
  return { ok: true };
}

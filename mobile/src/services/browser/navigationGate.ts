/**
 * Navigation gate for the Browser screen.
 *
 * The agent tools and the user's address bar must follow the same policy:
 * http(s) only, no credentials, and a private/LAN origin only after the user
 * confirms that exact origin. This wraps the tested policy module and turns a
 * decision into what the screen does: open, ask, or explain.
 */
import { checkNavigation } from './policy';
import { inspectAddress } from './browserViewModel';

export type NavigationGate =
  | { kind: 'allowed'; url: string; origin: string }
  | { kind: 'confirm'; url: string; origin: string; host: string; prompt: string }
  | { kind: 'blocked'; reason: string; message: string };

const MESSAGES: Record<string, string> = {
  'invalid-url': 'Enter a valid address.',
  'unsupported-scheme': 'Only http and https addresses open here.',
  'credentials-in-url': 'Addresses with a username or password are not allowed.',
  'empty-host': 'The address has no host.',
};

export function gateNavigation(input: {
  address: string;
  confirmedOrigins?: Iterable<string>;
  resolvedIps?: string[];
}): NavigationGate {
  const decision = checkNavigation(input.address, {
    ...(input.confirmedOrigins ? { confirmedOrigins: input.confirmedOrigins } : {}),
    ...(input.resolvedIps ? { resolvedIps: input.resolvedIps } : {}),
  });
  if (decision.allow) return { kind: 'allowed', url: decision.url, origin: decision.origin };
  if (decision.reason === 'private-network') {
    const parsed = inspectAddress(input.address);
    const host = decision.host ?? decision.origin ?? 'this address';
    return {
      kind: 'confirm',
      url: parsed.valid ? parsed.url : String(input.address ?? '').trim(),
      origin: decision.origin ?? '',
      host,
      prompt: `Open ${host}? It is on your local network, so the page could reach other devices on it.`,
    };
  }
  return {
    kind: 'blocked',
    reason: decision.reason,
    message: MESSAGES[decision.reason] ?? 'This address cannot be opened.',
  };
}

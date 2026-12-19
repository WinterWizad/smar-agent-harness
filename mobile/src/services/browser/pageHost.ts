/**
 * Browser page host state.
 *
 * The page surface is supplied by the runtime (a WebView-backed component on
 * device). Until it is connected, the host must say so plainly instead of
 * showing a blank box. Pure rules, so the screen stays thin.
 */

export type PageHostKind = 'not-connected' | 'no-surface' | 'idle' | 'page';

export interface PageHostState {
  kind: PageHostKind;
  title: string;
  body: string;
  /** Mount the runtime's page surface. */
  showSurface: boolean;
  /** Offer the takeover affordance over the page. */
  canTakeOver: boolean;
  url?: string;
  generation?: number;
  control?: 'agent' | 'user';
}

export function describePageHost(input: {
  connected: boolean;
  hasSurface: boolean;
  page?: { url: string; generation: number };
  control: 'agent' | 'user';
}): PageHostState {
  if (!input.connected) {
    return {
      kind: 'not-connected',
      title: 'Browser not available here',
      body: 'The in-app page view runs in the Power build on a supported Android device. The address bar and session controls above still work when the Linux engine is connected.',
      showSurface: false,
      canTakeOver: false,
    };
  }
  if (!input.hasSurface) {
    return {
      kind: 'no-surface',
      title: 'Page view unavailable',
      body: 'The browser runtime is connected but did not provide a page view. Reopen the browser after updating.',
      showSurface: false,
      canTakeOver: false,
    };
  }
  if (!input.page) {
    return {
      kind: 'idle',
      title: 'No page open',
      body: 'Enter an address above to open a page.',
      showSurface: false,
      canTakeOver: false,
    };
  }
  return {
    kind: 'page',
    title: input.control === 'user' ? 'You have control' : 'Agent in control',
    body: input.control === 'user' ? 'The agent is paused until you give control back.' : 'You can take control at any time.',
    showSurface: true,
    canTakeOver: input.control === 'agent',
    url: input.page.url,
    generation: input.page.generation,
    control: input.control,
  };
}

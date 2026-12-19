/**
 * The page-facing side of the browser tools, as the agent runner sees it.
 *
 * Implemented by the Power WebView automation runtime. The runner enforces the
 * policy (navigation allowlist, page-generation refs, sensitive-action guard)
 * and only then calls this client. Observations returned here are untrusted
 * page data and are compiled by services/browser/snapshot.ts before the model
 * sees them.
 */
import type { RawSnapshot } from './snapshot';

export interface BrowserActionResult {
  /** Page generation after the action; used to scope element refs. */
  generation?: number;
  url?: string;
  /** Short human note ("Clicked", "Navigated", ...). */
  note?: string;
  /** Fresh page observation, when the action produced one. */
  observation?: RawSnapshot;
}

export interface BrowserScreenshot {
  /** Data URI (image/*) ready for the vision pipeline. */
  image: string;
  note?: string;
}

export interface BrowserClient {
  open(url: string): Promise<BrowserActionResult>;
  snapshot(): Promise<BrowserActionResult>;
  click(ref: string): Promise<BrowserActionResult>;
  type(ref: string, text: string, submit?: boolean): Promise<BrowserActionResult>;
  press(key: string): Promise<BrowserActionResult>;
  scroll(dx: number, dy: number): Promise<BrowserActionResult>;
  wait(ms: number): Promise<BrowserActionResult>;
  screenshot(): Promise<BrowserScreenshot>;
  back(): Promise<BrowserActionResult>;
  close(): Promise<void>;
}

import { Platform } from 'react-native';
import { setBrowserRuntime } from './runtime';
import {
  clearWebViewProfile,
  createWebViewBrowserClient,
  WebViewPageSurface,
} from './webviewRuntime';

/**
 * Installs the in-app WebView browser runtime on native devices.
 *
 * Off-device (web/Node smoke tests) leaves the runtime empty so tests stay
 * isolated from react-native-webview.
 */
export function bootBrowser(): void {
  if (Platform.OS === 'web') return;
  setBrowserRuntime({
    client: createWebViewBrowserClient(),
    PageSurface: WebViewPageSurface,
    clearProfile: clearWebViewProfile,
  });
}

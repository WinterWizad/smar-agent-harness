import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { BrowserActionResult, BrowserClient, BrowserScreenshot } from './client';
import type { BrowserPageSurface, BrowserPageSurfaceProps } from './pageSurface';
import type { RawSnapshot } from './snapshot';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

let activeWebView: any = null;
let currentUrl = '';
let generation = 0;
let callSeq = 0;
const pendingCalls = new Map<string, PendingCall>();

function nextGeneration(): number {
  generation += 1;
  return generation;
}

function resolvePending(id: string, payload: unknown, error?: string): void {
  const entry = pendingCalls.get(id);
  if (!entry) return;
  pendingCalls.delete(id);
  clearTimeout(entry.timer);
  if (error) {
    entry.reject(new Error(error));
  } else {
    entry.resolve(payload);
  }
}

function evalInWebView<T>(script: string, timeoutMs = 4000): Promise<T> {
  if (!activeWebView) {
    return Promise.reject(new Error('WebView surface is not mounted.'));
  }
  const id = `call_${++callSeq}`;
  const wrapped = `
    (function() {
      try {
        var result = (function() { ${script} })();
        window.ReactNativeWebView.postMessage(JSON.stringify({ id: ${JSON.stringify(id)}, result: result }));
      } catch (err) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ id: ${JSON.stringify(id)}, error: String(err && err.message ? err.message : err) }));
      }
    })();
    true;
  `;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingCalls.delete(id);
      reject(new Error('WebView script timed out.'));
    }, timeoutMs);
    pendingCalls.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });
    activeWebView?.injectJavaScript(wrapped);
  });
}

const SNAPSHOT_SCRIPT = `
  var nodes = [];
  var interactive = document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"]');
  for (var i = 0; i < interactive.length && nodes.length < 60; i++) {
    var el = interactive[i];
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    var ref = 'e' + (nodes.length + 1);
    el.setAttribute('data-smar-ref', ref);
    var label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('value') || el.tagName).trim().slice(0, 80);
    nodes.push({
      ref: ref,
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      name: label,
      tag: el.tagName.toLowerCase()
    });
  }
  return {
    title: document.title || '',
    url: window.location.href,
    text: (document.body ? document.body.innerText : '').slice(0, 4000),
    nodes: nodes
  };
`;

export const WebViewPageSurface: BrowserPageSurface = function WebViewPageSurface({
  url,
  control,
  onTakeOver,
  onLoaded,
  onLoadError,
}: BrowserPageSurfaceProps) {
  const ref = useRef<any>(null);
  const NativeWebView = WebView as unknown as React.ComponentType<any>;

  useEffect(() => {
    activeWebView = ref.current;
    currentUrl = url;
    return () => {
      if (activeWebView === ref.current) {
        activeWebView = null;
      }
    };
  }, [url]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as {
        id?: string;
        result?: unknown;
        error?: string;
      };
      if (data.id) {
        resolvePending(data.id, data.result, data.error);
      }
    } catch {
      // Ignore non-JSON messages from page scripts.
    }
  };

  return (
    <View
      style={styles.container}
      onTouchStart={() => {
        if (control === 'agent') onTakeOver();
      }}
    >
      <NativeWebView
        ref={ref}
        source={{ uri: url }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        onMessage={handleMessage}
        onLoadEnd={(e: { nativeEvent: { url?: string } }) => {
          currentUrl = e.nativeEvent.url || url;
          onLoaded?.();
        }}
        onError={(e: { nativeEvent: { description?: string } }) => {
          onLoadError?.(e.nativeEvent.description || 'Failed to load page.');
        }}
      />
    </View>
  );
};

export function createWebViewBrowserClient(): BrowserClient {
  return {
    async open(url: string): Promise<BrowserActionResult> {
      currentUrl = url;
      const gen = nextGeneration();
      if (activeWebView) {
        await evalInWebView(`window.location.href = ${JSON.stringify(url)}; return true;`).catch(() => undefined);
      }
      return { url, generation: gen, note: 'Navigated' };
    },

    async snapshot(): Promise<BrowserActionResult> {
      const gen = nextGeneration();
      const observation = await evalInWebView<RawSnapshot>(SNAPSHOT_SCRIPT).catch(() => undefined);
      return {
        generation: gen,
        url: currentUrl,
        note: observation ? 'Snapshot captured' : 'Page not ready',
        ...(observation ? { observation } : {}),
      };
    },

    async click(ref: string): Promise<BrowserActionResult> {
      await evalInWebView(`
        var el = document.querySelector('[data-smar-ref=' + ${JSON.stringify(ref)} + ']');
        if (!el) throw new Error('Element not found: ' + ${JSON.stringify(ref)});
        el.click();
        return true;
      `);
      return { generation: nextGeneration(), url: currentUrl, note: `Clicked ${ref}` };
    },

    async type(ref: string, text: string, submit?: boolean): Promise<BrowserActionResult> {
      await evalInWebView(`
        var el = document.querySelector('[data-smar-ref=' + ${JSON.stringify(ref)} + ']');
        if (!el) throw new Error('Element not found: ' + ${JSON.stringify(ref)});
        el.focus();
        el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (${Boolean(submit)} && el.form) el.form.submit();
        return true;
      `);
      return { generation: nextGeneration(), url: currentUrl, note: `Typed into ${ref}` };
    },

    async press(key: string): Promise<BrowserActionResult> {
      await evalInWebView(`
        var target = document.activeElement || document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }));
        target.dispatchEvent(new KeyboardEvent('keyup', { key: ${JSON.stringify(key)}, bubbles: true }));
        return true;
      `);
      return { generation: nextGeneration(), url: currentUrl, note: `Pressed ${key}` };
    },

    async scroll(dx: number, dy: number): Promise<BrowserActionResult> {
      await evalInWebView(`window.scrollBy(${Number(dx) || 0}, ${Number(dy) || 0}); return true;`);
      return { generation: nextGeneration(), url: currentUrl, note: 'Scrolled' };
    },

    async wait(ms: number): Promise<BrowserActionResult> {
      const clamped = Math.max(0, Math.min(ms, 10000));
      await new Promise((resolve) => setTimeout(resolve, clamped));
      return { generation, url: currentUrl, note: `Waited ${clamped}ms` };
    },

    async screenshot(): Promise<BrowserScreenshot> {
      throw new Error('In-app WebView screenshot capture is not supported.');
    },

    async back(): Promise<BrowserActionResult> {
      activeWebView?.goBack();
      return { generation: nextGeneration(), url: currentUrl, note: 'Navigated back' };
    },

    async close(): Promise<void> {
      currentUrl = '';
      generation = 0;
    },
  };
}

export async function clearWebViewProfile(): Promise<void> {
  if (!activeWebView) return;
  await evalInWebView(`
    try { localStorage.clear(); } catch (e) {}
    try { sessionStorage.clear(); } catch (e) {}
    return true;
  `).catch(() => undefined);
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 360,
  },
  webview: {
    flex: 1,
    minHeight: 360,
  },
});

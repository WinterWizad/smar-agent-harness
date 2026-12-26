/**
 * Root-level persistent host for the single in-app WebView surface.
 *
 * Keeps the WebView mounted when the user switches between Chat and Browser
 * so agent automation continues without losing page state or cookies. When
 * BrowserScreen is visible, positions the surface over BrowserScreen's page
 * slot; otherwise keeps it hidden-but-alive off-screen.
 */
import React, { useEffect, useState } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import { browserStore, type BrowserStoreSnapshot } from '../services/browser/browserStore';
import { getBrowserRuntime } from '../services/browser/runtime';

export function PersistentBrowserHost() {
  const [snap, setSnap] = useState<BrowserStoreSnapshot>(() => browserStore.getSnapshot());

  useEffect(() => {
    return browserStore.subscribe(() => {
      setSnap(browserStore.getSnapshot());
    });
  }, []);

  const PageSurface = getBrowserRuntime().PageSurface;
  if (!PageSurface) return null;

  // Avoid allocating a WebView on cold start until BrowserScreen opens or a URL is loaded.
  if (!snap.browserScreenVisible && !snap.session.url) {
    return null;
  }

  const visible = snap.browserScreenVisible && snap.surfaceLayout !== null;
  const layout = snap.surfaceLayout;
  const windowSize = Dimensions.get('window');
  const hiddenWidth = Math.max(360, Math.round(windowSize.width));
  const hiddenHeight = Math.max(540, Math.round(windowSize.height - 140));

  return (
    <View
      pointerEvents={visible ? 'auto' : 'none'}
      style={
        visible && layout
          ? [
              styles.visible,
              {
                left: layout.x,
                top: layout.y,
                width: layout.width,
                height: layout.height,
              },
            ]
          : [styles.hidden, { width: hiddenWidth, height: hiddenHeight }]
      }
    >
      <PageSurface
        url={snap.session.url}
        control={snap.owner}
        onTakeOver={() => browserStore.takeOver(true)}
        onLoaded={() => {}}
        onLoadError={(message) => browserStore.applyError(message)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  visible: {
    position: 'absolute',
    zIndex: 20,
    overflow: 'hidden',
  },
  hidden: {
    position: 'absolute',
    left: -4000,
    top: 0,
    // Keep non-zero viewport and non-zero alpha so Android System WebView
    // does not pause JS timers or collapse layout metrics while in Chat.
    opacity: 0.01,
  },
});

/**
 * Root-level persistent host for the single in-app WebView surface.
 *
 * Keeps the WebView mounted when the user switches between Chat and Browser
 * so agent automation continues without losing page state or cookies. When
 * BrowserScreen is visible, positions the surface over BrowserScreen's page
 * slot; otherwise keeps it hidden-but-alive off-screen.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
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
          : styles.hidden
      }
    >
      <PageSurface
        url={snap.session.url}
        control={{ owner: snap.owner, epoch: snap.epoch }}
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
    left: -9999,
    top: -9999,
    width: 1,
    height: 1,
    opacity: 0,
  },
});

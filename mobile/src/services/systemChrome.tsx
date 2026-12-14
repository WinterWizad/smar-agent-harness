import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { requireNativeModule } from 'expo';
import * as SystemUI from 'expo-system-ui';

/**
 * The phone's own chrome is part of the frame the user is looking at.
 *
 * A white strip under the watch kills the whole thing, and Android will not
 * let a running app recolour that strip: the colour is baked into the host's
 * theme (Expo Go's is white) and the runtime API can only tint the buttons.
 * So in device mode the bar is put away and the watch owns the entire screen
 * - the app's own band along the bottom does the navigating, and the chat
 * screen carries its own back chevron.
 *
 * Hiding the bar leaves the window's own background showing under the band,
 * so that is painted to the watch's charcoal as well.
 *
 * Outside device mode the bar comes back and everything follows the theme, so
 * the standard app is untouched.
 */
export function SystemNavigationBar({
  dark,
  deviceFace,
}: {
  dark: boolean;
  deviceFace: boolean;
}) {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let nav: any = null;
    try {
      nav = requireNativeModule('ExpoNavigationBar');
    } catch {
      nav = null;
    }
    const go = async () => {
      try {
        await nav?.setHidden(deviceFace);
      } catch {
        // A host without the module keeps its own bar. The app still works.
      }
      try {
        await nav?.setStyle(deviceFace || dark ? 'dark' : 'light');
      } catch {
        // Same: the button tint is a nicety, not a requirement.
      }
      try {
        await SystemUI.setBackgroundColorAsync(
          deviceFace ? '#0d1012' : dark ? '#000000' : '#ffffff'
        );
      } catch {
        // The window background keeps the host's colour. Nothing breaks.
      }
    };
    go();
  }, [dark, deviceFace]);

  return null;
}

import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { requireNativeModule } from 'expo';

/**
 * The phone's own navigation bar is part of the frame the user is looking at.
 *
 * A white strip under the watch kills the whole thing, and Android will not
 * let a running app recolour that strip: the colour is baked into the host's
 * theme (Expo Go's is white) and the runtime API can only tint the buttons.
 * So in device mode the bar is put away and the watch owns the entire screen
 * - the app's own band along the bottom does the navigating, and the chat
 * screen carries its own back chevron.
 *
 * Outside device mode the bar comes back and is tinted to match the theme, so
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
    let mod: any = null;
    try {
      mod = requireNativeModule('ExpoNavigationBar');
    } catch (e) {
      console.log('[navbar] module missing: ' + String(e));
      return;
    }
    console.log('[navbar] module keys: ' + Object.keys(mod).join(','));
    const go = async () => {
      try {
        await mod.setHidden(deviceFace);
        console.log('[navbar] setHidden(' + deviceFace + ') ok');
      } catch (e) {
        console.log('[navbar] setHidden failed: ' + String(e));
      }
      try {
        await mod.setStyle(deviceFace || dark ? 'dark' : 'light');
        console.log('[navbar] setStyle ok');
      } catch (e) {
        console.log('[navbar] setStyle failed: ' + String(e));
      }
      try {
        const v = await mod.getVisibilityAsync();
        console.log('[navbar] visible=' + v);
      } catch (e) {
        console.log('[navbar] getVisibility failed: ' + String(e));
      }
    };
    go();
  }, [dark, deviceFace]);

  return null;
}

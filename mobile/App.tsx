import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  NavigationContainer,
  DefaultTheme,
  DarkTheme,
  createNavigationContainerRef,
} from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { AppStoreProvider, useStore } from './src/store/AppStore';
import { ThemeProvider, useTheme } from './src/theme';
import { RootNavigator, type RootStackParamList } from './src/navigation';
import { SystemNavigationBar } from './src/services/systemChrome';
import { POWER_BUILD } from './src/lib/buildFlavor';
import { bootTerminal } from './src/services/terminal/terminalBoot';
import { bootBrowser } from './src/services/browser/browserBoot';
import {
  executeNotificationAction,
  parseNotificationResponse,
  registerNotificationCategories,
} from './src/services/notifications';

const navigationRef = createNavigationContainerRef<RootStackParamList>();

export default function App() {
  return (
    <SafeAreaProvider>
      <AppStoreProvider>
        <ThemedApp />
      </AppStoreProvider>
    </SafeAreaProvider>
  );
}

function ThemedApp() {
  const { state, setSetting, toastMessage, ready } = useStore();
  // Device mode is the watch: its face is dark, so the whole chrome follows it.
  const deviceFace = (state.settings.omniEffects ?? true) && (state.settings.deviceMode ?? false);
  return (
    <ThemeProvider
      mode={deviceFace ? 'dark' : state.settings.theme}
      setMode={(next) => setSetting('theme', next)}
      energy={state.settings.energy}
      omni={state.settings.omniEffects}
    >
      <AppContent ready={ready} toastMessage={toastMessage} deviceFace={deviceFace} />
    </ThemeProvider>
  );
}

function AppContent({
  ready,
  toastMessage,
  deviceFace,
}: {
  ready: boolean;
  toastMessage: string | null;
  deviceFace: boolean;
}) {
  const { colors, dark } = useTheme();
  const { state, update, showToast } = useStore();
  // The last notification response must be handled once, even though this
  // effect re-subscribes whenever app state changes.
  const handledNotificationRef = useRef<string | null>(null);

  useEffect(() => {
    void registerNotificationCategories();
    // Power only: bind the engine once and publish the runtime for the screens.
    if (POWER_BUILD) {
      void bootTerminal();
      bootBrowser();
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    const handleResponse = (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response) return;
      const raw = response as any;
      const responseKey = `${raw.notification?.request?.identifier ?? ''}:${raw.actionIdentifier ?? ''}`;
      if (handledNotificationRef.current === responseKey) return;
      handledNotificationRef.current = responseKey;
      const parsed = parseNotificationResponse(raw);
      void executeNotificationAction(parsed, {
        onOpenChat: (agentId, kind) => {
          if (!navigationRef.isReady()) return;
          if (agentId && state.agents.some((a) => a.id === agentId)) {
            navigationRef.navigate('Chat', { agentId });
            return;
          }
          if (kind === 'reminder') {
            navigationRef.navigate('Jobs');
          }
        },
        onCompleteReminder: (reminderId, title) => {
          update((draft) => {
            if (!draft.reminders?.length) return;
            draft.reminders = draft.reminders.filter((r) =>
              reminderId ? r.id !== reminderId : r.title !== title,
            );
          });
        },
        onNotice: (msg) => showToast(msg),
      });
    };

    const sub = Notifications.addNotificationResponseReceivedListener(handleResponse);
    void Notifications.getLastNotificationResponseAsync()
      .then((last) => {
        if (last) handleResponse(last);
      })
      .catch(() => undefined);

    return () => {
      sub.remove();
    };
  }, [ready, state.agents, update, showToast]);

  const navigationTheme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.canvas,
        card: colors.canvas,
        text: colors.text,
        border: colors.line,
        primary: colors.accent,
      },
    };
  }, [colors, dark]);

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: 0.8, color: colors.text }}>SMAR</Text>
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>Small Harness</Text>
      </View>
    );
  }

  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <SystemNavigationBar dark={dark} deviceFace={deviceFace} />
      <NavigationContainer ref={navigationRef} theme={navigationTheme}>
        <RootNavigator />
      </NavigationContainer>
      <Toast message={toastMessage} />
    </>
  );
}

function Toast({ message }: { message: string | null }) {
  const { colors } = useTheme();
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: message ? 1 : 0,
      duration: 180,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [message, opacity]);

  if (!message) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.toast,
        {
          backgroundColor: colors.text,
          opacity,
          transform: [
            { translateY: opacity.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
          ],
        },
      ]}
    >
      <Text style={{ color: colors.canvas, fontSize: 13, textAlign: 'center' }}>{message}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 100,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
});

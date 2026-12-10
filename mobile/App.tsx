import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { AppStoreProvider, useStore } from './src/store/AppStore';
import { ThemeProvider, useTheme } from './src/theme';
import { RootNavigator } from './src/navigation';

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
  return (
    <ThemeProvider mode={state.settings.theme} setMode={(next) => setSetting('theme', next)}>
      <AppContent ready={ready} toastMessage={toastMessage} />
    </ThemeProvider>
  );
}

function AppContent({ ready, toastMessage }: { ready: boolean; toastMessage: string | null }) {
  const { colors, dark } = useTheme();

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
      <NavigationContainer theme={navigationTheme}>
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
      useNativeDriver: true,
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

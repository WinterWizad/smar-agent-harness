import React, { createContext, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';

export interface Palette {
  canvas: string;
  soft: string;
  soft2: string;
  text: string;
  text2: string;
  muted: string;
  line: string;
  lineStrong: string;
  accent: string;
  onAccent: string;
  badge: string;
  bubbleMe: string;
  bubbleMeText: string;
  bubbleAgent: string;
  bubbleAgentText: string;
  scrim: string;
  success: string;
}

export const lightPalette: Palette = {
  canvas: '#ffffff',
  soft: '#f5f5f5',
  soft2: '#e5e7eb',
  text: '#101828',
  text2: '#4a5565',
  muted: '#676767',
  line: '#e5e7eb',
  lineStrong: '#d4d4d4',
  accent: '#e42b0c',
  onAccent: '#ffffff',
  badge: '#e42b0c',
  bubbleMe: '#101828',
  bubbleMeText: '#ffffff',
  bubbleAgent: '#f5f5f5',
  bubbleAgentText: '#101828',
  scrim: 'rgba(16, 24, 40, 0.42)',
  success: '#157f3c',
};

export const darkPalette: Palette = {
  canvas: '#000000',
  soft: '#1f1f1f',
  soft2: '#364153',
  text: '#f5f5f5',
  text2: '#d4d4d4',
  muted: '#99a1af',
  line: '#364153',
  lineStrong: '#676767',
  accent: '#e42b0c',
  onAccent: '#ffffff',
  badge: '#e42b0c',
  bubbleMe: '#f5f5f5',
  bubbleMeText: '#101828',
  bubbleAgent: '#1f1f1f',
  bubbleAgentText: '#f5f5f5',
  scrim: 'rgba(0, 0, 0, 0.6)',
  success: '#86efac',
};

export const radius = 8;
export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 };

export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '600' as const, letterSpacing: -0.6 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '600' as const, letterSpacing: -0.4 },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '600' as const, letterSpacing: -0.2 },
  body: { fontSize: 16, lineHeight: 24, letterSpacing: -0.1 },
  meta: { fontSize: 14, lineHeight: 20, letterSpacing: 0 },
  label: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.6,
    fontWeight: '600' as const,
    textTransform: 'uppercase' as const,
  },
};

export const themes: Record<string, { bg: string; fg: string }> = {
  slate: { bg: '#101828', fg: '#ffffff' },
  ocean: { bg: '#0ea5e9', fg: '#ffffff' },
  forest: { bg: '#22c55e', fg: '#ffffff' },
  dusk: { bg: '#ec4899', fg: '#ffffff' },
  sand: { bg: '#eab308', fg: '#101828' },
  midnight: { bg: '#4f46e5', fg: '#ffffff' },
  moss: { bg: '#84cc16', fg: '#ffffff' },
  flint: { bg: '#f97316', fg: '#ffffff' },
  pearl: { bg: '#f1f5f9', fg: '#101828' },
  ember: { bg: '#ef4444', fg: '#ffffff' },
};

export type ThemeMode = 'system' | 'light' | 'dark';

interface ThemeContextValue {
  colors: Palette;
  dark: boolean;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  colors: lightPalette,
  dark: false,
  mode: 'light',
  setMode: () => {},
});

export function ThemeProvider({
  mode,
  setMode,
  children,
}: {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  children: React.ReactNode;
}) {
  const system = useColorScheme();
  const isDark = mode === 'system' ? system === 'dark' : mode === 'dark';
  const value = useMemo<ThemeContextValue>(
    () => ({
      colors: isDark ? darkPalette : lightPalette,
      dark: isDark,
      mode,
      setMode,
    }),
    [isDark, mode, setMode],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme, radius, space } from '../theme';
import { Button } from './ui';
import type { PageHostState } from '../services/browser/pageHost';
import type { BrowserPageSurface } from '../services/browser/pageSurface';

/**
 * The page area of the browser tab.
 *
 * It mounts the runtime's page surface (on device: Android System WebView)
 * when one is connected, and otherwise states clearly why there is no page
 * view. No WebView dependency is imported here, so the normal build and the
 * web/desktop smoke checks stay unaffected.
 */
export function BrowserPageHost({
  state,
  surface: Surface,
  onTakeOver,
}: {
  state: PageHostState;
  surface?: BrowserPageSurface;
  onTakeOver(): void;
}) {
  const { colors } = useTheme();

  if (!state.showSurface || !Surface || !state.url) {
    return (
      <View style={[styles.card, { backgroundColor: colors.soft, borderColor: colors.line }]}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{state.title}</Text>
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4, lineHeight: 18 }}>{state.body}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.surface, { borderColor: colors.line }]}>
      <Surface
        url={state.url}
        {...(state.generation !== undefined ? { generation: state.generation } : {})}
        control={state.control ?? 'agent'}
        onTakeOver={onTakeOver}
      />
      {state.canTakeOver ? (
        <Button
          label="Take control"
          variant="ghost"
          small
          onPress={onTakeOver}
          style={styles.overlay}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    padding: 12,
    marginTop: space.sm,
  },
  surface: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    overflow: 'hidden',
    marginTop: space.sm,
    minHeight: 160,
  },
  overlay: {
    position: 'absolute',
    right: 8,
    top: 8,
    opacity: 0.92,
  },
});

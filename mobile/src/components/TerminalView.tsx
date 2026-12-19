import React from 'react';
import { Platform, Pressable, ScrollView, Text, View, StyleSheet, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { space, useTheme } from '../theme';
import { followsAfterScroll, splitGapMarkers } from '../services/terminal/scrollback';

/**
 * Text terminal view. Bounded scrollback, monospace, gap markers highlighted,
 * and auto-scroll that pauses while the user reads older output. A future
 * xterm.js WebView can replace it behind the same renderer commands without
 * changing the protocol.
 */
export function TerminalView({
  text,
  status,
  statusTone = 'ok',
}: {
  text: string;
  status?: string;
  statusTone?: 'ok' | 'warning';
}) {
  const { colors } = useTheme();
  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [following, setFollowing] = React.useState(true);
  const segments = React.useMemo(() => splitGapMarkers(text), [text]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distance = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    setFollowing(followsAfterScroll(distance));
  };

  const jumpToLatest = () => {
    setFollowing(true);
    scroller.current?.scrollToEnd({ animated: true });
  };

  return (
    <View style={{ marginTop: space.sm }}>
      <ScrollView
        ref={scroller}
        onScroll={onScroll}
        scrollEventThrottle={64}
        onContentSizeChange={() => {
          if (following) scroller.current?.scrollToEnd({ animated: false });
        }}
        style={styles.frame}
        contentContainerStyle={{ padding: 10 }}
      >
        <Text selectable style={styles.output}>
          {segments.length === 0
            ? 'No output yet.'
            : segments.map((segment, index) =>
                segment.kind === 'gap' ? (
                  <Text key={index} style={{ color: colors.accent }}>
                    {segment.text}
                  </Text>
                ) : (
                  <Text key={index}>{segment.text}</Text>
                ),
              )}
        </Text>
      </ScrollView>
      <View style={styles.footer}>
        {status ? (
          <Text style={{ flex: 1, fontSize: 11, color: statusTone === 'warning' ? colors.accent : colors.muted }}>
            {status}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {!following ? (
          <Pressable accessibilityRole="button" onPress={jumpToLatest} hitSlop={8}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.accent }}>Jump to latest ↓</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    maxHeight: 320,
    minHeight: 120,
    borderRadius: 10,
    backgroundColor: '#0b0b0b',
  },
  output: {
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    fontSize: 12,
    lineHeight: 17,
    color: '#e6e6e6',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
});

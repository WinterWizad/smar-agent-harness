import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { radius, useTheme } from '../theme';
import {
  TERMINAL_KEYS,
  applyModifiers,
  nextModifiers,
  type StickyModifiers,
} from '../services/terminal/keys';

/**
 * Extra keys a phone keyboard cannot send. Ctrl/Alt are sticky and modify the
 * next key press (see services/terminal/keys.ts).
 */
export function TerminalKeyRow({ onKey }: { onKey: (sequence: string) => void }) {
  const { colors } = useTheme();
  const [modifiers, setModifiers] = useState<StickyModifiers>({ ctrl: false, alt: false });
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      contentContainerStyle={{ gap: 6, paddingVertical: 8 }}
    >
      {TERMINAL_KEYS.map((key) => {
        const active = key.sticky ? modifiers[key.sticky] : false;
        return (
          <Pressable
            key={key.id}
            accessibilityRole="button"
            accessibilityLabel={key.sticky ? `${key.label} modifier` : key.label}
            accessibilityState={key.sticky ? { selected: active } : undefined}
            onPress={() => {
              if (key.sticky) {
                setModifiers((current) => nextModifiers(current, key));
                return;
              }
              const sequence = applyModifiers(key.sequence, modifiers);
              setModifiers({ ctrl: false, alt: false });
              onKey(sequence);
            }}
            style={[
              styles.key,
              {
                backgroundColor: active ? colors.accent : colors.soft,
                borderColor: active ? colors.accent : colors.line,
              },
            ]}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#fff' : colors.text }}>
              {key.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  key: {
    minWidth: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

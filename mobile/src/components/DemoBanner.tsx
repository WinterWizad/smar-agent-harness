import React from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { clearDemoData, hasDemoData } from '../lib/actions';
import { DEMO_NOTICE_TEXT } from '../data/seed';

/** Notice shown while seed/demo content is still in the workspace. */
export function DemoBanner() {
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  if (!hasDemoData(state)) return null;

  const confirmClear = () => {
    Alert.alert(
      'Clear demo data?',
      'This removes the sample helpers, files and chats. Your own helpers, files and chats stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear demo data',
          style: 'destructive',
          onPress: () => {
            update((draft) => clearDemoData(draft));
            showToast('Demo data cleared');
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.banner, { backgroundColor: colors.soft, borderColor: colors.line }]}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <Ionicons name="information-circle-outline" size={18} color={colors.text2} style={{ marginTop: 1 }} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.text }]}>Demo data</Text>
          <Text style={[styles.copy, { color: colors.text2 }]}>{DEMO_NOTICE_TEXT}</Text>
        </View>
      </View>
      <Pressable
        onPress={confirmClear}
        accessibilityRole="button"
        accessibilityLabel="Clear demo data"
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: colors.text, opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <Text style={[styles.buttonLabel, { color: colors.canvas }]}>Clear demo data</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.md,
    marginTop: space.sm,
    gap: space.sm,
  },
  title: { fontSize: 13, fontWeight: '700' },
  copy: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  button: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius,
  },
  buttonLabel: { fontSize: 13, fontWeight: '600' },
});

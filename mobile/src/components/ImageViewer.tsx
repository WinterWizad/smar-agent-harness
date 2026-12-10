import React from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';

export function ImageViewer({
  uri,
  title,
  onClose,
}: {
  uri: string | null;
  title?: string;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={Boolean(uri)} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.root, { backgroundColor: 'rgba(0,0,0,0.96)' }]}>
        <View style={[styles.bar, { paddingTop: Math.max(insets.top, 8) }]}>
          <Text style={[styles.title, { color: '#fff' }]} numberOfLines={1}>{title ?? ''}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close image" onPress={onClose} hitSlop={12} style={styles.close}>
            <Ionicons name="close" size={26} color="#fff" />
          </Pressable>
        </View>
        <Pressable style={styles.body} onPress={onClose} accessibilityLabel="Tap to close">
          {uri ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="contain" /> : null}
        </Pressable>
        <Text style={[styles.hint, { color: colors.muted, paddingBottom: Math.max(insets.bottom, 12) }]}>Tap image to close</Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8 },
  title: { flex: 1, fontSize: 14, fontWeight: '600' },
  close: { padding: 4 },
  body: { flex: 1 },
  hint: { textAlign: 'center', fontSize: 12 },
});

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, radius, space } from '../theme';
import { Button, SectionLabel } from './ui';
import type { BrowserViewModel, SnapshotRow, Tone } from '../services/browser/browserViewModel';

/**
 * Browser chrome: address bar, controls, banner, page outline, actions and
 * downloads. It renders the tested BrowserViewModel and reports intents; it
 * never talks to the WebView or decides policy itself.
 */
export interface BrowserChromeProps {
  view: BrowserViewModel;
  addressDraft: string;
  connected: boolean;
  onAddressChange(value: string): void;
  onOpen(): void;
  onBack(): void;
  onClose(): void;
  onResume(): void;
  onTakeOver(): void;
  onScreenshot(): void;
  onRefresh(): void;
  onImportDownload?(id: string): void;
  onDiscardDownload?(id: string): void;
  upload?: { label: string; disabled?: boolean; onPress(): void };
  /** The page host goes here: between the chrome and the page outline. */
  children?: React.ReactNode;
}

const KIND_ICON: Record<SnapshotRow['kind'], string> = {
  link: '↗',
  button: '▭',
  input: '⌨',
  iframe: '▣',
};

export function BrowserChrome({
  view,
  addressDraft,
  connected,
  onAddressChange,
  onOpen,
  onBack,
  onClose,
  onResume,
  onTakeOver,
  onScreenshot,
  onRefresh,
  onImportDownload,
  onDiscardDownload,
  upload,
  children,
}: BrowserChromeProps) {
  const { colors } = useTheme();
  const tone = (value: Tone) =>
    value === 'ok' ? colors.success : value === 'info' ? colors.muted : colors.accent;

  return (
    <View style={{ padding: space.md }}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 20, fontWeight: '600', color: colors.text }} numberOfLines={1}>
            {view.title}
          </Text>
          <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>
            {connected ? 'In-app browser' : 'Browser runtime not connected'}
            {view.generation !== undefined ? ` · page ${view.generation}` : ''}
          </Text>
        </View>
        {view.busy ? <ActivityIndicator color={colors.accent} /> : null}
      </View>

      <View style={styles.addressRow}>
        <TextInput
          value={addressDraft}
          onChangeText={onAddressChange}
          onSubmitEditing={onOpen}
          placeholder="Type a web address"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Address"
          style={[
            styles.address,
            {
              borderColor: view.address.valid ? colors.line : colors.accent,
              color: colors.text,
              backgroundColor: colors.soft,
            },
          ]}
        />
        <Button label="Open" variant="primary" disabled={!view.buttons.open} onPress={onOpen} />
      </View>
      {addressDraft && !view.address.valid && view.address.reason ? (
        <Text style={{ fontSize: 11, color: colors.accent, marginTop: 4 }}>{view.address.reason}</Text>
      ) : null}

      <View style={styles.controls}>
        <Button label="Back" variant="ghost" small disabled={!view.buttons.back} onPress={onBack} />
        <Button label="Reload" variant="ghost" small disabled={!connected} onPress={onRefresh} />
        <Pressable
          onPress={onClose}
          disabled={!view.buttons.close}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          style={({ pressed }) => ({
            minWidth: 36,
            minHeight: 36,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: !view.buttons.close ? 0.35 : pressed ? 0.6 : 1,
          })}
        >
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
        {view.buttons.screenshot ? (
          <Button label="Screenshot" variant="ghost" small onPress={onScreenshot} />
        ) : null}
        {view.buttons.takeOver ? (
          <Button label="Take control" variant="ghost" small onPress={onTakeOver} />
        ) : null}
        {view.buttons.resume ? (
          <Button label="Let helper continue" variant="ghost" small onPress={onResume} />
        ) : null}
        {upload ? (
          <Button label={upload.label} variant="ghost" small disabled={upload.disabled} onPress={upload.onPress} />
        ) : null}
      </View>

      {view.banner && !(view.generation === undefined && view.banner.text === 'No page is open.') ? (
        <View
          style={[
            styles.banner,
            { backgroundColor: colors.soft, borderLeftColor: tone(view.banner.tone) },
          ]}
        >
          <Text style={{ fontSize: 12, color: colors.text2, lineHeight: 18 }}>{view.banner.text}</Text>
          {view.banner.action === 'resume' ? (
            <Button label="Give control back" variant="ghost" small onPress={onResume} style={{ marginTop: 4 }} />
          ) : null}
        </View>
      ) : null}

      {view.note ? (
        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 6 }}>{view.note}</Text>
      ) : null}
      {view.error ? (
        <Text style={{ fontSize: 12, color: colors.accent, marginTop: 6, lineHeight: 17 }}>{view.error}</Text>
      ) : null}

      {children}

      {view.snapshot ? (
        <>
          <SectionLabel>Page</SectionLabel>
          <Text style={{ fontSize: 12, color: colors.text2, lineHeight: 18 }} numberOfLines={4}>
            {view.snapshot.text || '(no visible text)'}
          </Text>
          {view.snapshot.rows.map((row, index) => (
            <View key={`${row.kind}-${row.ref ?? index}`} style={styles.row}>
              <Text style={{ width: 16, fontSize: 12, color: colors.muted }}>{KIND_ICON[row.kind]}</Text>
              <Text
                style={{
                  flex: 1,
                  fontSize: 12,
                  color: row.disabled || row.stale ? colors.muted : colors.text2,
                  textDecorationLine: row.disabled ? 'line-through' : 'none',
                }}
                numberOfLines={2}
              >
                {row.label}
                {row.ref ? ` · ${row.ref}` : ''}
              </Text>
              {row.sensitive ? (
                <Text style={{ fontSize: 10, color: colors.accent, fontWeight: '600' }}>needs you</Text>
              ) : null}
              {row.stale ? (
                <Text style={{ fontSize: 10, color: colors.muted }}>stale</Text>
              ) : null}
            </View>
          ))}
        </>
      ) : null}

      {view.actions.length ? (
        <>
          <SectionLabel>Helper actions</SectionLabel>
          {view.actions.map((action) => (
            <View key={action.id} style={styles.row}>
              <Text style={{ flex: 1, fontSize: 12, color: colors.text2 }}>
                {action.tool} · {action.state}
              </Text>
              <Text style={{ fontSize: 11, color: tone(action.tone) }}>{Math.round(action.ageMs / 1000)}s</Text>
            </View>
          ))}
        </>
      ) : null}

      {view.downloads.length ? (
        <>
          <SectionLabel>Downloads</SectionLabel>
          {view.downloads.map((download) => (
            <View key={download.id} style={{ marginTop: 6 }}>
              <View style={styles.row}>
                <Text style={{ flex: 1, fontSize: 12, color: colors.text2 }} numberOfLines={1}>
                  {download.name}
                </Text>
                <Text style={{ fontSize: 11, color: tone(download.tone) }}>
                  {download.status} · {Math.max(1, Math.round(download.bytes / 1024))} KB
                </Text>
              </View>
              {download.reason ? (
                <Text style={{ fontSize: 11, color: colors.muted }}>{download.reason}</Text>
              ) : null}
              {download.status === 'completed' ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                  {onImportDownload ? (
                    <Button label="Import" variant="ghost" small onPress={() => onImportDownload(download.id)} />
                  ) : null}
                  {onDiscardDownload ? (
                    <Button label="Discard" variant="ghost" small onPress={() => onDiscardDownload(download.id)} />
                  ) : null}
                </View>
              ) : null}
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: space.md,
  },
  address: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: space.sm,
  },
  banner: {
    borderLeftWidth: 3,
    borderRadius: radius,
    padding: 10,
    marginTop: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
});

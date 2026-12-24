import React from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';
import { useTheme, radius, space, themes, type Palette } from '../theme';
import type { Agent } from '../types';

const PORTRAITS: Record<string, number> = {
  // Senku keys point at the -v3 file: re-encoded copy of the v2 art under a
  // fresh filename so Metro/Expo Go mint a new asset id and the on-device
  // image cache (which kept serving the old dark-haired v1 by asset id)
  // cannot serve the stale picture. See DEVICE-QA row 15.
  'portrait-senku.jpg': require('../../assets/illustrations/portrait-senku-v3.jpg'),
  'portrait-senku-v2.jpg': require('../../assets/illustrations/portrait-senku-v3.jpg'),
  'portrait-senku-v3.jpg': require('../../assets/illustrations/portrait-senku-v3.jpg'),
  'portrait-builder.png': require('../../assets/illustrations/portrait-builder.png'),
  'portrait-fashion.png': require('../../assets/illustrations/portrait-fashion.png'),
  'portrait-trip.png': require('../../assets/illustrations/portrait-trip.png'),
  'portrait-fitness.png': require('../../assets/illustrations/portrait-fitness.png'),
  'portrait-mealprep.png': require('../../assets/illustrations/portrait-mealprep.png'),
  'portrait-research.png': require('../../assets/illustrations/portrait-research.png'),
  'portrait-ledger.png': require('../../assets/illustrations/portrait-ledger.png'),
  'portrait-notes.png': require('../../assets/illustrations/portrait-notes.png'),
};

const INLINE_MARK = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;

/**
 * Message body. Models emit inline markdown (**bold**, `code`, *italic*) even
 * when asked not to; rendering the styles is cheaper than fighting the model.
 */
export function RichText({
  text,
  style,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
}) {
  const normalized = text.replace(/^\s*#{1,6}\s+/gm, '');
  const parts = normalized.split(INLINE_MARK);
  return (
    <Text style={style}>
      {parts.map((part, index) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) {
          return (
            <Text key={index} style={{ fontWeight: '700' }}>
              {part.slice(2, -2)}
            </Text>
          );
        }
        if (/^`[^`]+`$/.test(part)) {
          return (
            <Text key={index} style={{ fontFamily: 'monospace' }}>
              {part.slice(1, -1)}
            </Text>
          );
        }
        if (/^\*[^*\n]+\*$/.test(part)) {
          return (
            <Text key={index} style={{ fontStyle: 'italic' }}>
              {part.slice(1, -1)}
            </Text>
          );
        }
        return part;
      })}
    </Text>
  );
}

class SvgAvatarBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Fallback UI handles malformed SVG errors silently without crashing the list.
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export function Avatar({
  agent,
  size = 40,
  onDark = false,
  tint,
  ink,
}: {
  agent: Pick<Agent, 'name' | 'portrait' | 'theme' | 'avatarSvg'>;
  size?: number;
  /** Tint the monogram fallback for a dark surface instead of a pastel block. */
  onDark?: boolean;
  /** Monogram fill override (device face uses the active energy hue). */
  tint?: string;
  /** Monogram glyph override. */
  ink?: string;
}) {
  const { colors } = useTheme();
  const source = agent.portrait ? PORTRAITS[agent.portrait] : undefined;
  const theme = themes[agent.theme] ?? themes.slate;
  const initials = agent.name
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const fallback = source ? (
    <Image
      source={source}
      style={{ width: size, height: size, borderRadius: radius, backgroundColor: colors.soft }}
      accessibilityIgnoresInvertColors
    />
  ) : (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: onDark ? tint ?? `${theme.bg}3d` : theme.bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          color: onDark ? ink ?? '#f4fbf6' : theme.fg,
          fontSize: size * 0.34,
          fontWeight: '600',
        }}
      >
        {initials}
      </Text>
    </View>
  );

  const svg = typeof agent.avatarSvg === 'string' ? agent.avatarSvg.trim() : '';
  if (svg) {
    return (
      <SvgAvatarBoundary key={svg} fallback={fallback}>
        <View
          style={{
            width: size,
            height: size,
            borderRadius: radius,
            overflow: 'hidden',
            backgroundColor: colors.soft,
          }}
        >
          <SvgXml xml={svg} width={size} height={size} />
        </View>
      </SvgAvatarBoundary>
    );
  }

  return fallback;
}

export function Button({
  label,
  onPress,
  variant = 'secondary',
  disabled,
  icon,
  style,
  small,
}: {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const { colors } = useTheme();
  const background =
    variant === 'primary'
      ? colors.accent
      : variant === 'danger'
        ? 'transparent'
        : variant === 'ghost'
          ? 'transparent'
          : colors.soft2;
  const textColor =
    variant === 'primary'
      ? colors.onAccent
      : variant === 'danger'
        ? colors.accent
        : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: background,
          paddingVertical: small ? 8 : 12,
          paddingHorizontal: small ? 12 : 16,
          borderWidth: variant === 'danger' ? StyleSheet.hairlineWidth : 0,
          borderColor: colors.accent,
          opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
        },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={small ? 15 : 17} color={textColor} /> : null}
      <Text style={{ color: textColor, fontWeight: '600', fontSize: small ? 14 : 15 }}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  size = 20,
  color,
  style,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress?: () => void;
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [
        { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 },
        style,
      ]}
    >
      <Ionicons name={icon} size={size} color={color ?? colors.text} />
    </Pressable>
  );
}

export function Core({
  size = 20,
  state = 'idle',
}: {
  size?: number;
  state?: 'idle' | 'active' | 'scan' | 'demo';
}) {
  const { colors, energy } = useTheme();
  const color = state === 'demo' ? colors.muted : energy;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          borderRadius: size,
          borderWidth: Math.max(1.5, size * 0.09),
          borderColor: color,
          borderStyle: state === 'demo' ? 'dashed' : 'solid',
          opacity: state === 'demo' ? 0.55 : 0.38,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: size * 0.33,
          top: size * 0.33,
          width: size * 0.34,
          height: size * 0.34,
          borderRadius: size,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

export function SectionLabel({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <Text
      style={{
        color: colors.muted,
        fontSize: 12,
        letterSpacing: 0.6,
        fontWeight: '600',
        textTransform: 'uppercase',
        marginTop: space.lg,
        marginBottom: space.sm,
      }}
    >
      {children}
    </Text>
  );
}

export function Panel({
  children,
  style,
  flush,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  flush?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        { backgroundColor: colors.soft, borderRadius: radius, padding: flush ? 0 : space.md, overflow: 'hidden' },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: inset }} />
  );
}

export function Switch({
  value,
  onChange,
  label,
  color,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  label: string;
  /** Track colour when on; defaults to the app accent. */
  color?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={{
        width: 46,
        height: 28,
        borderRadius: 999,
        padding: 3,
        backgroundColor: value ? color ?? colors.accent : colors.lineStrong,
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 999,
          backgroundColor: '#ffffff',
          alignSelf: value ? 'flex-end' : 'flex-start',
          shadowColor: '#000',
          shadowOpacity: 0.12,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
        }}
      />
    </Pressable>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: T[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', backgroundColor: colors.soft2, borderRadius: radius, padding: 2 }}
    >
      {options.map((option) => {
        const active = option === value;
        return (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option)}
            style={{
              flex: 1,
              paddingVertical: 7,
              borderRadius: radius - 2,
              alignItems: 'center',
              backgroundColor: active ? colors.canvas : 'transparent',
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: active ? '600' : '500',
                color: active ? colors.text : colors.text2,
              }}
            >
              {option}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Sheet({
  visible,
  onClose,
  title,
  children,
  footer,
  scroll,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  scroll?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
        />
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: colors.canvas,
            borderTopLeftRadius: radius * 2,
            borderTopRightRadius: radius * 2,
            paddingHorizontal: space.md,
            paddingTop: space.sm,
            paddingBottom: Math.max(insets.bottom, space.md),
            maxHeight: '86%',
          }}
        >
          <View
            style={{
              alignSelf: 'center',
              width: 36,
              height: 4,
              borderRadius: 99,
              backgroundColor: colors.lineStrong,
              marginBottom: space.md,
            }}
          />
          {title ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: space.sm,
              }}
            >
              <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text, flex: 1 }}>{title}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close sheet"
                onPress={onClose}
                hitSlop={10}
                style={{ padding: 4 }}
              >
                <Ionicons name="close" size={20} color={colors.muted} />
              </Pressable>
            </View>
          ) : null}
          {scroll ? (
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {children}
            </ScrollView>
          ) : (
            <View>{children}</View>
          )}
          {footer ? <View style={{ marginTop: space.md }}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function EmptyState({
  title,
  body,
  icon = 'sparkles-outline',
}: {
  title: string;
  body: string;
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xl, paddingHorizontal: space.lg }}>
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: colors.soft,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: space.md,
        }}
      >
        <Ionicons name={icon} size={24} color={colors.muted} />
      </View>
      <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center' }}>{title}</Text>
      <Text style={{ fontSize: 14, color: colors.muted, textAlign: 'center', marginTop: 4, lineHeight: 20 }}>
        {body}
      </Text>
    </View>
  );
}

export function TextLink({
  children,
  onPress,
  style,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  style?: StyleProp<TextStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Text style={[{ color: colors.accent, fontSize: 14, fontWeight: '600' }, style]}>{children}</Text>
    </Pressable>
  );
}

export function Chip({ label, accent }: { label: string; accent?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: colors.canvas,
        borderWidth: accent ? 1 : StyleSheet.hairlineWidth,
        borderColor: accent ? colors.accent : colors.line,
      }}
    >
      <Text style={{ fontSize: 12, color: colors.text2, fontWeight: '500' }}>{label}</Text>
    </View>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <ActivityIndicator size="small" color={colors.muted} />
      {label ? <Text style={{ fontSize: 13, color: colors.muted }}>{label}</Text> : null}
    </View>
  );
}

export function KeyValue({
  rows,
  colors,
}: {
  rows: [string, string][];
  colors: Palette;
}) {
  return (
    <View>
      {rows.map(([key, value], index) => (
        <View
          key={`${key}-${index}`}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            gap: space.md,
            paddingVertical: 9,
            borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
            borderTopColor: colors.line,
          }}
        >
          <Text style={{ fontSize: 14, color: colors.muted, flexShrink: 0 }}>{key}</Text>
          <Text style={{ fontSize: 14, color: colors.text, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius,
    minHeight: 40,
  },
});

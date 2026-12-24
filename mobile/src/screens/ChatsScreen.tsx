import React, { useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { agentFolder, previewFor, formatRelative } from '../lib/actions';
import { isConfigured } from '../services/llm';
import { TEMPLATES } from '../data/seed';
import type { Agent } from '../types';
import { Avatar, Button, Core, IconButton, SectionLabel } from '../components/ui';
import { DemoBanner } from '../components/DemoBanner';
import { ENGRAVED, WATCH, WatchCrownButton, WatchReadout, WatchStrap } from '../components/DeviceChrome';
import { DeviceDial } from '../components/DeviceDial';
import type { RootStackParamList } from '../navigation';

const DEFAULT_AGENT: Agent = {
  id: 'builder',
  name: 'Senku',
  role: 'General helper — builds and changes helpers, runs your files',
  art: 'flask',
  portrait: 'portrait-senku.jpg',
  theme: 'slate',
  time: '',
  unread: 0,
  type: 'system',
  memory: 0,
  memoryMode: 'workspace',
  createdAt: 0,
};

/** The SMAR mark, recessed into a lens on the case. */
function CaseLens({ energy }: { energy: string }) {
  return (
    <View
      style={{
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: WATCH.shade,
        borderWidth: 1,
        borderColor: WATCH.hi,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          position: 'absolute',
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: WATCH.glass,
          borderWidth: 1,
          borderColor: WATCH.edge,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            position: 'absolute',
            left: 3,
            right: 3,
            top: 2,
            height: 7,
            borderRadius: 6,
            backgroundColor: 'rgba(255,255,255,0.06)',
          }}
        />
        <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: energy }} />
        <View style={{ position: 'absolute', width: 5, height: 5, borderRadius: 3, backgroundColor: energy }} />
      </View>
    </View>
  );
}

/** Strip inline markdown for clean 1-line helper previews. */
function stripMarkdown(text: string): string {
  return text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function ChatsScreen() {
  const { state, apiKeys } = useStore();
  const { colors, energy, omni } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const deviceMode = omni && (state.settings.deviceMode ?? false);

  // Selection feedback only: rows and dial forms fire this, nothing else.
  const flash = useRef(new Animated.Value(0)).current;
  const fireFlash = () => {
    if (!omni) return;
    flash.setValue(0);
    Animated.timing(flash, { toValue: 1, duration: 520, useNativeDriver: Platform.OS !== 'web' }).start(() =>
      flash.setValue(0),
    );
  };
  const flashOpacity = flash.interpolate({ inputRange: [0, 0.12, 1], outputRange: [0, 0.32, 0] });
  const flashScale = flash.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.15] });

  const builder = state.agents.find((agent) => agent.id === 'builder') ?? DEFAULT_AGENT;
  const roster = useMemo(
    () =>
      state.agents
        .filter((agent) => agent.id !== 'builder')
        .sort((a, b) => {
          // The chosen default agent is surfaced first; the rest keep build order.
          const aDefault = a.id === state.settings.defaultAgent ? -1 : 0;
          const bDefault = b.id === state.settings.defaultAgent ? -1 : 0;
          return aDefault - bDefault;
        }),
    [state.agents, state.settings.defaultAgent],
  );
  const agents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (agent) => agent.name.toLowerCase().includes(q) || agent.role.toLowerCase().includes(q),
    );
  }, [roster, query]);
  const counts = useMemo(() => {
    const map: Record<string, { sessions: number; files: number }> = {};
    state.agents.forEach((agent) => {
      const folder = agentFolder(agent);
      map[agent.id] = {
        sessions: state.sessions[agent.id]?.length ?? 0,
        files: state.files.filter((file) => (file.path ?? '').startsWith(folder + '/')).length,
      };
    });
    return map;
  }, [state.agents, state.sessions, state.files]);
  const previews = useMemo(() => {
    const map: Record<string, string> = {};
    state.agents.forEach((agent) => {
      const raw = previewFor(state, agent.id).replace(/^Drafted a spec:/i, 'Drafted a plan:');
      map[agent.id] = stripMarkdown(raw);
    });
    return map;
  }, [state]);

  const configured = isConfigured(state.settings, apiKeys);

  const openChat = (agentId: string) => navigation.navigate('Chat', { agentId });

  return (
    <View style={{ flex: 1, backgroundColor: deviceMode ? WATCH.canvas : colors.canvas, paddingTop: insets.top }}>
      <View style={deviceMode ? undefined : styles.header}>
        {deviceMode ? (
          <WatchStrap style={styles.header}>
            <View style={styles.wordmark}>
              <CaseLens energy={energy} />
              <Text style={{ ...ENGRAVED, fontSize: 19, fontWeight: '800', letterSpacing: 4.2 }}>
                SMAR
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <WatchReadout
                label={configured ? 'CONNECTED' : 'SAMPLE'}
                color={configured ? energy : WATCH.silverDim}
              />
              <WatchCrownButton
                icon={searching ? 'close-outline' : 'search-outline'}
                label={searching ? 'Close search' : 'Search helpers'}
                color={energy}
                active={searching}
                onPress={() => {
                  setSearching((value) => !value);
                  if (searching) setQuery('');
                }}
              />
              <WatchCrownButton
                icon="add-outline"
                label="Create a helper"
                color={energy}
                onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
              />
            </View>
          </WatchStrap>
        ) : (
          <>
            <View style={styles.wordmark}>
              {omni ? (
                <View>
                  <Core size={18} />
                </View>
              ) : (
                <Ionicons name="scan-outline" size={22} color={colors.text} />
              )}
              <Text style={{ fontSize: 20, fontWeight: '700', letterSpacing: 0.5, color: colors.text }}>
                SMAR
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <IconButton
                icon={searching ? 'close-outline' : 'search-outline'}
                label={searching ? 'Close search' : 'Search helpers'}
                onPress={() => {
                  setSearching((value) => !value);
                  if (searching) setQuery('');
                }}
              />
              <IconButton
                icon="add-outline"
                label="Create a helper"
                onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
              />
            </View>
          </>
        )}
      </View>

      {deviceMode ? null : (
        <View style={{ paddingHorizontal: space.md, paddingBottom: searching ? 0 : space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>
              Your helpers and their notes stay on this phone.
            </Text>
            <Pressable
              onPress={() => navigation.navigate('Tabs', { screen: 'Settings' })}
              accessibilityRole="button"
              accessibilityLabel={configured ? 'Connected. Open Settings' : 'Sample data. Set up your AI service'}
              style={({ pressed }) => ({
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 99,
                backgroundColor: colors.soft2,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text2 }}>
                {configured ? 'Connected' : 'Sample data'}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {searching ? (
        <View
          style={[
            styles.search,
            deviceMode
              ? {
                  backgroundColor: WATCH.glass,
                  borderColor: WATCH.hi,
                  borderWidth: 1,
                  borderRadius: 8,
                }
              : { backgroundColor: colors.soft, borderColor: colors.line },
          ]}
        >
          <Ionicons
            name="search-outline"
            size={16}
            color={deviceMode ? WATCH.silver : colors.muted}
          />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search helpers"
            placeholderTextColor={deviceMode ? WATCH.silverDim : colors.muted}
            autoFocus
            style={{
              flex: 1,
              color: deviceMode ? WATCH.ink : colors.text,
              fontSize: 15,
            }}
            selectionColor={deviceMode ? energy : undefined}
            returnKeyType="search"
            accessibilityLabel="Search helpers"
          />
        </View>
      ) : null}

      {/* device mode has no list under the dial, so the count is the only
          feedback when a query matches nothing */}
      {deviceMode && searching && query.trim() && agents.length === 0 ? (
        <Text
          style={{
            ...ENGRAVED,
            fontSize: 11,
            letterSpacing: 0.6,
            color: WATCH.silverDim,
            paddingHorizontal: space.md,
            paddingTop: 6,
          }}
        >
          No helpers match
        </Text>
      ) : null}

      {deviceMode ? (
        <DeviceDial
          agents={agents}
          counts={counts}
          previews={previews}
          query={query}
          onSelect={() => fireFlash()}
          onOpen={(agent) => openChat(agent.id)}
        />
      ) : (
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}
        keyboardShouldPersistTaps="handled"
      >
        <DemoBanner />
        <View style={[styles.hero, { backgroundColor: colors.soft }]}>
          <Pressable
            onPress={() => openChat('builder')}
            accessibilityRole="button"
            accessibilityLabel="Open Senku"
            style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <View style={omni ? [styles.avatarRing, { borderColor: energy }] : undefined}>
                <Avatar agent={builder} size={54} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text }}>
                    Senku
                  </Text>
                  {builder.unread ? (
                    <View style={{ backgroundColor: colors.badge, borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1 }}>
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{builder.unread}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={{ fontSize: 14, color: colors.text2, marginTop: 3, lineHeight: 20 }}>
                  Tell Senku what you need. It drafts a plan — you approve it first. Then your helper starts working.
                </Text>
              </View>
            </View>
          </Pressable>
          <Button
            label="Create a helper"
            variant="primary"
            icon="arrow-forward"
            onPress={() => openChat('builder')}
            style={{ marginTop: space.md }}
          />
        </View>

        <SectionLabel>Helpers</SectionLabel>

        {roster.length === 0 ? (
          <View style={{ paddingVertical: space.xl, alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>No helpers yet</Text>
            <Text style={{ color: colors.muted, marginTop: 4, textAlign: 'center' }}>
              Start by telling Senku what you need.
            </Text>
            <Button
              label="Create your first helper"
              onPress={() => openChat('builder')}
              style={{ marginTop: space.md }}
            />
          </View>
        ) : agents.length === 0 ? (
          <View style={{ paddingVertical: space.xl, alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>No helpers match</Text>
            <Text style={{ color: colors.muted, marginTop: 4, textAlign: 'center' }}>
              Try another name, or clear the search to see all helpers.
            </Text>
          </View>
        ) : (
          agents.map((agent) => (
            <Pressable
              key={agent.id}
              onPress={() => {
                fireFlash();
                openChat(agent.id);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Open ${agent.name}`}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
            >
              <View
                style={
                  omni
                    ? [styles.avatarRing, { borderColor: energy, opacity: agent.unread ? 1 : 0.45 }]
                    : undefined
                }
              >
                <Avatar agent={agent} size={44} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text, flexShrink: 1 }} numberOfLines={1}>
                    {agent.name}
                  </Text>
                  {agent.demo ? (
                    <View style={{ backgroundColor: colors.soft2, borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1 }}>
                      <Text style={{ fontSize: 10, fontWeight: '600', color: colors.text2 }}>Sample</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={{ fontSize: 14, color: colors.muted, marginTop: 2 }} numberOfLines={1}>
                  {previews[agent.id] || 'No messages yet'}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {formatRelative(
                    state.messages[agent.id]?.at(-1)?.at ??
                      state.sessions[agent.id]?.[0]?.updatedAt ??
                      Date.now(),
                  )}
                </Text>
                {agent.unread ? (
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: colors.accent,
                    }}
                  />
                ) : null}
              </View>
            </Pressable>
          ))
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <SectionLabel>New helper</SectionLabel>
          <Pressable
            onPress={() => navigation.navigate('Tabs', { screen: 'Build' })}
            accessibilityRole="button"
            accessibilityLabel="See all helper templates"
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: 'center',
              paddingLeft: space.sm,
              marginTop: space.lg - space.sm,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text2 }}>See all</Text>
          </Pressable>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={168 + space.sm}
          decelerationRate="fast"
          contentContainerStyle={{ gap: space.sm, paddingRight: space.md }}
        >
          {TEMPLATES.slice(0, 3).map((template) => (
            <Pressable
              key={template.id}
              onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
              accessibilityRole="button"
              accessibilityLabel={`${template.name} template`}
              style={({ pressed }) => [
                styles.template,
                { backgroundColor: colors.soft, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Avatar
                agent={{
                  name: template.name,
                  portrait: template.portrait,
                  theme: template.theme,
                }}
                size={34}
              />
              <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, marginTop: 8 }} numberOfLines={1}>
                {template.name}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 16 }} numberOfLines={3}>
                {template.note}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </ScrollView>
      )}
      {omni ? (
        <>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: flashOpacity }]}>
            <View style={{ flex: 1, backgroundColor: energy }} />
          </Animated.View>
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: '50%',
              top: '40%',
              marginLeft: -60,
              marginTop: -60,
              width: 120,
              height: 120,
              borderRadius: 60,
              borderWidth: 2,
              borderColor: energy,
              opacity: flashOpacity,
              transform: [{ scale: flashScale }],
            }}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  avatarRing: { padding: 2, borderRadius: 12, borderWidth: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: space.md,
    marginBottom: space.sm,
    paddingHorizontal: 12,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hero: { borderRadius: radius, padding: space.md, marginTop: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: 11,
  },
  template: { width: 168, borderRadius: radius, padding: 12 },
});

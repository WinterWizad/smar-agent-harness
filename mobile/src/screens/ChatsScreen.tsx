import React, { useMemo, useState } from 'react';
import {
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
import { previewFor, formatRelative } from '../lib/actions';
import { isConfigured } from '../services/llm';
import { TEMPLATES } from '../data/seed';
import type { Agent } from '../types';
import { Avatar, Button, IconButton, SectionLabel } from '../components/ui';
import type { RootStackParamList } from '../navigation';

const DEFAULT_AGENT: Agent = {
  id: 'builder',
  name: 'Senku',
  role: 'General agent — builds and changes agents, runs the workspace',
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

export default function ChatsScreen() {
  const { state, apiKeys } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);

  const builder = state.agents.find((agent) => agent.id === 'builder') ?? DEFAULT_AGENT;
  const agents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.agents
      .filter((agent) => {
        if (agent.id === 'builder') return false;
        if (!q) return true;
        return (
          agent.name.toLowerCase().includes(q) || agent.role.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // The chosen default agent is surfaced first; the rest keep build order.
        const aDefault = a.id === state.settings.defaultAgent ? -1 : 0;
        const bDefault = b.id === state.settings.defaultAgent ? -1 : 0;
        return aDefault - bDefault;
      });
  }, [state.agents, state.settings.defaultAgent, query]);

  const openChat = (agentId: string) => navigation.navigate('Chat', { agentId });

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <View style={styles.wordmark}>
          <Ionicons name="scan-outline" size={22} color={colors.text} />
          <Text style={{ fontSize: 20, fontWeight: '700', letterSpacing: 0.5, color: colors.text }}>
            SMAR
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <IconButton
            icon={searching ? 'close-outline' : 'search-outline'}
            label={searching ? 'Close search' : 'Search agents'}
            onPress={() => {
              setSearching((value) => !value);
              if (searching) setQuery('');
            }}
          />
          <IconButton
            icon="add-outline"
            label="Create an agent"
            onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
          />
        </View>
      </View>

      <View style={{ paddingHorizontal: space.md, paddingBottom: searching ? 0 : space.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>
            Your agents and their files, stored on this phone.
          </Text>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 99,
              backgroundColor: colors.soft2,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text2 }}>
              {isConfigured(state.settings, apiKeys) ? 'Live' : 'Demo'}
            </Text>
          </View>
        </View>
      </View>

      {searching ? (
        <View style={[styles.search, { backgroundColor: colors.soft, borderColor: colors.line }]}>
          <Ionicons name="search-outline" size={16} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search agents"
            placeholderTextColor={colors.muted}
            autoFocus
            style={{ flex: 1, color: colors.text, fontSize: 15 }}
            returnKeyType="search"
            accessibilityLabel="Search agents"
          />
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.hero, { backgroundColor: colors.soft }]}>
          <Pressable
            onPress={() => openChat('builder')}
            accessibilityRole="button"
            accessibilityLabel="Open Senku"
            style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Avatar agent={builder} size={54} />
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
                  Describe the agent you need. Senku drafts the spec — you approve before it goes live.
                </Text>
              </View>
            </View>
          </Pressable>
          <Button
            label="Start a build"
            variant="primary"
            icon="arrow-forward"
            onPress={() => openChat('builder')}
            style={{ marginTop: space.md }}
          />
        </View>

        <SectionLabel>Conversations</SectionLabel>

        {agents.length === 0 ? (
          <View style={{ paddingVertical: space.xl, alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>No agents match</Text>
            <Text style={{ color: colors.muted, marginTop: 4, textAlign: 'center' }}>
              Try another name, or clear the search to see all conversations.
            </Text>
          </View>
        ) : (
          agents.map((agent) => (
            <Pressable
              key={agent.id}
              onPress={() => {
                openChat(agent.id);
                if (agent.unread) {
                  // unread is cleared by the chat screen on mount
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={`Open ${agent.name}`}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Avatar agent={agent} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }} numberOfLines={1}>
                  {agent.name}
                </Text>
                <Text style={{ fontSize: 14, color: colors.muted, marginTop: 2 }} numberOfLines={1}>
                  {previewFor(state, agent.id)}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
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
                      minWidth: 18,
                      height: 18,
                      borderRadius: 9,
                      paddingHorizontal: 5,
                      backgroundColor: colors.badge,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{agent.unread}</Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
          ))
        )}

        <SectionLabel>Add an agent</SectionLabel>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space.sm, paddingRight: space.md }}
        >
          {TEMPLATES.map((template) => (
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
    </View>
  );
}

const styles = StyleSheet.create({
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

import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { TEMPLATES } from '../data/seed';
import { formatRelative } from '../lib/actions';
import { Avatar, Button, SectionLabel } from '../components/ui';
import type { RootStackParamList } from '../navigation';

export default function BuildScreen() {
  const { state } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const built = state.agents.filter((agent) => agent.type === 'agent');

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text }}>Create</Text>
        <Text style={{ fontSize: 13, color: colors.muted }}>
          {built.length} helper{built.length === 1 ? '' : 's'}
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <View style={[styles.flow, { backgroundColor: colors.soft }]}>
          <Image
            source={require('../../assets/illustrations/diagram-build-flow.png')}
            style={{ width: '100%', height: 128, borderRadius: radius }}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
          <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20, marginTop: 10 }}>
            Describe what you need. Senku drafts a plan, you review it, and only then does your helper start working.
          </Text>
          <Button
            label="Create a helper"
            variant="primary"
            icon="arrow-forward"
            onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
            style={{ marginTop: space.md }}
          />
        </View>

        <SectionLabel>Templates</SectionLabel>
        <View style={{ gap: space.sm }}>
          {TEMPLATES.map((template) => {
            const exists = state.agents.some((agent) => agent.id === template.agentId);
            return (
              <View
                key={template.id}
                style={[styles.templateCard, { backgroundColor: colors.soft }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Avatar
                    agent={{ name: template.name, portrait: template.portrait, theme: template.theme }}
                    size={40}
                  />
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 1 }} numberOfLines={1}>
                        {template.name}
                      </Text>
                      {exists ? (
                        <Text style={{ fontSize: 11, color: colors.success, fontWeight: '600' }}>Active</Text>
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2, lineHeight: 18 }}>
                      {template.note}
                    </Text>
                  </View>
                </View>
                <Button
                  label="Use template"
                  onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
                  style={{ marginTop: space.sm }}
                />
              </View>
            );
          })}
        </View>

        <SectionLabel>Your helpers</SectionLabel>
        {built.length === 0 ? (
          <Text style={{ fontSize: 14, color: colors.muted }}>
            Start from a template, or tell Senku what you need.
          </Text>
        ) : (
          built.map((agent) => {
            const lastActive =
              state.messages[agent.id]?.at(-1)?.at ??
              state.sessions[agent.id]?.[0]?.updatedAt ??
              agent.createdAt;
            return (
              <Pressable
                key={agent.id}
                onPress={() => navigation.navigate('Chat', { agentId: agent.id })}
                style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
                accessibilityRole="button"
                accessibilityLabel={`Open ${agent.name}`}
              >
                <Avatar agent={agent} size={42} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }} numberOfLines={1}>
                    {agent.name}
                  </Text>
                  <Text style={{ fontSize: 13, color: colors.muted }} numberOfLines={1}>
                    {agent.role}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {agent.memory} {agent.memory === 1 ? 'note' : 'notes'}
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>
                    {formatRelative(lastActive)}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  flow: { borderRadius: radius, padding: space.md, marginTop: space.sm },
  templateCard: { borderRadius: radius, padding: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 11 },
});

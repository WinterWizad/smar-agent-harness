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
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text }}>Build</Text>
        <Text style={{ fontSize: 13, color: colors.muted }}>
          {built.length} agent{built.length === 1 ? '' : 's'}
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
            Describe the job. Senku drafts the spec, you edit it, and only then does the agent go live.
          </Text>
          <Button
            label="Start a build"
            variant="primary"
            icon="arrow-forward"
            onPress={() => navigation.navigate('Chat', { agentId: 'builder' })}
            style={{ marginTop: space.md }}
          />
        </View>

        <SectionLabel>Templates</SectionLabel>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space.sm, paddingRight: space.md }}
        >
          {TEMPLATES.map((template) => {
            const exists = state.agents.some((agent) => agent.id === template.agentId);
            return (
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
                <Avatar agent={{ name: template.name, portrait: template.portrait, theme: template.theme }} size={34} />
                <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, marginTop: 8 }} numberOfLines={1}>
                  {template.name}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2 }} numberOfLines={3}>
                  {template.note}
                </Text>
                {exists ? (
                  <Text style={{ fontSize: 11, color: colors.success, marginTop: 6, fontWeight: '600' }}>Live</Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        <SectionLabel>Your agents</SectionLabel>
        {built.length === 0 ? (
          <Text style={{ fontSize: 14, color: colors.muted }}>No agents yet. Start a build above.</Text>
        ) : (
          built.map((agent) => (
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
                  {agent.memory} file{agent.memory === 1 ? '' : 's'}
                </Text>
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>
                  {formatRelative(agent.createdAt)}
                </Text>
              </View>
            </Pressable>
          ))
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
  template: { width: 168, borderRadius: radius, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 11 },
});

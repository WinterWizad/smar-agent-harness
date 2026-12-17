import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import {
  agentFolder,
  filePath,
  fileSizeLabel,
  formatRelative,
  normalizePath,
  pathFolder,
  pathTopFolder,
  totalSizeLabel,
} from '../lib/actions';
import { FileCover } from '../components/FileCover';
import { Button, IconButton, SectionLabel, Sheet } from '../components/ui';
import { DemoBanner } from '../components/DemoBanner';
import type { RootStackParamList } from '../navigation';
import { uid, slugify } from '../lib/id';

export default function WorkspaceScreen() {
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');

  const createFile = () => {
    let path = normalizePath(name.trim() || 'notes.md');
    if (!/\.[a-z0-9]{1,6}$/i.test(path.split('/').pop() ?? '')) path = `${path}.md`;
    if (!path) {
      showToast('Give the file a name');
      return;
    }
    if (state.files.some((file) => filePath(file).toLowerCase() === path.toLowerCase())) {
      showToast('A file with that name already exists');
      return;
    }
    update((draft) => {
      draft.files.push({
        id: `${slugify(path.replace(/\.[a-z0-9]+$/i, '').replace(/\//g, '-'))}-${uid('f')}`,
        name: path.split('/').pop() ?? path,
        path,
        owner: 'You',
        agent: null,
        cover: 'person',
        rows: [],
        notes: 'Written by hand. Agents read this first.',
        updatedAt: Date.now(),
      });
    });
    setCreating(false);
    setName('');
    showToast(`${path} created`);
  };

  // Folders first (root shared files, then each agent folder, alphabetically),
  // files inside a folder keep recency order.
  const groups = React.useMemo(() => {
    const byFolder = new Map<string, typeof state.files>();
    for (const file of state.files) {
      const folder = pathTopFolder(filePath(file));
      const list = byFolder.get(folder) ?? [];
      list.push(file);
      byFolder.set(folder, list);
    }
    const labelFor = (folder: string) => {
      if (!folder) return 'Shared';
      if (folder === 'general') return 'general · Senku';
      const owner = state.agents.find((agent) => agentFolder(agent) === folder);
      return owner ? `${folder} · ${owner.name}` : folder;
    };
    return [...byFolder.entries()]
      .sort(([a], [b]) => {
        if (!a) return -1;
        if (!b) return 1;
        return a.localeCompare(b);
      })
      .map(([folder, files]) => ({
        folder,
        label: labelFor(folder),
        files: [...files].sort((x, y) => y.updatedAt - x.updatedAt),
      }));
  }, [state.files, state.agents]);

  const renderFile = (file: (typeof state.files)[number]) => (
    <Pressable
      key={file.id}
      onPress={() => navigation.navigate('File', { fileId: file.id })}
      accessibilityRole="button"
      accessibilityLabel={`Open ${filePath(file)}`}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
    >
      <FileCover cover={file.cover} size={40} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 1 }} numberOfLines={1}>
            {file.name}
          </Text>
          {file.demo ? (
            <View style={{ backgroundColor: colors.soft2, borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1 }}>
              <Text style={{ fontSize: 10, fontWeight: '600', color: colors.text2 }}>Demo</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }} numberOfLines={1}>
          {pathFolder(filePath(file)) ? `${pathFolder(filePath(file))}/ · ` : ''}
          {file.owner} · {formatRelative(file.updatedAt)}
        </Text>
      </View>
      <Text style={{ fontSize: 12, color: colors.muted }}>{fileSizeLabel(file)}</Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text }}>Workspace</Text>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          <IconButton icon="add" label="New file" onPress={() => setCreating(true)} />
          <IconButton
            icon="settings-outline"
            label="Workspace settings"
            onPress={() => navigation.navigate('Tabs', { screen: 'Settings' })}
          />
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <DemoBanner />
        <View style={[styles.figures, { backgroundColor: colors.soft }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.figureNum, { color: colors.text }]}>{state.files.length}</Text>
            <Text style={[styles.figureCap, { color: colors.muted }]}>Files</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.figureNum, { color: colors.text }]}>{totalSizeLabel(state)}</Text>
            <Text style={[styles.figureCap, { color: colors.muted }]}>Used</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.figureNum, { color: colors.text }]}>{groups.length}</Text>
            <Text style={[styles.figureCap, { color: colors.muted }]}>Folders</Text>
          </View>
        </View>

        {groups.map((group) => (
          <View key={group.folder || 'shared'}>
            <SectionLabel>
              {group.folder ? `${group.label} — ${group.files.length}` : `Shared — ${group.files.length}`}
            </SectionLabel>
            {group.files.map(renderFile)}
          </View>
        ))}

      </ScrollView>

      <Sheet
        visible={creating}
        onClose={() => setCreating(false)}
        title="New workspace file"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Cancel" onPress={() => setCreating(false)} style={{ flex: 1 }} />
            <Button label="Create file" variant="primary" onPress={createFile} style={{ flex: 1 }} />
          </View>
        }
      >
        <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
          Files are the shared memory every agent can read. Give it a name; add facts later. Use a folder prefix (e.g. fashion/wardrobe.md) to put a file in an agent folder.
        </Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="gift-ideas.md or photos/fit.jpg"
          placeholderTextColor={colors.muted}
          autoFocus
          style={{
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.lineStrong,
            borderRadius: radius,
            paddingHorizontal: 12,
            paddingVertical: 10,
            fontSize: 15,
            color: colors.text,
            marginTop: space.md,
          }}
        />
      </Sheet>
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
  figures: {
    flexDirection: 'row',
    borderRadius: radius,
    paddingVertical: space.md,
    marginTop: space.sm,
  },
  figureNum: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  figureCap: { fontSize: 11, textAlign: 'center', marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 11 },
  panel: { borderRadius: radius, padding: space.md },
  settingRow: { flexDirection: 'row', alignItems: 'center' },
});

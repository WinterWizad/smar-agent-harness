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
  isTempWorkspaceFile,
  normalizePath,
  pathFolder,
  pathTopFolder,
  totalSizeLabel,
} from '../lib/actions';
import { FileCover } from '../components/FileCover';
import { Button, SectionLabel, Sheet } from '../components/ui';
import { DemoBanner } from '../components/DemoBanner';
import type { RootStackParamList } from '../navigation';
import { uid, slugify } from '../lib/id';

/** Convert large KB labels from `totalSizeLabel` / `fileSizeLabel` into MB. */
function formatCleanSize(label: string): string {
  const match = /^([\d.]+)\s*KB$/i.exec(label.trim());
  if (!match) return label;
  const kb = parseFloat(match[1]);
  if (!Number.isFinite(kb) || kb < 1024) return label;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/** Detect machine-generated temporary tool-output or timestamped work files. */
function isHelperWorkFile(file: { name: string; path?: string }): boolean {
  if (isTempWorkspaceFile(file)) return true;
  const path = filePath(file as Parameters<typeof filePath>[0]).toLowerCase();
  const name = file.name.toLowerCase();
  if (path.includes('tool-output') || path.includes('tool_output')) return true;
  if (/[-_]\d{10,13}(\.[a-z0-9]+)?$/i.test(name)) return true;
  if (/^\d{4}-\d{2}-\d{2}[-_t]\d{2}/i.test(name)) return true;
  return false;
}

export default function WorkspaceScreen() {
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [showWorkFiles, setShowWorkFiles] = useState(false);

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
        notes: 'Written by hand. Helpers read this first.',
        updatedAt: Date.now(),
      });
    });
    setCreating(false);
    setName('');
    showToast(`${path} created`);
  };

  const { regularFiles, workFiles } = React.useMemo(() => {
    const regular: typeof state.files = [];
    const work: typeof state.files = [];
    for (const file of state.files) {
      if (isHelperWorkFile(file)) work.push(file);
      else regular.push(file);
    }
    work.sort((x, y) => y.updatedAt - x.updatedAt);
    return { regularFiles: regular, workFiles: work };
  }, [state.files]);

  // Folders first (root shared files, then each helper folder, alphabetically),
  // files inside a folder keep recency order.
  const groups = React.useMemo(() => {
    const byFolder = new Map<string, typeof state.files>();
    for (const file of regularFiles) {
      const folder = pathTopFolder(filePath(file));
      const list = byFolder.get(folder) ?? [];
      list.push(file);
      byFolder.set(folder, list);
    }
    const labelFor = (folder: string) => {
      if (!folder) return 'Shared';
      if (folder === 'general') return "Senku's notes";
      const owner = state.agents.find((agent) => agentFolder(agent) === folder);
      return owner ? `${owner.name}'s notes` : `${folder}'s notes`;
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
  }, [regularFiles, state.agents]);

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
            {file.name.replace(/\.md$/i, '')}
          </Text>
          {file.demo ? (
            <View style={{ backgroundColor: colors.soft2, borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1 }}>
              <Text style={{ fontSize: 10, fontWeight: '600', color: colors.text2 }}>Sample</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }} numberOfLines={1}>
          {pathFolder(filePath(file)) ? `${pathFolder(filePath(file))}/ · ` : ''}
          {file.owner} · {formatRelative(file.updatedAt)}
        </Text>
      </View>
      <Text style={{ fontSize: 12, color: colors.muted }}>{formatCleanSize(fileSizeLabel(file))}</Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={{ fontSize: 28, fontWeight: '600', letterSpacing: -0.6, color: colors.text }}>Files</Text>
        <Pressable
          onPress={() => setCreating(true)}
          accessibilityRole="button"
          accessibilityLabel="New file"
          style={({ pressed }) => [
            styles.newFileBtn,
            { backgroundColor: colors.soft, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="add" size={18} color={colors.text} />
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>New file</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <DemoBanner />
        <View style={[styles.figures, { backgroundColor: colors.soft }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.figureNum, { color: colors.text }]}>{state.files.length}</Text>
            <Text style={[styles.figureCap, { color: colors.muted }]}>Files</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.figureNum, { color: colors.text }]}>{formatCleanSize(totalSizeLabel(state))}</Text>
            <Text style={[styles.figureCap, { color: colors.muted }]}>used</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.figureNum, { color: colors.text }]}>{groups.length}</Text>
            <Text style={[styles.figureCap, { color: colors.muted }]}>Folders</Text>
          </View>
        </View>
        <Pressable
          onPress={() => navigation.navigate('Advanced', { section: 'storage' } as never)}
          accessibilityRole="button"
          accessibilityLabel="Storage details"
          style={({ pressed }) => ({
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 4,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ fontSize: 13, color: colors.muted }}>Storage details</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.muted} />
        </Pressable>

        {groups.map((group) => (
          <View key={group.folder || 'shared'}>
            <SectionLabel>
              {group.label} — {group.files.length}
            </SectionLabel>
            {group.files.map(renderFile)}
          </View>
        ))}

        {workFiles.length > 0 ? (
          <View style={{ marginTop: space.md }}>
            <Pressable
              onPress={() => setShowWorkFiles((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={
                showWorkFiles
                  ? 'Hide helper work files'
                  : `Show ${workFiles.length} helper work file${workFiles.length === 1 ? '' : 's'}`
              }
              style={({ pressed }) => [
                styles.workToggle,
                { backgroundColor: colors.soft, opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Text style={{ fontSize: 14, color: colors.text2, flex: 1 }}>
                {showWorkFiles
                  ? `Hide ${workFiles.length} temp tool log${workFiles.length === 1 ? '' : 's'} (auto-clears in 24h)`
                  : `Show ${workFiles.length} temp tool log${workFiles.length === 1 ? '' : 's'} (auto-clears in 24h)`}
              </Text>
              <Ionicons
                name={showWorkFiles ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={colors.muted}
              />
            </Pressable>
            {showWorkFiles ? workFiles.map(renderFile) : null}
          </View>
        ) : null}

      </ScrollView>

      <Sheet
        visible={creating}
        onClose={() => setCreating(false)}
        title="New file"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Cancel" onPress={() => setCreating(false)} style={{ flex: 1 }} />
            <Button label="Create file" variant="primary" onPress={createFile} style={{ flex: 1 }} />
          </View>
        }
      >
        <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
          Files are notes every helper can read. Choose a folder or type one (for example gifts). .md is added automatically.
        </Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Gift ideas or fashion/wardrobe"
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
  newFileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius,
  },
  workToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderRadius: radius,
    paddingHorizontal: space.md,
    paddingVertical: 10,
  },
  panel: { borderRadius: radius, padding: space.md },
  settingRow: { flexDirection: 'row', alignItems: 'center' },
});

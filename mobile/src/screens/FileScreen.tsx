import React, { useEffect, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { File, FileMode } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { agentById, fileById, formatRelative, renameFile } from '../lib/actions';
import { readTextWindow } from '../lib/textWindow';
import { describeSend } from '../services/terminal/bridgeViewModel';
import { appAuditLog, recordInboxSend, uiCorrelation } from '../services/terminal/auditService';
import { getTerminalRuntime } from '../services/terminal/runtime';
import { FileCover } from '../components/FileCover';
import { Button, IconButton, Sheet } from '../components/ui';
import { ImageViewer } from '../components/ImageViewer';
import type { RootStackParamList } from '../navigation';

type FileRoute = RouteProp<RootStackParamList, 'File'>;

/** How much of a disk-backed text file the file screen previews. */
const DISK_PREVIEW_BYTES = 4000;

function rowsToText(rows: [string, string][]): string {
  return rows.map(([key, value]) => `${key}: ${value}`).join('\n');
}

function textToRows(text: string): [string, string][] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const index = line.indexOf(':');
      if (index === -1) return [line, ''] as [string, string];
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()] as [string, string];
    })
    .filter(([key]) => key.length > 0)
    .slice(0, 40);
}

export default function FileScreen() {
  const route = useRoute<FileRoute>();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const file = fileById(state, route.params.fileId);

  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [notes, setNotes] = useState('');
  const [rowsText, setRowsText] = useState('');
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const terminalClient = getTerminalRuntime().client;
  const [diskPreview, setDiskPreview] = useState<{ text: string; truncated: boolean; error?: string } | null>(null);

  // Disk-backed text is previewed through a bounded window, never loaded whole.
  const diskId = file?.textOnDisk ? file.id : undefined;
  const diskUri = file?.textOnDisk ? file.uri : undefined;
  const diskSize = file?.textOnDisk ? file.size : undefined;
  useEffect(() => {
    if (!diskId) return;
    let cancelled = false;
    if (!diskUri) {
      setDiskPreview({ text: '', truncated: false, error: 'The text bytes are not on this device (restored from a backup without its file).' });
      return;
    }
    (async () => {
      let handle: ReturnType<File['open']> | undefined;
      try {
        const saved = new File(diskUri);
        if (!saved.exists) throw new Error('The stored file is gone.');
        handle = saved.open(FileMode.ReadOnly);
        const source = {
          size: handle.size ?? diskSize ?? 0,
          read: async (at: number, length: number) => {
            handle!.offset = at;
            return handle!.readBytes(length);
          },
        };
        const window = await readTextWindow(source, 0, DISK_PREVIEW_BYTES);
        if (!cancelled) setDiskPreview({ text: window.text, truncated: window.next !== null });
      } catch (error) {
        if (!cancelled) setDiskPreview({ text: '', truncated: false, error: (error as Error)?.message ?? 'Could not read the file.' });
      } finally {
        handle?.close();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [diskId, diskUri, diskSize]);

  if (!file) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.muted }}>That file no longer exists.</Text>
        <Button label="Back to workspace" onPress={() => navigation.goBack()} style={{ marginTop: 12 }} />
      </View>
    );
  }

  const owner = file.agent ? agentById(state, file.agent)?.name ?? file.owner : 'you';

  const openEdit = () => {
    setNotes(file.notes);
    setRowsText(rowsToText(file.rows));
    setEditing(true);
  };

  const save = () => {
    update((draft) => {
      const target = draft.files.find((item) => item.id === file.id);
      if (!target) return;
      target.notes = notes.trim() || 'No notes yet.';
      target.rows = textToRows(rowsText);
      target.updatedAt = Date.now();
      if (!target.agent) target.owner = 'You';
    });
    setEditing(false);
    showToast('File saved');
  };

  const openRename = () => {
    setNameDraft(file.name.replace(/\.md$/i, ''));
    setRenaming(true);
  };

  const saveRename = () => {
    let renamed = '';
    let failure = '';
    update((draft) => {
      const result = renameFile(draft, file.id, nameDraft);
      if (result.ok) renamed = result.name;
      else failure = result.error;
    });
    if (!renamed) {
      showToast(failure || 'Rename failed.');
      return;
    }
    setRenaming(false);
    showToast(`Renamed to ${renamed}`);
  };

  const sendToTerminal = async () => {
    if (!terminalClient) return;
    setSending(true);
    try {
      const payload =
        file.binary
          ? { name: file.name, mime: file.mime ?? 'application/octet-stream', bytes: file.uri ? await new File(file.uri).bytes() : undefined }
          : {
              name: file.name,
              mime: 'text/plain',
              text: [...file.rows.map(([key, value]) => `${key}: ${value}`), file.notes].filter(Boolean).join('\n'),
            };
      const summary = describeSend([payload]);
      if (!summary.ok) throw new Error(summary.errors[0]);
      const staged = await terminalClient.stageInbox({ files: [payload] });
      void recordInboxSend(appAuditLog(), {
        batchId: staged.batchId,
        files: staged.files,
        bytes: staged.bytes,
        correlationId: uiCorrelation(),
      }).catch(() => undefined);
      showToast('Sent to the Terminal inbox');
    } catch (error) {
      showToast(`Could not send: ${(error as Error)?.message ?? 'error'}`);
    } finally {
      setSending(false);
    }
  };

  const remove = () => {
    Alert.alert('Delete this file?', `${file.name} is removed from the workspace. This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          update((draft) => {
            draft.files = draft.files.filter((item) => item.id !== file.id);
            draft.agents.forEach((agent) => {
              agent.memory = draft.files.filter((item) => item.agent === agent.id).length;
            });
            (draft.messages[file.agent ?? ''] ?? []).forEach((message) => {
              if (message.card?.type === 'memory' && message.card.fileId === file.id) {
                message.card.fileId = undefined;
              }
            });
          });
          showToast('File deleted');
          navigation.goBack();
        },
      },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View style={styles.header}>
        <IconButton icon="chevron-back" label="Back" onPress={() => navigation.goBack()} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }} numberOfLines={1}>
            {file.name}
          </Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {file.owner} · {formatRelative(file.updatedAt)}
          </Text>
        </View>
        <IconButton icon="create-outline" label="Edit file" onPress={openEdit} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
        <View style={{ alignItems: 'center', marginTop: space.lg }}>
          <FileCover cover={file.cover} size={84} />
        </View>
        <Text style={{ fontSize: 24, fontWeight: '600', color: colors.text, marginTop: space.md, letterSpacing: -0.4 }}>
          {file.name.replace(/\.md$/i, '')}
        </Text>
        <Text style={{ fontSize: 14, color: colors.muted, lineHeight: 20, marginTop: 4 }}>
          {file.agent
            ? `Kept in ${owner}'s folder — ${owner} and Senku can write here; other agents read only what you approve.`
            : 'Shared file — every agent you approve can read this.'}
        </Text>

        {file.binary && file.textOnDisk ? (
          <View style={{ marginTop: space.md }}>
            <View style={[styles.note, { backgroundColor: colors.soft }]}>
              {diskPreview?.error ? (
                <Text style={{ fontSize: 13, color: colors.muted }}>{diskPreview.error}</Text>
              ) : diskPreview ? (
                <>
                  <Text style={{ fontSize: 13, color: colors.text2, lineHeight: 19 }}>
                    {diskPreview.text || 'The file is empty.'}
                  </Text>
                  {diskPreview.truncated ? (
                    <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>
                      Showing the first {Math.round(DISK_PREVIEW_BYTES / 1024)} KB. Ask an agent to read the rest.
                    </Text>
                  ) : null}
                </>
              ) : (
                <Text style={{ fontSize: 13, color: colors.muted }}>Reading…</Text>
              )}
            </View>
          </View>
        ) : file.binary && file.uri ? (
          <View style={{ marginTop: space.md }}>
            {file.mime?.startsWith('image/') ? (
              <Pressable onPress={() => setViewerUri(file.uri ?? null)} accessibilityRole="button" accessibilityLabel="Open full screen">
              <Image
                source={{ uri: file.uri }}
                style={{ width: '100%', height: 260, borderRadius: radius, backgroundColor: colors.soft }}
                resizeMode="contain"
              />
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>Tap to view full screen</Text>
              </Pressable>
            ) : (
              <View style={[styles.emptyRows, { backgroundColor: colors.soft }]}>
                <Text style={{ fontSize: 13, color: colors.text2 }}>
                  {file.mime ?? 'File'} · {Math.max(1, Math.round((file.size ?? 0) / 1024))} KB
                </Text>
              </View>
            )}
          </View>
        ) : null}

        <View style={{ marginTop: space.lg }}>
          {file.binary ? null : file.rows.length === 0 ? (
            <View style={[styles.emptyRows, { backgroundColor: colors.soft }]}>
              <Text style={{ fontSize: 13, color: colors.muted }}>
                No facts yet. Edit the file or let an agent write here.
              </Text>
            </View>
          ) : (
            file.rows.map(([key, value], index) => (
              <View
                key={`${key}-${index}`}
                style={[
                  styles.row,
                  { borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.line },
                ]}
              >
                <Text style={{ fontSize: 14, color: colors.muted, flexShrink: 1, maxWidth: '45%' }} numberOfLines={2}>
                  {key}
                </Text>
                <Text style={{ fontSize: 14, color: colors.text, flex: 1, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
              </View>
            ))
          )}
        </View>

        <Text style={{ fontSize: 12, fontWeight: '600', letterSpacing: 0.6, color: colors.muted, marginTop: space.lg }}>
          AGENT NOTES
        </Text>
        <View style={[styles.note, { backgroundColor: colors.soft }]}>
          <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 21 }}>{file.notes || 'No notes yet.'}</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.md }}>
          <Ionicons name="arrow-forward" size={14} color={colors.accent} />
          <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>
            Read by {owner} and any agent you approve.
          </Text>
        </View>

        {file.binary ? null : (
          <Button label="Edit file" icon="create-outline" onPress={openEdit} style={{ marginTop: space.lg }} />
        )}
        <Button
          label={file.binary ? 'Move or rename' : 'Rename file'}
          icon="pencil-outline"
          onPress={openRename}
          style={{ marginTop: file.binary ? space.lg : space.sm }}
        />
        {terminalClient ? (
          <Button
            label={sending ? 'Sending…' : 'Send to Terminal'}
            icon="terminal-outline"
            onPress={() => void sendToTerminal()}
            style={{ marginTop: space.sm }}
          />
        ) : null}
        <Button label="Delete file" variant="danger" onPress={remove} style={{ marginTop: space.sm }} />
      </ScrollView>

      <ImageViewer uri={viewerUri} title={file.name} onClose={() => setViewerUri(null)} />

      <Sheet
        visible={renaming}
        onClose={() => setRenaming(false)}
        title="Rename file"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Cancel" onPress={() => setRenaming(false)} style={{ flex: 1 }} />
            <Button label="Rename" variant="primary" onPress={saveRename} style={{ flex: 1 }} />
          </View>
        }
      >
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Name it for what it holds. .md is added automatically.
        </Text>
        <TextInput
          value={nameDraft}
          onChangeText={setNameDraft}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.textarea, { height: 48, borderColor: colors.lineStrong, color: colors.text }]}
          placeholder="style-profile"
          placeholderTextColor={colors.muted}
        />
      </Sheet>

      <Sheet
        visible={editing}
        onClose={() => setEditing(false)}
        title="Edit file"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Cancel" onPress={() => setEditing(false)} style={{ flex: 1 }} />
            <Button label="Save file" variant="primary" onPress={save} style={{ flex: 1 }} />
          </View>
        }
      >
        <Text style={{ fontSize: 12, color: colors.muted }}>Facts — one “Key: Value” per line</Text>
        <TextInput
          value={rowsText}
          onChangeText={setRowsText}
          multiline
          style={[styles.textarea, { borderColor: colors.lineStrong, color: colors.text }]}
          placeholder={'Height: 5 ft 6 in\nBudget: ₹4,000 per item'}
          placeholderTextColor={colors.muted}
        />
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 12 }}>Agent notes</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          multiline
          style={[styles.textarea, { height: 88, borderColor: colors.lineStrong, color: colors.text }]}
          placeholder="One short paragraph about how this file should be used."
          placeholderTextColor={colors.muted}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
  },
  row: { flexDirection: 'row', gap: space.md, justifyContent: 'space-between', paddingVertical: 10 },
  emptyRows: { borderRadius: radius, padding: space.md },
  note: { borderRadius: radius, padding: space.md, marginTop: 6 },
  textarea: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 120,
    marginTop: 6,
    textAlignVertical: 'top',
  },
});

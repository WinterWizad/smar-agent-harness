import React, { useEffect, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { File, FileMode } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { agentById, fileById, formatRelative, renameFile } from '../lib/actions';
import { POWER_BUILD } from '../lib/buildFlavor';
import { readTextWindow } from '../lib/textWindow';
import { describeSend } from '../services/terminal/bridgeViewModel';
import { appAuditLog, recordInboxSend, uiCorrelation } from '../services/terminal/auditService';
import { getTerminalRuntime } from '../services/terminal/runtime';
import { FileCover } from '../components/FileCover';
import { Button, IconButton, SectionLabel, Sheet } from '../components/ui';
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

interface ParsedRecord {
  title: string;
  author?: string;
  chips: string[];
  note?: string;
  plainValue?: string;
}

function isEmptyField(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed === '—' || trimmed === '-';
}

/** Parse structured `Label: Value | ...` record values into card parts. */
function parseStructuredRow(key: string, value: string): ParsedRecord {
  if (!value.includes('|')) {
    return {
      title: key,
      chips: [],
      plainValue: isEmptyField(value) ? undefined : value.trim(),
    };
  }
  const segments = value.split('|').map((s) => s.trim()).filter(Boolean);
  let author: string | undefined;
  let note: string | undefined;
  const chips: string[] = [];

  for (const seg of segments) {
    const colon = seg.indexOf(':');
    if (colon > 0) {
      const label = seg.slice(0, colon).trim();
      const val = seg.slice(colon + 1).trim();
      if (isEmptyField(val)) continue;
      const lower = label.toLowerCase();
      if (lower === 'author' || lower === 'by') {
        author = val;
      } else if (lower === 'note' || lower === 'notes') {
        note = val;
      } else if (lower === 'status') {
        chips.push(val);
      } else {
        chips.push(`${label}: ${val}`);
      }
    } else if (!isEmptyField(seg)) {
      chips.push(seg);
    }
  }
  return { title: key, author, chips, note };
}

export default function FileScreen() {
  const route = useRoute<FileRoute>();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const file = fileById(state, route.params.fileId);

  const [editing, setEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [notes, setNotes] = useState('');
  const [rowDrafts, setRowDrafts] = useState<[string, string][]>([]);
  const [rowsText, setRowsText] = useState('');
  const [editAsText, setEditAsText] = useState(false);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const terminalClient = getTerminalRuntime().client;
  const showComputer =
    POWER_BUILD && state.settings.terminalEnabled !== false && Boolean(terminalClient);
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
        <Text style={{ color: colors.muted }}>That note no longer exists.</Text>
        <Button label="Back to files" onPress={() => navigation.goBack()} style={{ marginTop: 12 }} />
      </View>
    );
  }

  const displayName = file.name.replace(/\.md$/i, '');
  const owner = file.agent ? agentById(state, file.agent)?.name ?? file.owner : 'You';
  const ownerSubtitle = file.agent ? `${owner}'s note` : "Your note";

  const openEdit = () => {
    setNotes(file.notes);
    setRowDrafts(file.rows.map(([k, v]) => [k, v]));
    setRowsText(rowsToText(file.rows));
    setEditAsText(false);
    setEditing(true);
  };

  const toggleEditMode = () => {
    if (editAsText) {
      setRowDrafts(textToRows(rowsText));
      setEditAsText(false);
    } else {
      setRowsText(rowsToText(rowDrafts));
      setEditAsText(true);
    }
  };

  const save = () => {
    const nextRows = editAsText
      ? textToRows(rowsText)
      : rowDrafts
          .map(([k, v]) => [k.trim(), v.trim()] as [string, string])
          .filter(([k]) => k.length > 0)
          .slice(0, 40);
    update((draft) => {
      const target = draft.files.find((item) => item.id === file.id);
      if (!target) return;
      target.notes = notes.trim() || 'No notes yet.';
      target.rows = nextRows;
      target.updatedAt = Date.now();
      if (!target.agent) target.owner = 'You';
    });
    setEditing(false);
    showToast('Note saved');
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
      showToast('Sent to Computer');
      setMoreOpen(false);
      navigation.navigate('Terminal' as never);
    } catch (error) {
      showToast(`Could not send: ${(error as Error)?.message ?? 'error'}`);
    } finally {
      setSending(false);
    }
  };

  const remove = () => {
    setMoreOpen(false);
    Alert.alert('Delete this note?', `${displayName} is removed from your files. This cannot be undone.`, [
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
          showToast('Note deleted');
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
            {displayName}
          </Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {ownerSubtitle} · {formatRelative(file.updatedAt)}
          </Text>
        </View>
        <IconButton icon="create-outline" label="Edit note" onPress={openEdit} />
        <IconButton icon="ellipsis-horizontal" label="More options" onPress={() => setMoreOpen(true)} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl + insets.bottom }}>
        <View style={{ alignItems: 'center', marginTop: space.lg }}>
          <FileCover cover={file.cover} size={84} />
        </View>
        <Text style={{ fontSize: 14, color: colors.muted, lineHeight: 20, marginTop: space.md }}>
          {file.agent
            ? `${owner} and Senku can edit this note. Other helpers can read it only with your approval.`
            : 'Shared note — every helper you approve can read this.'}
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
                      Showing the first {Math.round(DISK_PREVIEW_BYTES / 1024)} KB. Ask a helper to read the rest.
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

        <View style={{ marginTop: space.lg, gap: space.sm }}>
          {file.binary ? null : file.rows.length === 0 ? (
            <View style={[styles.emptyRows, { backgroundColor: colors.soft }]}>
              <Text style={{ fontSize: 13, color: colors.muted }}>
                No details yet. Edit the note or let a helper write here.
              </Text>
            </View>
          ) : (
            file.rows.map(([key, value], index) => {
              const record = parseStructuredRow(key, value);
              return (
                <View key={`${key}-${index}`} style={[styles.recordCard, { backgroundColor: colors.soft }]}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>{record.title}</Text>
                  {record.author ? (
                    <Text style={{ fontSize: 13, color: colors.muted }}>{record.author}</Text>
                  ) : null}
                  {record.plainValue ? (
                    <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20 }}>{record.plainValue}</Text>
                  ) : null}
                  {record.chips.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                      {record.chips.map((chip, chipIndex) => (
                        <View
                          key={`${chip}-${chipIndex}`}
                          style={{
                            backgroundColor: colors.soft2,
                            borderRadius: 99,
                            paddingHorizontal: 8,
                            paddingVertical: 3,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: colors.text2 }}>{chip}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {record.note ? (
                    <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20, marginTop: 2 }}>
                      {record.note}
                    </Text>
                  ) : null}
                </View>
              );
            })
          )}
        </View>

        <SectionLabel>Helper note</SectionLabel>
        <View style={[styles.note, { backgroundColor: colors.soft, marginTop: 0 }]}>
          <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 21 }}>{file.notes || 'No notes yet.'}</Text>
        </View>

        {file.binary ? null : (
          <Button
            label="Edit note"
            variant="primary"
            icon="create-outline"
            onPress={openEdit}
            style={{ marginTop: space.lg }}
          />
        )}
        <Button
          label="More"
          icon="ellipsis-horizontal"
          onPress={() => setMoreOpen(true)}
          style={{ marginTop: file.binary ? space.lg : space.sm }}
        />
      </ScrollView>

      <ImageViewer uri={viewerUri} title={displayName} onClose={() => setViewerUri(null)} />

      <Sheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="More">
        <View style={{ gap: space.sm }}>
          <Button
            label={file.binary ? 'Move or rename' : 'Rename'}
            icon="pencil-outline"
            onPress={() => {
              setMoreOpen(false);
              openRename();
            }}
          />
          {showComputer ? (
            <Button
              label={sending ? 'Sending…' : 'Send to Computer'}
              icon="terminal-outline"
              onPress={() => void sendToTerminal()}
            />
          ) : null}
          <Button label="Delete" variant="danger" onPress={remove} />
        </View>
      </Sheet>

      <Sheet
        visible={renaming}
        onClose={() => setRenaming(false)}
        title="Rename note"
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
          style={[styles.textarea, { height: 48, minHeight: 48, borderColor: colors.lineStrong, color: colors.text }]}
          placeholder="style-profile"
          placeholderTextColor={colors.muted}
        />
      </Sheet>

      <Sheet
        visible={editing}
        onClose={() => setEditing(false)}
        title="Edit note"
        footer={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Cancel" onPress={() => setEditing(false)} style={{ flex: 1 }} />
            <Button label="Save note" variant="primary" onPress={save} style={{ flex: 1 }} />
          </View>
        }
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>Details</Text>
          <Pressable
            onPress={toggleEditMode}
            accessibilityRole="button"
            accessibilityLabel={editAsText ? 'Edit as form' : 'Edit as text'}
            style={({ pressed }) => ({
              minHeight: 36,
              justifyContent: 'center',
              paddingHorizontal: 8,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text2 }}>
              {editAsText ? 'Edit as form' : 'Edit as text'}
            </Text>
          </Pressable>
        </View>
        {editAsText ? (
          <TextInput
            value={rowsText}
            onChangeText={setRowsText}
            multiline
            style={[styles.textarea, { borderColor: colors.lineStrong, color: colors.text }]}
            placeholder={'Height: 5 ft 6 in\nBudget: ₹4,000 per item'}
            placeholderTextColor={colors.muted}
          />
        ) : (
          <View style={{ gap: 8 }}>
            {rowDrafts.map(([label, val], idx) => (
              <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TextInput
                  value={label}
                  onChangeText={(next) =>
                    setRowDrafts((prev) => prev.map((r, i) => (i === idx ? [next, r[1]] : r)))
                  }
                  placeholder="Label"
                  placeholderTextColor={colors.muted}
                  style={[styles.rowInput, { flex: 1, borderColor: colors.lineStrong, color: colors.text }]}
                />
                <TextInput
                  value={val}
                  onChangeText={(next) =>
                    setRowDrafts((prev) => prev.map((r, i) => (i === idx ? [r[0], next] : r)))
                  }
                  placeholder="Value"
                  placeholderTextColor={colors.muted}
                  style={[styles.rowInput, { flex: 1.4, borderColor: colors.lineStrong, color: colors.text }]}
                />
                <IconButton
                  icon="close-outline"
                  label="Remove row"
                  onPress={() => setRowDrafts((prev) => prev.filter((_, i) => i !== idx))}
                />
              </View>
            ))}
            <Button
              label="Add row"
              icon="add"
              onPress={() => setRowDrafts((prev) => [...prev, ['', '']])}
            />
          </View>
        )}
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 12 }}>Helper note</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          multiline
          style={[styles.textarea, { height: 88, minHeight: 88, borderColor: colors.lineStrong, color: colors.text }]}
          placeholder="One short paragraph about how this note should be used."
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
  recordCard: { borderRadius: radius, padding: space.md, gap: 4 },
  emptyRows: { borderRadius: radius, padding: space.md },
  note: { borderRadius: radius, padding: space.md, marginTop: 6 },
  rowInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    minHeight: 44,
  },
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

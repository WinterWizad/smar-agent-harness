import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, space } from '../theme';
import { useStore } from '../store/AppStore';
import { Button, Divider, IconButton, Panel, SectionLabel, Sheet } from '../components/ui';
import { BrowserPageHost } from '../components/BrowserPageHost';
import { BrowserDownloadsPanel } from '../components/BrowserDownloadsPanel';
import { BrowserDataPanel } from '../components/BrowserDataPanel';
import { ApprovalPanel } from '../components/ApprovalPanel';
import { browserStore } from '../services/browser/browserStore';
import { buildBrowserViewModel } from '../services/browser/browserViewModel';
import { gateNavigation } from '../services/browser/navigationGate';
import { buildDownloadBatch, downloadsToInbox, type DownloadMode } from '../services/browser/browserDownloads';
import { prepareDownloadSend } from '../services/browser/downloadStaging';
import { importOutboxBatch } from '../services/terminal/bridgeService';
import { reviewImport } from '../services/terminal/bridgeViewModel';
import { sha256HexAsync } from '../lib/sha256';
import {
  reduceBrowserClosed,
  reduceBrowserResult,
  type BrowserSessionState,
} from '../services/browser/browserSession';
import { getBrowserRuntime } from '../services/browser/runtime';
import { describePageHost } from '../services/browser/pageHost';
import { getTerminalRuntime } from '../services/terminal/runtime';
import { validateApprovalList } from '../services/terminal/approvalViewModel';
import type { ManagedAppSummary } from '../services/terminal/apps';
import { wakeAndOpenManagedApp } from '../services/terminal/appLauncher';
import {
  buildUploadBatch,
  prepareUploads,
  uploadApprovalTarget,
  type UploadEntry,
} from '../services/browser/browserUploads';
import { uid } from '../lib/id';

interface PendingUpload {
  batchId: string;
  approvalId: string;
  targetHash: string;
  entries: UploadEntry[];
}

/** Uploads are the only approval kind this screen decides. */
const UPLOAD_KINDS = ['upload'] as const;

/**
 * Browser tab (Power build): chrome for the in-app WebView browser.
 *
 * The WebView automation runtime is device-only, so this screen drives the
 * tested controller and view model and explains when the runtime is absent.
 * Staged downloads can be discarded or imported once the runtime supplies
 * their bytes; uploads are picked here, prepared and sent through the engine
 * inbox after the user approves them.
 */
export default function BrowserScreen() {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { state, update, showToast } = useStore();
  const controller = browserStore.controller;
  const confirmedOrigins = browserStore.confirmedOrigins;
  const session = browserStore.session;
  const setSession = (updater: BrowserSessionState | ((prev: BrowserSessionState) => BrowserSessionState)) => {
    browserStore.session = typeof updater === 'function' ? updater(browserStore.session) : updater;
    browserStore.notifyChanged();
  };
  const [addressDraft, setAddressDraft] = useState(() => browserStore.session.url);
  const [upload, setUpload] = useState<PendingUpload | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [savedApps, setSavedApps] = useState<ManagedAppSummary[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [wakingAppId, setWakingAppId] = useState<string | null>(null);
  // Bumped when the upload approval changes, so the approval panel re-reads.
  const [approvalRevision, setApprovalRevision] = useState(0);
  const [, setRevision] = useState(0);
  const sync = () => setRevision((value) => value + 1);
  const slotRef = useRef<any>(null);
  const lastStoreUrlRef = useRef(browserStore.session.url);
  const activeApp = browserStore.activeApp;

  const measureSlot = useCallback(() => {
    slotRef.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
      if (width > 0 && height > 0) {
        browserStore.setSurfaceLayout({ x, y, width, height });
      }
    });
  }, []);

  useEffect(() => {
    const sheetsOpen = toolsOpen || appsOpen;
    browserStore.setBrowserScreenVisible(!sheetsOpen);
    if (!sheetsOpen) {
      const id = setTimeout(measureSlot, 30);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [toolsOpen, appsOpen, measureSlot]);

  useEffect(() => {
    browserStore.setBrowserScreenVisible(true);
    const unsub = browserStore.subscribe(() => {
      const nextUrl = browserStore.session.url;
      if (nextUrl && nextUrl !== lastStoreUrlRef.current) {
        lastStoreUrlRef.current = nextUrl;
        setAddressDraft(nextUrl);
      } else if (!nextUrl && lastStoreUrlRef.current) {
        lastStoreUrlRef.current = '';
        setAddressDraft('');
      }
      sync();
    });
    return () => {
      unsub();
      browserStore.setBrowserScreenVisible(false);
      browserStore.setSurfaceLayout(null);
    };
  }, []);

  const runtime = getBrowserRuntime();
  const terminal = getTerminalRuntime().client;
  const page = controller.page();

  const loadSavedApps = useCallback(async () => {
    if (!terminal?.listApps) {
      setSavedApps([]);
      return;
    }
    setAppsLoading(true);
    try {
      const res = await terminal.listApps();
      setSavedApps(res.apps);
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not load saved apps.');
    } finally {
      setAppsLoading(false);
    }
  }, [terminal, showToast]);

  useEffect(() => {
    if (appsOpen) {
      void loadSavedApps();
    }
  }, [appsOpen, loadSavedApps]);

  // Keep active managed app alive while the user has it open in BrowserScreen.
  useEffect(() => {
    if (!activeApp || !terminal?.touchApp) return;
    void terminal.touchApp({ appId: activeApp.appId }).catch(() => undefined);
    const id = setInterval(() => {
      void terminal.touchApp?.({ appId: activeApp.appId }).catch(() => undefined);
    }, 60_000);
    return () => clearInterval(id);
  }, [activeApp, terminal]);

  const reloadApp = () => {
    if (!activeApp) return;
    const client = runtime.client;
    if (!client) {
      fail('The browser runtime is not connected.');
      return;
    }
    browserStore.clearTakeoverForUserNavigation();
    void run(async () => {
      const result = await client.open(activeApp.url);
      browserStore.applyResult(result, activeApp.url);
      setAddressDraft(result.url ?? activeApp.url);
    });
  };

  const launchSavedApp = async (app: ManagedAppSummary) => {
    setWakingAppId(app.appId);
    try {
      const res = await wakeAndOpenManagedApp({
        terminal,
        appId: app.appId,
        fallbackName: app.name,
        browserClient: runtime.client,
      });
      if (!res.ok) {
        Alert.alert('Could not open app', res.error);
        return;
      }
      setAddressDraft(res.url);
      setAppsOpen(false);
      sync();
    } finally {
      setWakingAppId(null);
    }
  };

  const fail = (error: unknown) => browserStore.applyError(error);

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (caught) {
      fail(caught);
    }
    sync();
  };

  const openUrl = (url: string) => {
    const client = runtime.client;
    if (!client) {
      fail('The browser runtime is not connected.');
      return;
    }
    void run(async () => {
      const result = await client.open(url);
      browserStore.applyResult(result, url);
      setAddressDraft(result.url ?? url);
    });
  };

  const open = () => {
    const gate = gateNavigation({ address: addressDraft || session.url, confirmedOrigins });
    if (gate.kind === 'blocked') {
      fail(gate.message);
      return;
    }
    if (gate.kind === 'confirm') {
      // Confirmation is bound to this exact origin for the session.
      Alert.alert('Open a local address?', gate.prompt, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Open',
          onPress: () => {
            confirmedOrigins.add(gate.origin);
            openUrl(gate.url);
          },
        },
      ]);
      return;
    }
    openUrl(gate.url);
  };

  const refresh = () => {
    const client = runtime.client;
    if (!client) {
      fail('The browser runtime is not connected.');
      return;
    }
    void run(async () => {
      const result = await client.snapshot();
      browserStore.applyResult(result, session.url);
      if (result.url) setAddressDraft(result.url);
    });
  };

  const back = () => {
    const client = runtime.client;
    if (!client) return;
    void run(async () => {
      const result = await client.back();
      setSession((previous) => reduceBrowserResult(previous, result, previous.url));
      if (result.generation !== undefined) {
        controller.openPage({ url: result.url ?? session.url, generation: result.generation });
      }
      if (result.url) setAddressDraft(result.url);
    });
  };

  const close = () => {
    const client = runtime.client;
    if (!client) return;
    void run(async () => {
      await client.close();
      controller.closePage();
      setSession(reduceBrowserClosed());
      setAddressDraft('');
    });
  };

  const screenshot = () => {
    const client = runtime.client;
    if (!client) return;
    void run(async () => {
      const shot = await client.screenshot();
      const kb = Math.max(1, Math.round((shot.image.length * 3) / 4 / 1024));
      setSession((previous) =>
        reduceBrowserResult(previous, { note: shot.note ?? `Screenshot captured (${kb} KB)` }),
      );
    });
  };

  const takeOver = () => {
    browserStore.takeOver(true);
    sync();
  };

  const resume = () => {
    browserStore.resumeAgent();
    sync();
  };

  const pickUpload = () => {
    if (!terminal) {
      fail('Connect the on-device computer to send files to Computer.');
      return;
    }
    void run(async () => {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true });
      if (picked.canceled || !picked.assets?.length) return;
      const files: { name: string; mime: string; bytes: Uint8Array }[] = [];
      for (const asset of picked.assets) {
        files.push({
          name: asset.name,
          mime: asset.mimeType ?? 'application/octet-stream',
          bytes: await new File(asset.uri).bytes(),
        });
      }
      const prepared = prepareUploads(files);
      if (!prepared.ok) {
        fail(prepared.error);
        return;
      }
      const batchId = uid('up');
      const approvalId = uid('ap');
      const targetHash = uploadApprovalTarget(batchId, prepared.entries);
      await terminal.requestApproval({
        approvalId,
        kind: 'upload',
        requestHash: targetHash,
        summary: `Send ${prepared.entries.length} file${prepared.entries.length === 1 ? '' : 's'} to Computer`,
      });
      setUpload({ batchId, approvalId, targetHash, entries: prepared.entries });
      setApprovalRevision((value) => value + 1);
      setSession((previous) => ({
        ...previous,
        note: 'Upload approval requested. Approve uploads from the Computer screen, then tap Send upload.',
      }));
    });
  };

  const sendUpload = () => {
    if (!terminal || !upload) return;
    void run(async () => {
      const listed = validateApprovalList(await terminal.listApprovals());
      if (!listed.ok) {
        fail(listed.error);
        return;
      }
      const request = listed.value.requests.find((item) => item.approvalId === upload.approvalId);
      if (!request || request.state !== 'approved' || request.consumed) {
        fail('Approve uploads from the Computer screen first.');
        return;
      }
      if (request.requestHash !== upload.targetHash) {
        fail('The approval does not match these files.');
        return;
      }
      const built = buildUploadBatch({
        batchId: upload.batchId,
        entries: upload.entries,
        approval: { approvalId: request.approvalId, targetHash: request.requestHash },
      });
      if (!built.ok) {
        fail(built.error);
        return;
      }
      const staged = await terminal.stageInbox({ files: built.batch.files });
      setUpload(null);
      setApprovalRevision((value) => value + 1);
      setSession((previous) => ({
        ...previous,
        note: `Sent ${staged.files} file${staged.files === 1 ? '' : 's'} to the Computer inbox (${staged.path}).`,
      }));
    });
  };

  const discardDownload = (id: string) => {
    if (!controller.discardDownload(id)) return;
    setSession((previous) => ({ ...previous, note: 'Download discarded.' }));
    sync();
  };

  /** Verified, approval-bound send of selected staged downloads. */
  const sendDownloads = (ids: string[], mode: DownloadMode) => {
    const reader = runtime.readDownload;
    if (!terminal) {
      fail('Connect the on-device computer to send downloads.');
      return;
    }
    if (!reader) {
      fail('The browser runtime cannot read downloads yet.');
      return;
    }
    void run(async () => {
      const batchId = uid('dl');
      const plan = await prepareDownloadSend({
        records: controller.downloads(),
        selected: ids,
        batchId,
        mode,
        read: reader,
        sha256: sha256HexAsync,
      });
      if (!plan.ok) {
        fail(plan.error);
        return;
      }
      // The user's tap is the decision, bound to this exact file set.
      const approvalId = uid('ap');
      await terminal.requestApproval({
        approvalId,
        kind: mode === 'inbox' ? 'inbox-staging' : 'import',
        requestHash: plan.value.targetHash,
        summary:
          mode === 'inbox'
            ? `Send ${plan.value.entries.length} downloaded file${plan.value.entries.length === 1 ? '' : 's'} to Computer`
            : `Import ${plan.value.entries.length} downloaded file${plan.value.entries.length === 1 ? '' : 's'}`,
      });
      await terminal.decideApproval({ approvalId, decision: 'approved', requestHash: plan.value.targetHash });
      const built = buildDownloadBatch({
        batchId,
        mode,
        entries: plan.value.entries,
        approval: { approvalId, targetHash: plan.value.targetHash },
      });
      if (!built.ok) {
        fail(built.error);
        return;
      }
      if (mode === 'inbox') {
        const staged = await terminal.stageInbox({ files: downloadsToInbox(built.batch) });
        for (const entry of plan.value.entries) controller.markImported(entry.sourceId);
        setSession((previous) => ({
          ...previous,
          note: `Sent ${staged.files} file${staged.files === 1 ? '' : 's'} to the Computer inbox (${staged.path}).`,
        }));
        return;
      }
      const byName = new Map(plan.value.entries.map((entry) => [entry.name, entry.bytes]));
      const result = await importOutboxBatch({
        batchId,
        files: built.batch.manifest,
        state,
        update,
        read: async (name) => byName.get(name) ?? null,
        sha256: sha256HexAsync,
        folder: 'general/downloads',
      });
      const review = reviewImport(result);
      showToast(review.summary);
      setSession((previous) => ({ ...previous, note: review.summary }));
      if (!result.error && result.failed === 0) {
        for (const entry of plan.value.entries) controller.markImported(entry.sourceId);
      }
    });
  };

  const view = buildBrowserViewModel({
    ...(page ? { page } : {}),
    control: controller.control(),
    epoch: controller.controlEpoch(),
    actions: controller.actionsSnapshot(),
    downloads: controller.downloads(),
    ...(session.snapshot ? { snapshot: session.snapshot } : {}),
    addressDraft,
    now: Date.now(),
    ...(session.note ? { note: session.note } : {}),
    ...(session.error ? { error: session.error } : {}),
  });

  const host = describePageHost({
    connected: runtime.client !== undefined,
    hasSurface: runtime.PageSurface !== undefined,
    ...(page ? { page } : {}),
    control: controller.control(),
  });

  const downloadsList = controller.downloads();
  const activeDownloads = view.downloads.filter((d) => d.status !== 'imported').length;
  const urlChanged = addressDraft.trim() !== (session.url ?? '').trim();

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {/* Compact top browser bar */}
      {activeApp ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: space.sm,
            paddingVertical: 8,
            gap: 8,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.line,
            backgroundColor: colors.canvas,
          }}
        >
          <Button
            label="Back to Chat"
            icon="arrow-back"
            small
            variant="ghost"
            onPress={() => navigation.goBack()}
          />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#22c55e' }} />
            <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: colors.text }} numberOfLines={1}>
              {activeApp.name}
            </Text>
          </View>
          <IconButton icon="apps-outline" label="Saved apps" onPress={() => setAppsOpen(true)} size={20} />
          <IconButton icon="refresh" label="Reload app" onPress={reloadApp} size={20} />
          <IconButton
            icon="close"
            label="Exit app mode"
            onPress={() => {
              browserStore.clearActiveApp();
              sync();
            }}
            size={20}
          />
        </View>
      ) : (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: space.xs,
            paddingVertical: 6,
            gap: 4,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.line,
            backgroundColor: colors.canvas,
          }}
        >
          <IconButton
            icon="close"
            label="Back to app"
            onPress={() => navigation.goBack()}
            size={20}
          />
          <View style={{ opacity: view.buttons.back ? 1 : 0.35 }} pointerEvents={view.buttons.back ? 'auto' : 'none'}>
            <IconButton
              icon="chevron-back"
              label="Page back"
              onPress={back}
              size={20}
            />
          </View>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              height: 36,
              borderRadius: 18,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: view.address.valid ? colors.line : colors.accent,
              backgroundColor: colors.soft,
              paddingHorizontal: 12,
              gap: 6,
            }}
          >
            <Ionicons
              name={session.url.startsWith('https://') ? 'lock-closed-outline' : 'globe-outline'}
              size={13}
              color={colors.muted}
            />
            <TextInput
              value={addressDraft}
              onChangeText={setAddressDraft}
              onSubmitEditing={open}
              placeholder="Search or enter URL"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              selectTextOnFocus
              accessibilityLabel="Address"
              style={{ flex: 1, fontSize: 13, color: colors.text, paddingVertical: 0 }}
            />
            {view.busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          </View>
          <View
            style={{ opacity: (urlChanged ? view.buttons.open : runtime.client !== undefined) ? 1 : 0.35 }}
            pointerEvents={(urlChanged ? view.buttons.open : runtime.client !== undefined) ? 'auto' : 'none'}
          >
            <IconButton
              icon={urlChanged ? 'arrow-forward-circle-outline' : 'refresh'}
              label={urlChanged ? 'Open URL' : 'Reload'}
              onPress={urlChanged ? open : refresh}
              size={20}
            />
          </View>
          <IconButton icon="apps-outline" label="Saved apps" onPress={() => setAppsOpen(true)} size={20} />
          <Pressable
            onPress={() => setToolsOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Browser tools and downloads"
            style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="ellipsis-vertical" size={19} color={colors.text} />
            {activeDownloads > 0 ? (
              <View
                style={{
                  position: 'absolute',
                  top: 4,
                  right: 4,
                  minWidth: 14,
                  height: 14,
                  borderRadius: 7,
                  backgroundColor: colors.accent,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 3,
                }}
              >
                <Text style={{ color: '#fff', fontSize: 9, fontWeight: '700' }}>{activeDownloads}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      )}

      {/* Slim control / status strip */}
      {(activeApp ? Boolean(view.error) : Boolean(view.banner || (page && controller.control() === 'agent') || view.error || view.note)) ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: space.sm,
            paddingVertical: 6,
            gap: 8,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.line,
            backgroundColor: view.error ? colors.soft2 : colors.soft,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              fontSize: 12,
              color: view.error ? colors.accent : colors.text2,
              fontWeight: view.banner ? '600' : '400',
            }}
          >
            {view.error
              ? view.error
              : view.banner
                ? view.banner.text
                : view.note
                  ? view.note
                  : 'Agent browsing · tap page or take control'}
          </Text>
          {view.banner ? (
            <Button
              label={view.banner.action === 'resume' ? 'Give control back' : 'Close'}
              variant="primary"
              small
              onPress={view.banner.action === 'resume' ? resume : close}
            />
          ) : page && controller.control() === 'agent' ? (
            <Button label="Take control" variant="ghost" small onPress={takeOver} />
          ) : null}
        </View>
      ) : null}

      {/* Full-height WebView stage */}
      <View style={{ flex: 1 }}>
        {host.showSurface ? (
          <View ref={slotRef} style={{ flex: 1 }} onLayout={measureSlot} />
        ) : (
          <View style={{ flex: 1, padding: space.md, justifyContent: 'center' }}>
            <BrowserPageHost state={host} surface={runtime.PageSurface} onTakeOver={takeOver} />
          </View>
        )}
      </View>

      {/* Browser tools, downloads, uploads & data sheet */}
      <Sheet visible={toolsOpen} onClose={() => setToolsOpen(false)} title="Browser tools" scroll>
        <Panel flush style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
          <View style={{ paddingVertical: 10 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }} numberOfLines={1}>
              {view.title}
            </Text>
            <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }} numberOfLines={1}>
              {session.url || 'No page loaded'}
              {view.generation !== undefined ? ` · page ${view.generation}` : ''}
            </Text>
          </View>
          <Divider />
          <View style={{ flexDirection: 'row', gap: 8, paddingVertical: 10, flexWrap: 'wrap' }}>
            {view.buttons.close ? (
              <Button
                label="Close page"
                variant="ghost"
                small
                onPress={() => {
                  close();
                  setToolsOpen(false);
                }}
              />
            ) : null}
            {view.buttons.screenshot ? (
              <Button label="Screenshot" variant="ghost" small onPress={screenshot} />
            ) : null}
            {terminal && (page !== undefined || Boolean(upload)) ? (
              <Button
                label={upload ? 'Send upload' : 'Upload file'}
                variant="ghost"
                small
                onPress={upload ? sendUpload : pickUpload}
              />
            ) : null}
          </View>
        </Panel>

        <View style={{ marginBottom: space.md }}>
          <SectionLabel>Downloads ({downloadsList.length})</SectionLabel>
          <BrowserDownloadsPanel
            downloads={downloadsList}
            onImport={(ids) => sendDownloads(ids, 'import')}
            onSendToTerminal={(ids) => sendDownloads(ids, 'inbox')}
            onDiscard={discardDownload}
          />
        </View>

        <View style={{ marginBottom: space.md }}>
          <SectionLabel>Browsing data</SectionLabel>
          <BrowserDataPanel
            downloads={downloadsList}
            activeActions={controller.active().length}
            hasPage={page !== undefined}
            onClear={() => {
              const result = controller.clearData({ confirm: true });
              if (result.cleared) controller.resumeAgent();
              setSession(reduceBrowserClosed());
              setAddressDraft('');
              sync();
              return result;
            }}
            {...(runtime.clearProfile ? { onClearProfile: runtime.clearProfile } : {})}
          />
        </View>

        {view.snapshot && view.snapshot.rows.length > 0 ? (
          <View style={{ marginBottom: space.md }}>
            <SectionLabel>Page outline ({view.snapshot.rows.length})</SectionLabel>
            <Panel>
              {view.snapshot.rows.slice(0, 12).map((row, idx) => (
                <Text key={row.ref ?? String(idx)} style={{ fontSize: 12, color: colors.text2, paddingVertical: 2 }} numberOfLines={1}>
                  [{row.ref ?? row.kind}] {row.label}
                </Text>
              ))}
            </Panel>
          </View>
        ) : null}

        {terminal ? (
          <View style={{ marginBottom: space.md }}>
            <ApprovalPanel
              client={terminal}
              kinds={UPLOAD_KINDS}
              title="Upload approvals"
              refreshKey={approvalRevision}
              onNotice={(message) => setSession((previous) => ({ ...previous, note: message }))}
              onDecided={(request) =>
                setSession((previous) => ({
                  ...previous,
                  note:
                    request.state === 'approved'
                      ? 'Upload approved. Tap Send upload.'
                      : `Upload ${request.state}.`,
                }))
              }
            />
          </View>
        ) : null}
      </Sheet>

      {/* Saved Apps Launcher Sheet */}
      <Sheet visible={appsOpen} onClose={() => setAppsOpen(false)} title="Saved Apps" scroll>
        {appsLoading ? (
          <View style={{ paddingVertical: 24, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={colors.accent} />
          </View>
        ) : savedApps.length === 0 ? (
          <Panel>
            <Text style={{ fontSize: 13, color: colors.text2, lineHeight: 19 }}>
              No saved apps yet. Ask a helper with Linux shell access to build an app (like a budget planner, bill splitter, or trip tracker) and present it here.
            </Text>
          </Panel>
        ) : (
          savedApps.map((app) => {
            const isWaking = wakingAppId === app.appId;
            return (
              <Panel key={app.appId} style={{ marginBottom: space.sm }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }} numberOfLines={1}>
                    {app.name}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: app.status === 'running' ? '#22c55e' : colors.muted,
                    }}
                  >
                    {app.status === 'running' ? `Running · :${app.port ?? '?'}` : app.status}
                  </Text>
                </View>
                {app.description ? (
                  <Text style={{ fontSize: 12, color: colors.text2, marginTop: 4 }} numberOfLines={2}>
                    {app.description}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
                  <Button
                    label={isWaking ? 'Waking…' : 'Open'}
                    variant="primary"
                    small
                    disabled={isWaking}
                    onPress={() => void launchSavedApp(app)}
                    style={{ flex: 1 }}
                  />
                  {app.status === 'running' && terminal?.stopApp ? (
                    <Button
                      label="Stop"
                      variant="ghost"
                      small
                      onPress={async () => {
                        await terminal.stopApp?.({ appId: app.appId });
                        await loadSavedApps();
                      }}
                    />
                  ) : null}
                  {terminal?.deleteApp ? (
                    <Button
                      label="Delete"
                      variant="ghost"
                      small
                      onPress={() => {
                        Alert.alert(`Delete ${app.name}?`, 'This removes the app files from Linux.', [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Delete',
                            style: 'destructive',
                            onPress: async () => {
                              await terminal.deleteApp?.({ appId: app.appId });
                              if (browserStore.activeApp?.appId === app.appId) {
                                browserStore.clearActiveApp();
                              }
                              await loadSavedApps();
                            },
                          },
                        ]);
                      }}
                    />
                  ) : null}
                </View>
              </Panel>
            );
          })
        )}
      </Sheet>
    </View>
  );
}

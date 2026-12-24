import React, { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, space } from '../theme';
import { useStore } from '../store/AppStore';
import { BrowserChrome } from '../components/BrowserChrome';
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
  // Bumped when the upload approval changes, so the approval panel re-reads.
  const [approvalRevision, setApprovalRevision] = useState(0);
  const [, setRevision] = useState(0);
  const sync = () => setRevision((value) => value + 1);
  const slotRef = useRef<any>(null);

  useEffect(() => {
    browserStore.setBrowserScreenVisible(true);
    const unsub = browserStore.subscribe(() => {
      if (browserStore.session.url) {
        setAddressDraft((prev) => prev || browserStore.session.url);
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

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }}>
        <BrowserChrome
          view={view}
          addressDraft={addressDraft}
          connected={runtime.client !== undefined}
          onAddressChange={setAddressDraft}
          onOpen={open}
          onBack={back}
          onClose={close}
          onResume={resume}
          onTakeOver={takeOver}
          onScreenshot={screenshot}
          onRefresh={refresh}
          upload={
            terminal
              ? upload
                ? { label: 'Send upload', onPress: sendUpload }
                : { label: 'Upload', onPress: pickUpload }
              : undefined
          }
        >
          {host.showSurface ? (
            <View
              ref={slotRef}
              style={{ minHeight: 360 }}
              onLayout={() => {
                slotRef.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
                  if (width > 0 && height > 0) {
                    browserStore.setSurfaceLayout({ x, y, width, height });
                  }
                });
              }}
            />
          ) : (
            <BrowserPageHost state={host} surface={runtime.PageSurface} onTakeOver={takeOver} />
          )}
        </BrowserChrome>
        <View style={{ paddingHorizontal: space.md }}>
          <Text style={{ fontSize: 12, color: colors.muted, marginTop: space.sm }}>
            Files you download in the browser stay here.
          </Text>
          <BrowserDownloadsPanel
            downloads={controller.downloads()}
            onImport={(ids) => sendDownloads(ids, 'import')}
            onSendToTerminal={(ids) => sendDownloads(ids, 'inbox')}
            onDiscard={discardDownload}
          />
          <Text style={{ fontSize: 12, color: colors.muted, marginTop: space.sm }}>
            Clear browsing data — Removes cookies and cache from the in-app browser.
          </Text>
          <BrowserDataPanel
            downloads={controller.downloads()}
            activeActions={controller.active().length}
            hasPage={page !== undefined}
            onClear={() => {
              const result = controller.clearData({ confirm: true });
              // Clearing closes the page, so there is nothing left to take over.
              if (result.cleared) controller.resumeAgent();
              setSession(reduceBrowserClosed());
              setAddressDraft('');
              sync();
              return result;
            }}
            {...(runtime.clearProfile ? { onClearProfile: runtime.clearProfile } : {})}
          />
        </View>
        {terminal ? (
          <View style={{ paddingHorizontal: space.md }}>
            <Text style={{ fontSize: 12, color: colors.muted, marginTop: space.sm }}>
              Approve uploads from the Computer screen.
            </Text>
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
      </ScrollView>
    </View>
  );
}

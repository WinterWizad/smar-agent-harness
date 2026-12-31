import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { Button, SectionLabel } from '../components/ui';
import { TerminalSurfaceHost } from '../components/TerminalSurfaceHost';
import { TerminalKeyRow } from '../components/TerminalKeyRow';
import { PackManagerPanel } from '../components/PackManagerPanel';
import { ApprovalPanel } from '../components/ApprovalPanel';
import type { SessionSummary } from '../services/terminal/contract';
import type { OutboxBatch } from '../services/terminal/client';
import { describeOutbox, reviewImport, type ImportReview, type ImportReviewRow, type OutboxRow } from '../services/terminal/bridgeViewModel';
import { importOutboxBatch, workspaceContentHash } from '../services/terminal/bridgeService';
import { appAuditLog, recordOutboxImport, recordOverwrite, uiCorrelation } from '../services/terminal/auditService';
import { fileAtPath } from '../lib/actions';
import { sha256HexAsync } from '../lib/sha256';
import { PROTOCOL_VERSION, SUPPORTED_ABI, type ErrorCode } from '../services/terminal/protocol';
import {
  describeResolvedRelease,
  fetchEngineApk,
  handOffEngineInstall,
  resolveEngineRelease,
  type ResolvedEngineRelease,
} from '../services/terminal/releaseInstall';
import { TerminalRendererModel } from '../services/terminal/renderer';
import { DEFAULT_ANSI_STYLE, prepareAnsi, type AnsiStyle } from '../services/terminal/ansi';
import { getTerminalRuntime, setTerminalRuntime, type TerminalRuntime } from '../services/terminal/runtime';
import { hasActiveRootfs } from '../services/terminal/rootfs';
import { buildTerminalViewModel } from '../services/terminal/viewModel';
import { clampWaitTimeout, describeWait, nextWaitDelay, type WaitView } from '../services/terminal/sessionWait';
import { gapSummary, viewerStatus } from '../services/terminal/scrollback';
import type { TerminalSurfaceHandle } from '../services/terminal/surface';
import { describeGap, gapFromCommands, canDismissRecovered, reattachFor, type GapRange } from '../services/terminal/reattach';
import { buildSessionExport } from '../services/terminal/exportLog';
import type { SetupActionId } from '../services/terminal/engineSetup';
import { POWER_BUILD } from '../lib/buildFlavor';

/**
 * Terminal tab (Power build only). Renders the engine-setup states, the
 * session list and the actions the engine client supports; the interactive
 * output renderer is a separate component.
 */
export default function TerminalScreen() {
  const { state, update, showToast } = useStore();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [runtime, setRuntime] = useState<TerminalRuntime>(getTerminalRuntime());
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [outbox, setOutbox] = useState<OutboxBatch[]>([]);
  const [lastImport, setLastImport] = useState<{ batchId: string; review: ImportReview } | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>();
  const [error, setError] = useState<{ code: ErrorCode; message?: string } | undefined>();
  const [installing, setInstalling] = useState(false);

  const refresh = useCallback(async () => {
    const current = getTerminalRuntime();
    setRuntime(current);
    if (!current.client) {
      setSessions([]);
      return;
    }
    try {
      const listed = await current.client.list();
      setSessions(Array.isArray(listed?.sessions) ? listed.sessions : []);
      setActiveSessionId((previous) => previous ?? listed?.sessions?.[0]?.sessionId);
      const batches = await current.client.listOutbox();
      setOutbox(Array.isArray(batches) ? batches : []);
    } catch (caught) {
      setError({ code: 'BINDER_DEAD', message: (caught as Error)?.message });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const model = buildTerminalViewModel({
    enabled: state.settings.terminalEnabled,
    powerBuild: POWER_BUILD,
    engine: runtime.engine,
    engineDetail: runtime.detail,
    sessions,
    activeSessionId,
    browserEnabled: state.settings.terminalBrowserAutomation,
    runningSessions: sessions.length,
    capabilities: { repair: false, reset: false },
    error,
  });

  const client = runtime.client;
  const activeSession = sessions.find((session) => session.sessionId === activeSessionId) ?? sessions[0];

  // Output rendering: one renderer model per screen, polled per active session.
  const renderer = useRef(new TerminalRendererModel()).current;
  // Per-session ANSI carry: style and an escape split across polls.
  const ansiState = useRef(new Map<string, { style: AnsiStyle; pending: string }>()).current;
  const surfaceHandle = useRef<TerminalSurfaceHandle | null>(null);
  const [output, setOutput] = useState('');
  const [outputStatus, setOutputStatus] = useState<string | undefined>();
  const [inputDraft, setInputDraft] = useState('');
  const [waitView, setWaitView] = useState<WaitView | null>(null);
  const [lastGap, setLastGap] = useState<GapRange | null>(null);
  const [pumpNonce, setPumpNonce] = useState(0);
  const [showKeys, setShowKeys] = useState(false);
  const activeSessionKey = activeSession?.sessionId;

  useEffect(() => {
    const engine = getTerminalRuntime().client;
    const sessionId = activeSessionKey;
    if (!engine || !sessionId) {
      setOutput('');
      setOutputStatus(undefined);
      setWaitView(null);
      return;
    }
    renderer.apply({ type: 'init', sessionId });
    setOutput(renderer.text(sessionId));
    surfaceHandle.current?.reset(renderer.text(sessionId));
    setWaitView(null);
    setLastGap(null);
    let stopped = false;
    let pumping = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A recovered session has no process; one read of its durable log is all.
    const recoveredSession = activeSession?.recovered === true;
    const schedule = (delay: number) => {
      if (stopped) return;
      timer = setTimeout(() => {
        void pump();
      }, delay);
    };
    // Long-poll: wait for output or a state change, then read once. No fixed
    // interval, so an idle session costs one blocked call instead of wakeups.
    const pump = async () => {
      if (stopped || pumping) return;
      pumping = true;
      try {
        const waited = await engine.wait({ session_id: sessionId, timeout_ms: clampWaitTimeout() });
        if (stopped) return;
        const waitState = describeWait(waited, { recovered: recoveredSession });
        setWaitView(waitState);
        const cursor = renderer.cursor(sessionId) ?? 0;
        const page = await engine.read({ session_id: sessionId, cursor });
        if (stopped) return;
        // Strip escape sequences before they reach the text renderer, carrying
        // style and any split escape into the next poll.
        const carried = ansiState.get(sessionId) ?? { style: DEFAULT_ANSI_STYLE, pending: '' };
        const prepared = prepareAnsi(page.output, carried);
        ansiState.set(sessionId, { style: prepared.style, pending: prepared.pending });
        // The rich surface (xterm on device) gets the same sanitised text.
        surfaceHandle.current?.write(prepared.text);
        const commands = renderer.apply({
          type: 'output',
          sessionId,
          fromSeq: cursor,
          nextSeq: page.cursor,
          data: prepared.text,
          ...(page.truncatedBefore !== undefined ? { truncatedBefore: page.truncatedBefore } : {}),
        });
        const gap = gapFromCommands(commands);
        if (gap) setLastGap(gap);
        renderer.apply({
          type: 'status',
          sessionId,
          status: page.status,
          ...(page.exitCode !== undefined ? { exitCode: page.exitCode } : {}),
        });
        setOutput(renderer.text(sessionId));
        setOutputStatus(
          `${page.status === 'running' ? 'Active' : page.status}${page.exitCode !== undefined ? ` · exit ${page.exitCode}` : ''}${page.control === 'user' ? ' · You are typing' : ' · The helper is working'}`,
        );
        // Keep the session tabs truthful without a manual refresh.
        setSessions((current) =>
          current.map((item) =>
            item.sessionId === sessionId &&
            (item.status !== page.status || (page.exitCode !== undefined && item.exitCode !== page.exitCode))
              ? {
                  ...item,
                  status: page.status,
                  ...(page.exitCode !== undefined ? { exitCode: page.exitCode } : {}),
                }
              : item,
          ),
        );
        if (waitState.keepWaiting) schedule(nextWaitDelay(waitState));
      } catch (caught) {
        if (!stopped) setError({ code: 'BINDER_DEAD', message: (caught as Error)?.message });
        stopped = true;
      } finally {
        pumping = false;
      }
    };
    void pump();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeSessionKey, renderer, runtime.client, pumpNonce]);

  /**
   * Reattach drops the local render buffer and reads the engine's retained log
   * again from the start. A trimmed log then shows its gap marker and notice.
   */
  const reattach = () => {
    if (!activeSession) return;
    renderer.apply({ type: 'close', sessionId: activeSession.sessionId });
    renderer.apply({ type: 'init', sessionId: activeSession.sessionId });
    ansiState.delete(activeSession.sessionId);
    setOutput('');
    setWaitView(null);
    setLastGap(null);
    setPumpNonce((value) => value + 1);
    showToast('Reattaching to the session');
  };

  /** Removes a reviewed recovered session's record and saved log. */
  const dismissRecovered = () => {
    if (!client || !activeSession) return;
    const target = activeSession;
    Alert.alert('Dismiss this session?', 'Its saved log and record are removed. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Dismiss',
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            await client.dismissSession({ session_id: target.sessionId });
            setActiveSessionId(undefined);
          }),
      },
    ]);
  };

  const sendInput = (text: string) => {
    if (!client || !activeSession) return;
    void run(async () => {
      await client.input({ session_id: activeSession.sessionId, text });
    });
  };

  /** The scrollback as shareable text, gap markers included. */
  const sessionExport = () => {
    const status = sessionFacts.status ?? activeSession?.status;
    const exitCode = sessionFacts.exitCode ?? activeSession?.exitCode;
    const cursor = activeSessionKey ? renderer.cursor(activeSessionKey) : undefined;
    return buildSessionExport({
      ...(activeSessionKey ? { sessionId: activeSessionKey } : {}),
      ...(activeSession?.label ? { label: activeSession.label } : {}),
      text: output,
      ...(status ? { status } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      exportedAt: Date.now(),
    });
  };

  const copyLog = async () => {
    try {
      await Clipboard.setStringAsync(sessionExport().text);
      showToast('Computer log copied');
    } catch {
      showToast('Could not copy the log');
    }
  };

  const shareLog = async () => {
    try {
      await Share.share({ title: 'SMAR computer log', message: sessionExport().text });
    } catch {
      showToast('Could not share the log');
    }
  };

  const importBatch = (row: OutboxRow) => {
    if (!client) return;
    void run(async () => {
      const result = await importOutboxBatch({
        batchId: row.batchId,
        files: row.files,
        state,
        update,
        read: (name) => client.fetchOutboxFile({ batchId: row.batchId, name }),
        sha256: sha256HexAsync,
        folder: 'general/imports',
      });
      showToast(reviewImport(result).summary);
      setLastImport({ batchId: row.batchId, review: reviewImport(result) });
      void recordOutboxImport(appAuditLog(), {
        batchId: row.batchId,
        imported: result.imported,
        skipped: result.skipped,
        failed: result.failed,
        correlationId: uiCorrelation(),
      }).catch(() => undefined);
      const applied = result.outcomes
        .filter((outcome) => outcome.status === 'imported' || outcome.status === 'reconciled')
        .map((outcome) => outcome.importId);
      if (applied.length) await client.ackOutbox({ batchId: row.batchId, importIds: applied });
      setOutbox(await client.listOutbox());
    });
  };

  const outboxRows = model.visible ? describeOutbox(outbox) : [];
  const viewer = viewerStatus({
    ...(activeSessionKey ? { cursor: renderer.cursor(activeSessionKey) } : {}),
    droppedChars: activeSessionKey ? renderer.droppedChars(activeSessionKey) : 0,
    gaps: gapSummary(output).gaps,
  });
  const terminalStatus = [outputStatus, viewer.text].filter(Boolean).join(' · ');
  const sessionFacts = activeSessionKey ? renderer.status(activeSessionKey) : {};
  const reattachView = reattachFor(activeSession);

  /**
   * Replace one conflicting Workspace file. The confirmation names the exact
   * path and both hashes; the service re-checks them before writing.
   */
  const replaceConflict = (batchId: string, row: ImportReviewRow) => {
    if (!client) return;
    const batch = outbox.find((item) => item.batchId === batchId);
    const manifestFile = batch?.files.find((item) => item.name === row.name);
    const existing = fileAtPath(state, row.path);
    if (!manifestFile || !existing) {
      showToast('The file to replace is gone; import again.');
      return;
    }
    const existingHash = workspaceContentHash(existing);
    if (!existingHash) {
      showToast('Cannot verify the existing file; rename or delete it first.');
      return;
    }
    Alert.alert(
      'Replace file?',
      `${row.path} already exists.\n\nReplace "${existing.name}" (${existingHash.slice(0, 12)}…) with "${manifestFile.name}" (${manifestFile.sha256.slice(0, 12)}…)?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              const result = await importOutboxBatch({
                batchId,
                files: [manifestFile],
                state,
                update,
                read: (name) => client.fetchOutboxFile({ batchId, name }),
                sha256: sha256HexAsync,
                folder: 'general/imports',
                attempt: `replace-${Date.now().toString(36)}`,
                overwrite: {
                  path: row.path,
                  existingFileId: existing.id,
                  existingSha256: existingHash,
                  newSha256: manifestFile.sha256,
                },
              });
              const review = reviewImport(result);
              showToast(review.summary);
              setLastImport({ batchId, review });
              void recordOverwrite(appAuditLog(), {
                path: row.path,
                existingSha: existingHash,
                newSha: manifestFile.sha256,
                correlationId: uiCorrelation(),
              }).catch(() => undefined);
              setOutbox(await client.listOutbox());
            }),
        },
      ],
    );
  };

  const run = async (action: () => Promise<void>) => {
    try {
      setError(undefined);
      await action();
      await refresh();
    } catch (caught) {
      setError({ code: 'FAILED', message: (caught as Error)?.message });
    }
  };

  const startShell = () => {
    if (!client) return;
    void run(async () => {
      // If there's no active rootfs, provision it first.
      const rootfs = await client.rootfsStatus();
      if (!hasActiveRootfs(rootfs)) {
        applyEngine('provisioning');
        await client.provisionRootfs();
        // Poll until ready or failed.
        for (let attempt = 0; attempt < 240; attempt += 1) {
          const status = await client.rootfsStatus();
          if (hasActiveRootfs(status)) {
            applyEngine('ready');
            showToast('Linux environment ready');
            break;
          }
          if (status.state === 'failed' || (!status.busy && status.state === 'idle')) {
            applyEngine('failed', status.error ?? 'The Linux environment setup did not finish. Retry to continue.');
            break;
          }
          applyEngine('provisioning');
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
      // Now start the shell (will succeed if provisioning finished).
      const started = await client.start({ mode: 'interactive' });
      setActiveSessionId(started.sessionId);
    });
  };

  const downloadAndInstall = async (resolved: ResolvedEngineRelease) => {
    const release = runtime.release;
    if (!release) return;
    setInstalling(true);
    setError(undefined);
    try {
      const prepared = await fetchEngineApk({
        source: release.source,
        resolved,
        sha256: sha256HexAsync,
      });
      if (!prepared.ok) {
        setError({ code: 'FAILED', message: prepared.error });
        return;
      }
      const handed = await handOffEngineInstall(prepared.value, release.installer);
      if (!handed.ok) {
        setError({ code: 'FAILED', message: handed.error });
        return;
      }
      showToast('Installer opened. Follow the system prompt.');
    } catch (caught) {
      setError({ code: 'FAILED', message: (caught as Error)?.message });
    } finally {
      setInstalling(false);
    }
  };

  const installEngine = async (id: 'install' | 'update') => {
    const release = runtime.release;
    if (!release) {
      Alert.alert(
        id === 'install' ? 'Install the Linux engine' : 'Update the Linux engine',
        'Use the SMAR Linux Engine APK from the same GitHub release as SMAR Power, install it, then open Computer again.',
      );
      return;
    }
    setInstalling(true);
    setError(undefined);
    try {
      // Step one: verify the signed manifest. No APK bytes are downloaded
      // until the user confirms the version and size.
      const resolved = await resolveEngineRelease({
        source: release.source,
        context: {
          installedManifestVersion: release.installedManifestVersion,
          protocolVersion: PROTOCOL_VERSION,
          abi: release.abi ?? SUPPORTED_ABI,
          trustedKeyIds: release.trustedKeyIds,
        },
        engineInstalled: id === 'update',
      });
      if (!resolved.ok) {
        setError({ code: 'FAILED', message: resolved.error });
        return;
      }
      Alert.alert(
        id === 'install' ? 'Install the Linux engine?' : 'Update the Linux engine?',
        `${describeResolvedRelease(resolved.value)}\n\nThe manifest signature is checked first, and the APK is verified against it before the installer opens.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Download and install',
            onPress: () => {
              void downloadAndInstall(resolved.value);
            },
          },
        ],
      );
    } catch (caught) {
      setError({ code: 'FAILED', message: (caught as Error)?.message });
    } finally {
      setInstalling(false);
    }
  };

  /** Reflect a new engine state in both the process runtime and this screen. */
  const applyEngine = (engine: TerminalRuntime['engine'], detail?: string) => {
    const current = getTerminalRuntime();
    const next: TerminalRuntime = { ...current, engine };
    if (detail) next.detail = detail;
    else delete next.detail;
    setTerminalRuntime(next);
    setRuntime(next);
  };

  /** Poll the engine until the rootfs setup finishes or fails. */
  const waitForRootfs = async () => {
    const engine = getTerminalRuntime().client;
    if (!engine) return;
    let status = await engine.rootfsStatus();
    for (let attempt = 0; attempt < 240; attempt += 1) {
      if (hasActiveRootfs(status)) {
        applyEngine('ready');
        showToast('Linux environment ready');
        return;
      }
      if (status.state === 'failed' || (!status.busy && status.state === 'idle')) break;
      applyEngine('provisioning');
      await new Promise((resolve) => setTimeout(resolve, 1500));
      status = await engine.rootfsStatus();
    }
    if (hasActiveRootfs(status)) {
      applyEngine('ready');
      showToast('Linux environment ready');
      return;
    }
    applyEngine('failed', status.error ?? 'The Linux environment setup did not finish. Retry to continue.');
  };

  /** One-time setup of the bundled Debian root filesystem. */
  const provision = () => {
    if (!client) return;
    applyEngine('provisioning');
    void run(async () => {
      await client.provisionRootfs();
      await waitForRootfs();
    });
  };

  const handleSetupAction = (id: SetupActionId) => {
    if (id === 'install' || id === 'update') {
      void installEngine(id);
      return;
    }
    if (id === 'provision') {
      provision();
      return;
    }
    if (id === 'retry') {
      // A failed rootfs setup is retried by starting the setup again.
      if (runtime.engine === 'failed' && client) {
        provision();
        return;
      }
      void refresh();
      showToast('Retrying');
      return;
    }
    if (id === 'stop-sessions' && client) {
      void run(async () => {
        for (const session of sessions) await client.kill({ session_id: session.sessionId });
      });
    }
    // repair/reset are offered only when the engine client exposes them.
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.md }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 24, fontWeight: '600', color: colors.text, letterSpacing: -0.4 }}>
              Computer
            </Text>
            <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>On this phone</Text>
          </View>
          <Text style={{ fontSize: 11, color: colors.muted, maxWidth: 150, textAlign: 'right' }}>
            {model.storage.text}
          </Text>
        </View>

        {model.banner ? (
          <View
            style={[
              styles.banner,
              {
                backgroundColor: colors.soft,
                borderLeftColor: model.banner.tone === 'info' ? colors.lineStrong : colors.accent,
              },
            ]}
          >
            <Text style={{ fontSize: 13, color: colors.text2, lineHeight: 19 }}>
              {model.banner.text.includes("You're in control")
                ? 'You are typing. The helper is paused until you let it take over.'
                : model.banner.text}
            </Text>
          </View>
        ) : null}

        {model.setup ? (
          <View style={[styles.panel, { backgroundColor: colors.soft }]}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{model.setup.title}</Text>
            <Text style={{ fontSize: 13, color: colors.muted, marginTop: 6, lineHeight: 19 }}>
              {model.setup.body}
            </Text>
            {model.setup.steps.map((step) => (
              <Text key={step} style={{ fontSize: 13, color: colors.text2, marginTop: 8, lineHeight: 19 }}>
                • {step}
              </Text>
            ))}
            {model.setup.actions.map((action) => (
              <Button
                key={action.id}
                label={action.label}
                variant={action.variant}
                disabled={installing && (action.id === 'install' || action.id === 'update')}
                onPress={() => handleSetupAction(action.id)}
                style={{ marginTop: space.sm }}
              />
            ))}
            {installing ? (
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>
                Checking the signed release and opening the installer…
              </Text>
            ) : null}
          </View>
        ) : null}

        {model.tabs.length ? (
          <>
            <SectionLabel>Sessions</SectionLabel>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {model.tabs.map((tab, idx) => (
                <Pressable
                  key={tab.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab.active }}
                  onPress={() => setActiveSessionId(tab.id)}
                  style={[
                    styles.tab,
                    {
                      backgroundColor: tab.active ? colors.accent : colors.soft,
                      borderColor: tab.active ? colors.accent : colors.line,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 12, fontWeight: '600', color: tab.active ? '#fff' : colors.text }}
                  >
                    Session {idx + 1}
                  </Text>
                  <Text numberOfLines={1} style={{ fontSize: 10, color: tab.active ? '#fff' : colors.muted }}>
                    {tab.status === 'running' ? 'Active' : tab.status}
                    {tab.exitCode !== undefined ? ` · exit ${tab.exitCode}` : ''}
                    {tab.recovered ? ' · recovered' : ''}
                    {tab.control === 'user' ? ' · You are typing' : ' · The helper is working'}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {model.actions.newShell && sessions.length ? (
              <Button label="New session" variant="ghost" small onPress={startShell} style={{ marginTop: space.sm }} />
            ) : null}
          </>
        ) : null}

        {model.actions.openBrowser ? (
          <Button
            label="Open browser"
            variant="ghost"
            onPress={() => navigation.navigate('Browser')}
            style={{
              marginTop: space.sm,
              borderWidth: 1,
              borderColor: colors.lineStrong,
              backgroundColor: colors.soft,
            }}
          />
        ) : null}

        {model.empty ? (
          <>
            <View style={[styles.panel, { backgroundColor: colors.soft, marginTop: space.md }]}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>{model.empty.title}</Text>
              <Text style={{ fontSize: 13, color: colors.muted, marginTop: 6, lineHeight: 19 }}>
                {model.empty.body}
              </Text>
            </View>
            {client && model.actions.newShell ? (
              <Button label="New session" onPress={startShell} style={{ marginTop: space.md }} />
            ) : null}
          </>
        ) : null}

        {activeSession && client ? (
          <>
            <SectionLabel>Session</SectionLabel>
            <View style={[styles.panel, { backgroundColor: colors.soft }]}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text2 }}>
                Session {Math.max(1, sessions.findIndex((s) => s.sessionId === activeSession.sessionId) + 1)} ·{' '}
                {activeSession.status === 'running' ? 'Active' : activeSession.status}
                {activeSession.exitCode !== undefined ? ` · exit ${activeSession.exitCode}` : ''}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>
                Folder: {activeSession.cwd === '/home/smar' || activeSession.cwd === '~' ? 'Home' : activeSession.cwd}
                {' · '}
                {activeSession.control === 'user' ? 'You are typing' : 'The helper is working'}
              </Text>
              {activeSession.recovered ? (
                <Text style={{ fontSize: 11, color: colors.accent, marginTop: 4, lineHeight: 16 }}>
                  Recovered from a previous engine run
                  {activeSession.updatedAt !== undefined
                    ? ` · updated ${new Date(activeSession.updatedAt).toLocaleString()}`
                    : ''}
                  {activeSession.error ? `\n${activeSession.error}` : ''}
                </Text>
              ) : null}
              {reattachView.offered ? (
                <View style={{ marginTop: space.sm }}>
                  <Text style={{ fontSize: 11, color: colors.muted, lineHeight: 16 }}>{reattachView.hint}</Text>
                  <Button label="Reattach" variant="ghost" onPress={reattach} style={{ marginTop: 4 }} />
                </View>
              ) : null}
              {canDismissRecovered(activeSession) ? (
                <Button
                  label="Dismiss session"
                  variant="danger"
                  onPress={dismissRecovered}
                  style={{ marginTop: space.sm }}
                />
              ) : null}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md }}>
                {model.actions.interrupt ? (
                  <Button
                    label="Stop"
                    onPress={() =>
                      void run(async () => {
                        await client.interrupt({ session_id: activeSession.sessionId });
                      })
                    }
                    style={{ flex: 1 }}
                  />
                ) : null}
                {model.actions.kill ? (
                  <Button
                    label="End session"
                    variant="danger"
                    onPress={() =>
                      void run(async () => {
                        await client.kill({ session_id: activeSession.sessionId });
                      })
                    }
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>
              {model.actions.takeControl || model.actions.resumeAgent ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
                  {model.actions.takeControl ? (
                    <Button
                      label="Take control"
                      variant="ghost"
                      onPress={() =>
                        void run(async () => {
                          await client.setControl({ session_id: activeSession.sessionId, control: 'user' });
                        })
                      }
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {model.actions.resumeAgent ? (
                    <Button
                      label="Let the helper take over"
                      onPress={() =>
                        void run(async () => {
                          await client.setControl({ session_id: activeSession.sessionId, control: 'agent' });
                        })
                      }
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
              ) : null}
              {model.actions.stopAll ? (
                <Button
                  label="Stop everything"
                  variant="danger"
                  onPress={() =>
                    void run(async () => {
                      for (const session of sessions) await client.kill({ session_id: session.sessionId });
                    })
                  }
                  style={{ marginTop: space.sm }}
                />
              ) : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.md }}>
                <TextInput
                  value={inputDraft}
                  onChangeText={setInputDraft}
                  placeholder="Type a command…"
                  placeholderTextColor={colors.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onSubmitEditing={() => {
                    sendInput(`${inputDraft}\n`);
                    setInputDraft('');
                  }}
                  style={{
                    flex: 1,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.line,
                    borderRadius: radius,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    color: colors.text,
                    fontSize: 13,
                  }}
                />
                <Button
                  label="Send"
                  onPress={() => {
                    sendInput(`${inputDraft}\n`);
                    setInputDraft('');
                  }}
                />
                <Button
                  label="Keys"
                  variant="ghost"
                  small
                  onPress={() => setShowKeys((current) => !current)}
                />
              </View>
              {showKeys ? <TerminalKeyRow onKey={sendInput} /> : null}
              <TerminalSurfaceHost
                key={activeSessionKey ?? 'none'}
                connected={runtime.Surface !== undefined}
                {...(activeSessionKey ? { sessionId: activeSessionKey } : {})}
                surface={runtime.Surface}
                text={output}
                status={terminalStatus}
                statusTone={viewer.tone}
                {...(sessionFacts.status ? { sessionStatus: sessionFacts.status } : {})}
                {...(sessionFacts.exitCode !== undefined ? { exitCode: sessionFacts.exitCode } : {})}
                onData={sendInput}
                onReady={(handle) => {
                  surfaceHandle.current = handle;
                  if (handle) handle.reset(output);
                }}
              />
              {!output && !error && outputStatus !== undefined && !waitView?.keepWaiting ? (
                <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>
                  Nothing has been printed yet.
                </Text>
              ) : null}
              {waitView?.keepWaiting && !output ? (
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>{waitView.label}</Text>
              ) : null}
              {lastGap ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
                  <Text style={{ flex: 1, fontSize: 11, color: colors.accent, lineHeight: 16 }}>
                    {describeGap(lastGap)}
                  </Text>
                  <Button label="Dismiss" variant="ghost" small onPress={() => setLastGap(null)} />
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
                <Button label="Copy log" variant="ghost" small onPress={() => void copyLog()} />
                <Button label="Share log" variant="ghost" small onPress={() => void shareLog()} />
              </View>
            </View>
          </>
        ) : null}

        {client ? <ApprovalPanel client={client} onNotice={showToast} /> : null}
        {client ? <PackManagerPanel client={client} onNotice={showToast} /> : null}

        {outboxRows.length ? (
          <>
            <SectionLabel>From the computer</SectionLabel>
            {outboxRows.map((row) => (
              <View key={row.batchId} style={[styles.panel, { backgroundColor: colors.soft, marginBottom: space.sm }]}>
                <Text style={{ fontSize: 13, color: colors.text2 }}>
                  {row.batchId} · {row.files.length} file{row.files.length === 1 ? '' : 's'} ·{' '}
                  {Math.max(1, Math.round(row.totalBytes / 1024))} KB
                </Text>
                {row.files.slice(0, 5).map((file) => (
                  <Text key={file.name} style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>
                    {file.name} · {Math.max(1, Math.round(file.size / 1024))} KB · {file.mime}
                  </Text>
                ))}
                {row.files.length > 5 ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>+{row.files.length - 5} more</Text>
                ) : null}
                {row.errors.length ? (
                  <Text style={{ fontSize: 12, color: colors.accent, marginTop: 4 }}>{row.errors[0]}</Text>
                ) : null}
                <Button label="Import to Files" onPress={() => importBatch(row)} style={{ marginTop: space.sm }} />
              </View>
            ))}
          </>
        ) : null}

        {lastImport ? (
          <>
            <SectionLabel>Last import</SectionLabel>
            <View style={[styles.panel, { backgroundColor: colors.soft }]}>
              <Text style={{ fontSize: 13, color: colors.text2 }}>{lastImport.review.summary}</Text>
              {lastImport.review.rows.slice(0, 8).map((row, index) => (
                <View key={`${row.name}-${row.status}-${index}`} style={{ marginTop: 6 }}>
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {row.name} · {row.status}
                    {row.detail ? ` · ${row.detail}` : ''}
                  </Text>
                  {row.status === 'conflict' ? (
                    <Button
                      label="Replace existing"
                      variant="danger"
                      onPress={() => replaceConflict(lastImport.batchId, row)}
                      style={{ marginTop: 4 }}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderLeftWidth: 3,
    borderRadius: radius,
    padding: 10,
    marginBottom: space.md,
  },
  panel: {
    borderRadius: radius,
    padding: 14,
  },
  tab: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
    paddingHorizontal: 12,
    paddingVertical: 8,
    maxWidth: 200,
  },
});

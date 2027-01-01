import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  AppState as NativeAppState,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useStore } from '../store/AppStore';
import { useTheme, radius, space } from '../theme';
import { getBrowserRuntime } from '../services/browser/runtime';
import { getTerminalRuntime } from '../services/terminal/runtime';
import { browserStore, type BrowserStoreSnapshot } from '../services/browser/browserStore';
import {
  isNearScrollBottom,
  shouldFollowContentResize,
  shouldScrollOnMessageEvent,
} from '../lib/chatScroll';
import {
  appendWhiteboxTurn,
  type WhiteboxPromptSnapshot,
  type WhiteboxRoundRecord,
  type WhiteboxVerificationRecord,
} from '../lib/whiteboxTrace';
import {
  activeSessionId,
  applyCompaction,
  contextAllowance,
  deleteSession,
  estimateTokens,
  KEEP_RECENT,
  localSummary,
  needsCompaction,
  renameSession,
  sessionMessages,
  sessionsFor,
  startSession,
  switchSession,
  transcriptForSummary,
} from '../lib/sessions';
import { effectiveModelFor, modelProfileFor, verifierProfileFor } from '../lib/modelProfile';
import { likelyVisionModel } from '../lib/providers';
import {
  agentById,
  agentFolder,
  approveDraftOnce,
  fileAtPath,
  filePath,
  formatRelative,
  recordMemory,
  clearAgentMemory,
  createAgentFromDraft,
  deleteAgent,
  markDraftCardApproved,
  pathFolder,
  pathTopFolder,
  readableFiles,
  removeWorkspaceFile,
  scopedWritePath,
} from '../lib/actions';
import {
  configHint,
  extractMemory,
  isConfigured,
  requestOverheadTokens,
  runVerifierCompletion,
  streamReply,
  summarizeHistory,
} from '../services/llm';
import {
  abortActiveRun,
  applyCompleteTask,
  applyUpdatePlan,
  clearRunPending,
  createRunStallTracker,
  createTaskRun,
  evaluateNoToolResponse,
  evaluateRunStall,
  extendRunBudget,
  formatRunContextBlock,
  getActiveRunForSession,
  inferRunProfile,
  latestSessionRun,
  recordToolEnd,
  recordToolStart,
  registerActiveRun,
  setRunPending,
  unregisterActiveRun,
  upsertRunInState,
} from '../services/agentRun';
import { TaskRunCard } from '../components/TaskRunCard';
import { ThinkingCard } from '../components/ThinkingCard';
import {
  buildCriteriaPrompt,
  buildEvaluationPrompt,
  buildRepairPrompt,
  checkArithmeticConsistency,
  hasBrowserClaim,
  normalizeVisualResponse,
  parseCriteriaResult,
  parseEvaluationResult,
  runDeterministicGates,
  shouldVerifyTurn,
} from '../services/verification/responseGates';
import {
  HiddenVisualProbe,
  type VisualProbeRequest,
  type VisualProbeResult,
} from '../components/HiddenVisualProbe';
import { draftFromSpec, heuristicSpec } from '../services/builder';
import { demoReply, demoSpecReply } from '../services/demo';
import { createToolRunner, type ToolStep } from '../services/tools';
import { wakeAndOpenManagedApp } from '../services/terminal/appLauncher';
import { File as FsFile } from 'expo-file-system';
import { chatPhotoDataUri, deleteChatPhotos, photoUrisIn, saveChatPhoto } from '../lib/photoStore';
import { filePhotoIntoWorkspace } from '../lib/photoWorkspace';
import { startWalk, stopWalk, walkStatus } from '../services/walkTracker';
import { haptic, playSound } from '../services/sound';
import { uid } from '../lib/id';
import { VisualCard } from '../components/VisualCard';
import { VisualActionValidator } from '../visual/validateAction';
import { parseVisualSegments } from '../visual/uiBlocks';
import { parseDeclarativeVisual } from '../visual/declarative';
import { groupToolSteps, toolGroupLines } from '../lib/toolLog';
import { plainToolStep, summarizeToolWork } from '../lib/toolCopy';
import type { AppState, Attachment, Draft, Message, WorkspaceFile } from '../types';
import type { RootStackParamList } from '../navigation';
import {
  Avatar,
  Button,
  Chip,
  Core,
  IconButton,
  KeyValue,
  RichText,
  SectionLabel,
  Segmented,
  Sheet,
  Spinner,
  Switch,
} from '../components/ui';
import { ImageViewer } from '../components/ImageViewer';

type ChatRoute = RouteProp<RootStackParamList, 'Chat'>;
type Nav = NativeStackNavigationProp<RootStackParamList>;

const QUICK: Record<string, string[]> = {
  builder: ['What can you do?', 'Make it more casual', 'Fix my helpers'],
  fashion: ['Outfit for Friday', 'What did you save?', 'Check this photo'],
  trip: ['What is pending?', 'Pack the bag', 'Change the dates'],
  fitness: ['Log a session', 'Next week', 'Show the plan'],
  mealprep: ['Plan the week', 'What is in the pantry?', 'Shopping list'],
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isHelperWorkFile(file: WorkspaceFile): boolean {
  const p = filePath(file);
  return /^tool-output\//i.test(p) || /-\d{10,}\.md$/i.test(file.name);
}

function displayFileTitle(file: WorkspaceFile): string {
  const raw = file.name || filePath(file).split('/').pop() || 'Note';
  return raw.replace(/\.md$/i, '');
}

/** Errors worth retrying automatically when the app returns or the network recovers. */
const AUTO_RETRYABLE = /network|reach|timeout|60s|stalled|rate-limit|try again|connection|empty reply|429|502|503|504/i;

export default function ChatScreen() {
  const route = useRoute<ChatRoute>();
  const navigation = useNavigation<Nav>();
  const { state, apiKeys, mcpSecrets, setMcpSecret, update, patchMessage, showToast } = useStore();
  const { colors, energy, omni } = useTheme();
  const insets = useSafeAreaInsets();
  const agentId = route.params.agentId;
  const agent = agentById(state, agentId);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [expandedVisual, setExpandedVisual] = useState<{ visualId: string; title: string; version?: number } | null>(null);
  const [visualProbe, setVisualProbe] = useState<VisualProbeRequest | null>(null);
  const probeQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  // One pending resolver per probe id: overlapping probes never overwrite or
  // clear each other, and every probe is bounded by its own watchdog timer.
  const probeResolversRef = useRef<
    Map<string, { resolve: (res: VisualProbeResult) => void; timer: ReturnType<typeof setTimeout> }>
  >(new Map());
  const cancelPendingProbes = useCallback((reason = 'Visual check cancelled.') => {
    const pending = probeResolversRef.current;
    probeResolversRef.current = new Map();
    pending.forEach((entry, id) => {
      clearTimeout(entry.timer);
      entry.resolve({ id, ok: false, errors: [reason] });
    });
    setVisualProbe(null);
  }, []);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toolSteps, setToolSteps] = useState<ToolStep[]>([]);
  const [liveThinking, setLiveThinking] = useState('');
  const [liveThinkingStart, setLiveThinkingStart] = useState<number | undefined>(undefined);
  const [livePhase, setLivePhase] = useState('Thinking…');
  const liveThinkingRef = useRef('');
  const liveThinkingStartRef = useRef<number>(Date.now());
  // Which grouped tool entries are expanded in the live "Working" card.
  const [openToolGroups, setOpenToolGroups] = useState<Record<string, boolean>>({});
  const [workingExpanded, setWorkingExpanded] = useState(false);
  const [readsExpanded, setReadsExpanded] = useState(false);
  const [showWorkFilesInReads, setShowWorkFilesInReads] = useState(false);
  const [sheet, setSheet] = useState<'agent' | 'sessions' | 'edit' | 'attach' | null>(null);
  const [editingDraft, setEditingDraft] = useState<Draft | null>(null);
  const [compactBusy, setCompactBusy] = useState(false);
  const [dismissedRunIds, setDismissedRunIds] = useState<Set<string>>(() => new Set());
  const [, forceRetryRender] = useState(0);

  // The drain read: a bar that empties while compaction runs, then refills.
  const [drainVisible, setDrainVisible] = useState(false);
  const drain = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (compactBusy) {
      setDrainVisible(true);
      drain.setValue(1);
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(drain, { toValue: 0.06, duration: 2400, useNativeDriver: false }),
          Animated.timing(drain, { toValue: 1, duration: 1, useNativeDriver: false }),
        ]),
      );
      loop.start();
      return () => loop.stop();
    }
    Animated.timing(drain, { toValue: 1, duration: 240, useNativeDriver: false }).start(({ finished }) => {
      if (finished) setDrainVisible(false);
    });
  }, [compactBusy, drain]);
  const drainWidth = drain.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const [viewer, setViewer] = useState<{ uri: string; title?: string } | null>(null);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const isNearBottomRef = useRef(true);
  const scrollMetricsRef = useRef({ offsetY: 0, viewportHeight: 0, contentHeight: 0 });
  const pendingRevealVisualIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Last provider-reported prompt size, per session: ground truth for the
  // compaction trigger between requests.
  const usageRef = useRef<{ sessionId: string; provider: string; model: string; promptTokens: number } | null>(null);
  const toolStepsRef = useRef<ToolStep[]>([]);
  const sendingRef = useRef(false);
  const sendRef = useRef<
    ((preset?: string, options?: { retry?: boolean; auto?: boolean }) => Promise<void>) | null
  >(null);
  const retryRef = useRef<{
    placeholderId: string;
    userMessageId: string;
    text: string;
    attachments: Attachment[];
    error: string;
  } | null>(null);
  const autoRetryRef = useRef(0);
  // Monotonic turn identity: switching chat/session (or starting a new turn)
  // invalidates any older in-flight turn so its UI updates are ignored.
  const turnSeqRef = useRef(0);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);

  // Switches the chat into a clean turn context: any in-flight turn from the
  // previous chat is invalidated and aborted, pending visual probes settle, and
  // the UI state resets so no stale "Replying." banner or steps can stick.
  const resetTurnContext = useCallback(
    (reason = 'Visual check cancelled.') => {
      turnSeqRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      cancelPendingProbes(reason);
      sendingRef.current = false;
      setSending(false);
      toolStepsRef.current = [];
      setToolSteps([]);
      setError(null);
      setAttachments([]);
      retryRef.current = null;
      autoRetryRef.current = 0;
      setExpandedVisual(null);
    },
    [cancelPendingProbes],
  );

  const sessionId = activeSessionId(state, agentId);
  const messages = sessionMessages(state, agentId);
  const sessions = sessionsFor(state, agentId);
  const configured = isConfigured(state.settings, apiKeys);
  const quick = QUICK[agentId] ?? ['What can you help me with?', 'What notes do you have?', 'Start a plan'];

  useEffect(() => {
    if (agent && agent.unread) {
      update((draft) => {
        const target = draft.agents.find((item) => item.id === agentId);
        if (target) target.unread = 0;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  useEffect(() => {
    isNearBottomRef.current = true;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 60);
    return () => clearTimeout(timer);
  }, [agentId, sessionId]);

  useEffect(() => {
    if (!shouldScrollOnMessageEvent({ reason: 'agent-append', isNearBottom: isNearBottomRef.current })) {
      return;
    }
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(timer);
  }, [messages.length]);

  // Return to the app: if a retryable turn failed, try it again now.
  useEffect(() => {
    const sub = NativeAppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      const failed = retryRef.current;
      if (!failed || !AUTO_RETRYABLE.test(failed.error)) return;
      void sendRef.current?.(undefined, { retry: true, auto: true });
    });
    return () => sub.remove();
  }, []);

  // While the app is open and a retryable failure is pending, retry slowly.
  useEffect(() => {
    const timer = setInterval(() => {
      const failed = retryRef.current;
      if (!failed || !AUTO_RETRYABLE.test(failed.error)) return;
      void sendRef.current?.(undefined, { retry: true, auto: true });
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  // Switching helpers or sessions is a new turn context: abort any in-flight
  // turn from the previous chat and clear its UI state immediately so the new
  // chat cannot show a stuck "Replying..." banner or stale steps. Unmounting
  // aborts as well.
  useEffect(() => {
    resetTurnContext('Switched chats.');
  }, [agentId, sessionId, resetTurnContext]);

  useEffect(() => {
    return () => {
      turnSeqRef.current += 1;
      abortRef.current?.abort();
      const pending = probeResolversRef.current;
      probeResolversRef.current = new Map();
      pending.forEach((entry, id) => {
        clearTimeout(entry.timer);
        entry.resolve({ id, ok: false, errors: ['Leaving the chat.'] });
      });
    };
  }, []);

  // Reopening a chat or the app must not lose the Retry action: rebuild the
  // pending turn from its failed bubble and the user message just before it.
  useEffect(() => {
    // A pending retry belongs to the session it failed in. After switching
    // chats, drop it so Retry (or the auto-retry timer) can never target the
    // previous session's failed turn.
    if (retryRef.current && !messages.some((item) => item.id === retryRef.current?.placeholderId)) {
      retryRef.current = null;
      autoRetryRef.current = 0;
    }
    if (retryRef.current || sendingRef.current) return;
    let failedIndex = -1;
    for (let index = messages.length - 1; index >= 0; index--) {
      const item = messages[index];
      if (item.from === 'agent' && item.kind === 'card' && item.card?.type === 'info') continue;
      if (item.from === 'agent' && item.status === 'failed') failedIndex = index;
      break;
    }
    if (failedIndex < 0) return;
    const failed = messages[failedIndex];
    for (let index = failedIndex - 1; index >= 0; index--) {
      const user = messages[index];
      if (user.from !== 'me') continue;
      retryRef.current = {
        placeholderId: failed.id,
        userMessageId: user.id,
        text: user.text ?? '',
        attachments: user.attachments ?? [],
        error: failed.error ?? 'The reply failed.',
      };
      forceRetryRender((value) => value + 1);
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, sessionId]);

  const scrollToEnd = () => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 40);
  };
  const scrollIfFollowing = () => {
    if (shouldScrollOnMessageEvent({ reason: 'agent-append', isNearBottom: isNearBottomRef.current })) {
      scrollToEnd();
    }
  };
  // While tokens stream in, content grows every ~40ms: an animated scroll is
  // then always running, and Android cancels taps on children during a scroll
  // - which is why Stop used to miss. Growth scrolls without animation.
  const scrollToEndQuiet = () => scrollRef.current?.scrollToEnd({ animated: false });

  const compactSession = useCallback(
    async (list: Message[]): Promise<Message[]> => {
      if (!agent) return list;
      if (list.length <= KEEP_RECENT + 2) return list;
      setCompactBusy(true);
      const started = Date.now();
      try {
        let summary = '';
        if (configured) {
          summary = await summarizeHistory(
            state,
            apiKeys,
            agent,
            transcriptForSummary(list.slice(0, -KEEP_RECENT)),
          ).catch(() => '');
        }
        const text = summary || localSummary(list.slice(0, -KEEP_RECENT));
        const compacted = applyCompaction(list, text);
        update((draft) => {
          const all = draft.messages[agentId] ?? [];
          const others = all.filter((message) => message.sessionId !== sessionId);
          draft.messages[agentId] = [...others, ...compacted].sort((a, b) => a.at - b.at);
          const session = draft.sessions[agentId]?.find((item) => item.id === sessionId);
          if (session) session.updatedAt = Date.now();
        });
        return compacted;
      } finally {
        // Keep the drain readable even when the summary is local and instant.
        const left = 650 - (Date.now() - started);
        if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
        // The history just changed, so the last measured prompt no longer applies.
        usageRef.current = null;
        setCompactBusy(false);
      }
    },
    [agent, agentId, apiKeys, configured, sessionId, state, update],
  );

  // Browser panel snapshot and private-origin confirmation.
  const [browserSnap, setBrowserSnap] = useState<BrowserStoreSnapshot>(() => browserStore.getSnapshot());

  useEffect(() => {
    const unsub = browserStore.subscribe(() => setBrowserSnap(browserStore.getSnapshot()));
    browserStore.setResumeHandler(() => {
      if (!sendingRef.current) {
        void sendRef.current?.("I've given control back - continue");
      }
    });
    return () => {
      unsub();
      browserStore.setResumeHandler(null);
    };
  }, []);

  const confirmPrivateOrigin = useCallback((origin: string): Promise<boolean> => {
    if (browserStore.confirmedOrigins.has(origin)) return Promise.resolve(true);
    return new Promise((resolve) => {
      Alert.alert('Open a local address?', `Allow the helper to open ${origin} in the in-app browser?`, [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        {
          text: 'Open',
          onPress: () => {
            browserStore.confirmedOrigins.add(origin);
            resolve(true);
          },
        },
      ]);
    });
  }, []);

  // Visual action validator and scroll/viewport tracking used by the message list.
  const validatorRef = useRef<VisualActionValidator | null>(null);
  if (!validatorRef.current) {
    validatorRef.current = new VisualActionValidator();
  }
  useEffect(() => {
    validatorRef.current?.reset();
  }, [agentId, sessionId]);

  const [scrollViewport, setScrollViewport] = useState({ y: 0, height: 0 });
  const messageYRef = useRef<Record<string, number>>({});
  const visualYRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!expandedVisual || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setExpandedVisual(null);
      return true;
    });
    return () => sub.remove();
  }, [expandedVisual]);

  // Below every hook: an early return above any hook would change hook order
  // if the agent is deleted while this chat is open (issue 34).
  if (!agent) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.muted }}>That helper no longer exists.</Text>
        <Button label="Back to chats" onPress={() => navigation.goBack()} style={{ marginTop: 12 }} />
      </View>
    );
  }

  // The model's real context window (when known) drives the compaction budget.
  const modelContextWindow = modelProfileFor(
    state.settings.provider,
    effectiveModelFor(state.settings, agent),
    state.settings.contextWindowOverride,
  ).contextWindow;

  const persistToolWrites = (workingState: typeof state) => {
    update((draft) => {
      const prevIds = new Set(draft.agents.map((item) => item.id));
      const nextIds = new Set(workingState.agents.map((item) => item.id));
      draft.files = workingState.files;
      draft.agents = workingState.agents;
      for (const item of workingState.agents) {
        if (!prevIds.has(item.id)) {
          if (workingState.sessions[item.id]) draft.sessions[item.id] = workingState.sessions[item.id];
          if (workingState.activeSessions[item.id]) draft.activeSessions[item.id] = workingState.activeSessions[item.id];
          if (workingState.messages[item.id]) draft.messages[item.id] = workingState.messages[item.id];
        }
      }
      for (const id of prevIds) {
        if (!nextIds.has(id)) {
          delete draft.sessions[id];
          delete draft.activeSessions[id];
          delete draft.messages[id];
        }
      }
      if (workingState.mcpServers) draft.mcpServers = workingState.mcpServers;
      if (workingState.scheduledJobs) draft.scheduledJobs = workingState.scheduledJobs;
      if (workingState.reminders) draft.reminders = workingState.reminders;
      if (workingState.auditLog) draft.auditLog = workingState.auditLog;
      if (workingState.settings?.defaultAgent) draft.settings.defaultAgent = workingState.settings.defaultAgent;
    });
  };

  const send = async (preset?: string, options?: { retry?: boolean; auto?: boolean; resumeRun?: import('../types').TaskRun }) => {
    // `sending` is async state: two fast taps could both pass that guard.
    if (sendingRef.current) return;
    const failed = options?.retry ? retryRef.current : null;
    if (options?.auto) {
      if (!failed || autoRetryRef.current >= 3 || !AUTO_RETRYABLE.test(failed.error)) return;
    }
    const retrying = Boolean(failed);
    const resumingRun = options?.resumeRun;
    // A normal reply to a run paused on a blocker (waiting_user) resumes it.
    const waitingRun =
      !retrying && !resumingRun
        ? latestSessionRun(state.runs, agentId, sessionId ?? 'default')
        : undefined;
    const resumeTarget =
      resumingRun ?? (waitingRun && waitingRun.status === 'waiting_user' ? waitingRun : undefined);
    const text = retrying
      ? failed!.text
      : resumingRun
        ? (preset ?? 'Continue the active task from the checkpoint.').trim()
        : (preset ?? input).trim();
    const outgoing = retrying ? failed!.attachments : attachments;
    if (!text && !outgoing.length) return;
    if (!retrying && agent.photoInput === false && outgoing.some((item) => item.kind === 'image')) {
      showToast('Photos are off for this helper (Photo input). Edit the helper plan to turn them on.');
      return;
    }
    // Per-turn identity: if the chat/session changes or a draft is approved
    // mid-turn, this turn becomes stale and must not touch shared UI state.
    const turnId = ++turnSeqRef.current;
    const isStale = () => turnSeqRef.current !== turnId;
    sendingRef.current = true;
    if (!retrying) setInput('');
    // Attachments stay in the composer until the reply succeeds, so a failed
    // photo turn can be retried without picking the photo again.
    // Photos live on disk now; resolve them to data URIs for vision models
    // while this turn's attachments are still at hand.
    const visionImages = outgoing
      .filter((attachment) => attachment.kind === 'image')
      .map(
        (attachment) =>
          attachment.dataUri ??
          (attachment.uri ? chatPhotoDataUri(attachment.uri, attachment.type) : null),
      )
      .filter((value): value is string => !!value)
      .slice(-2);
    setError(null);
    setToolSteps([]);
    toolStepsRef.current = [];
    liveThinkingRef.current = '';
    setLiveThinking('');
    const startedAt = Date.now();
    liveThinkingStartRef.current = startedAt;
    setLiveThinkingStart(startedAt);
    setLivePhase('Thinking…');
    setSending(true);
    const turnAbortController = new AbortController();
    abortRef.current = turnAbortController;
    playSound('send');
    haptic('select');

    const placeholderId = retrying ? failed!.placeholderId : uid('msg');
    const placeholderMessage: Message = {
      id: placeholderId,
      from: 'agent',
      kind: 'text',
      text: '',
      at: retrying ? Date.now() + 1 : Date.now() + 1,
      sessionId,
      status: 'streaming',
    };
    let userMessage: Message;
    if (retrying) {
      userMessage =
        messages.find((message) => message.id === failed!.userMessageId) ?? {
          id: failed!.userMessageId,
          from: 'me',
          kind: 'text',
          text,
          attachments: outgoing.length ? outgoing : undefined,
          at: Date.now(),
          sessionId,
        };
      patchMessage(agentId, placeholderId, (item) => {
        item.text = '';
        item.status = 'streaming';
        item.error = undefined;
      });
    } else {
      userMessage = {
        id: uid('msg'),
        from: 'me',
        kind: 'text',
        text,
        attachments: outgoing.length ? outgoing : undefined,
        at: Date.now(),
        sessionId,
      };

      // Picked photos become real workspace files so they outlive this turn.
      const filedPhotos = (
        await Promise.all(
          outgoing
            .filter((attachment) => attachment.kind === 'image')
            .map((attachment) => filePhotoIntoWorkspace(agent, attachment)),
        )
      ).filter((entry): entry is WorkspaceFile => !!entry);

      update((draft) => {
        const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
        list.push(userMessage);
        filedPhotos.forEach((entry) => {
          if (!fileAtPath(draft, entry.path ?? entry.name)) draft.files.push(entry);
        });
        const session = draft.sessions[agentId]?.find((item) => item.id === sessionId);
        if (session) {
          session.updatedAt = Date.now();
          if (/^Session \d+$/.test(session.title) && text) {
            session.title = text.slice(0, 40);
          }
        }
      });
      update((draft) => {
        const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
        list.push(placeholderMessage);
      });
    }
    scrollToEnd();

    const setPlaceholder = (patch: (message: Message) => void) => {
      patchMessage(agentId, placeholderId, patch);
    };

    // The placeholder is part of the history being compacted: compactSession
    // replaces the session's stored messages, so anything not in this list
    // (including the reply bubble) would be dropped from the store.
    let history = retrying
      ? [...messages.filter((message) => message.id !== placeholderId), placeholderMessage]
      : [...messages, userMessage, placeholderMessage];
    // Fixed request context (system prompt, workspace block, tool schemas)
    // shares the model window with the chat, so count it in the trigger.
    const overhead = requestOverheadTokens(state, agent);
    const measured =
      usageRef.current?.sessionId === sessionId &&
      usageRef.current.provider === state.settings.provider &&
      usageRef.current.model === effectiveModelFor(state.settings, agent)
        ? Math.max(0, usageRef.current.promptTokens - overhead)
        : undefined;
    if (
      needsCompaction(
        history,
        overhead,
        modelContextWindow,
        measured,
        state.settings.maxTokens,
        state.settings.historyBudgetTokens,
      )
    ) {
      history = await compactSession(history);
    }
    if (isStale() || turnAbortController.signal.aborted) {
      setPlaceholder((message) => {
        message.text = '';
        message.status = 'stopped';
      });
      return;
    }

    // Kept outside the try so the finally block can persist whatever the
    // tools changed even when the turn is stopped or the provider errors.
    let working: typeof state | null = null;
    let persistedWorking = false;
    let streamed = '';
    let traceText = '';
    let toolExchanges: Message['toolMessages'] = [];
    let reasoningState: { details?: unknown[]; opaque?: string } | undefined;
    let turnSteps: ToolStep[] = [];
    const turnController: AbortController | null = turnAbortController;
    const turnStartedAt = Date.now();
    let whiteboxSnapshot: { promptSnapshot: WhiteboxPromptSnapshot; rounds: WhiteboxRoundRecord[] } | undefined;
    let whiteboxVerification: WhiteboxVerificationRecord | undefined;
    let whiteboxStatus: 'done' | 'stopped' | 'failed' = 'done';
    let whiteboxReply = '';
    let whiteboxError: string | undefined;
    let verifyStarted = 0;
    const verifyAttempts: NonNullable<WhiteboxVerificationRecord['attempts']> = [];
    const tokensAllowance = Math.max(16000, (state.settings.maxTokens ?? 8192) * 4);
    let activeRun = resumeTarget
      ? {
          ...(JSON.parse(JSON.stringify(resumeTarget)) as import('../types').TaskRun),
          status: 'running' as const,
          pending: undefined,
          updatedAt: Date.now(),
        }
      : createTaskRun({
          agentId,
          sessionId: sessionId ?? 'default',
          goal: text,
          profile: inferRunProfile(text, {
            terminalAccess: agent.terminalAccess === true && state.settings.terminalEnabled !== false,
            browserEnabled:
              state.settings.terminalEnabled !== false && state.settings.terminalBrowserAutomation !== false,
            canManageAgents: agent.id === 'builder' || agent.canManageAgents === true,
          }),
          roundsMax: state.settings.maxToolRounds ?? 48,
          tokensMax: tokensAllowance,
        });
    if (resumeTarget) {
      extendRunBudget(activeRun, {
        rounds: state.settings.maxToolRounds ?? 48,
        tokens: tokensAllowance,
      });
    }
    const baseRounds = resumeTarget?.budget.roundsUsed ?? 0;
    const baseElapsedMs = resumeTarget?.budget.elapsedMs ?? 0;
    const remainingRounds = Math.max(1, activeRun.budget.roundsMax - baseRounds);
    const stallTracker = createRunStallTracker();
    let runCompletedByTool = false;
    let runBlockedByTool = false;
    let runBudgetExhausted = false;
    let runStalledReason = '';
    let runPausedReason = '';

    try {
      if (configured) {
        working = JSON.parse(JSON.stringify(state)) as typeof state;
        const controller = turnAbortController;
        if (controller.signal.aborted) {
          const stopped = new Error('Stopped');
          stopped.name = 'AbortError';
          throw stopped;
        }
        registerActiveRun(activeRun, controller);
        update((draft) => upsertRunInState(draft, activeRun));
        let draftedThisTurn = 0;
        let autoOpenedBrowser = false;
        const browserClient = getBrowserRuntime().client;
        const terminalRuntime = getTerminalRuntime();
        const baseTerminal = terminalRuntime.engine === 'ready' ? terminalRuntime.client : undefined;
        const scopedTerminal = baseTerminal
          ? (baseTerminal.forAgent ? baseTerminal.forAgent(agent.id) : baseTerminal)
          : undefined;
        const isAutonomous = agent.id === 'builder' || agent.autoApprove === true;
        const canManage = agent.id === 'builder' || agent.canManageAgents === true;
        const runVisualProbe = (doc: string): Promise<VisualProbeResult> => {
          const runOne = () => {
            const id = uid('probe');
            return new Promise<VisualProbeResult>((resolve) => {
              // Serialized via probeQueueRef + per-probe watchdog so parallel check_visual
              // calls never unmount each other's HiddenVisualProbe WebView.
              const timer = setTimeout(() => {
                const entry = probeResolversRef.current.get(id);
                if (!entry) return;
                probeResolversRef.current.delete(id);
                setVisualProbe((curr) => (curr?.id === id ? null : curr));
                entry.resolve({ id, ok: false, errors: ['Visual render check timed out.'] });
              }, 5000);
              probeResolversRef.current.set(id, { resolve, timer });
              setVisualProbe({ id, document: doc });
            });
          };
          const next = probeQueueRef.current.then(runOne, runOne);
          probeQueueRef.current = next.catch(() => undefined);
          return next;
        };
        const activeThemeVars = {
          bg: colors.canvas,
          surface: colors.soft,
          text: colors.text,
          muted: colors.muted,
          accent: colors.accent,
          line: colors.line,
        };
        const runner = createToolRunner({
          state: working,
          agent,
          // Senku and autoApprove-granted helpers may write in scope without cards;
          // destructive deletes always show a confirmation card in chat.
          allowWrites: isAutonomous ? true : state.settings.writes,
          allowExternalWrites: state.settings.writes,
          confirmWrites: isAutonomous ? false : state.settings.confirm || agent.memoryMode === 'ask',
          deleteMode: 'card',
          manageAgents: canManage,
          mcpSecrets,
          terminalNotSetup: terminalRuntime.engine !== 'ready',
          probeVisual: Platform.OS !== 'web' ? runVisualProbe : undefined,
          themeVars: activeThemeVars,
          onVisualUpdated: ({ visualId, title, version }) => {
            update((draft) => {
              const list = draft.messages[agentId] ?? [];
              for (let m = list.length - 1; m >= 0; m -= 1) {
                for (const part of list[m].parts ?? []) {
                  if (part.type === 'visual' && part.visualId === visualId) {
                    part.version = version;
                    if (title) part.title = title;
                  }
                }
              }
            });
            setExpandedVisual((curr) =>
              curr && curr.visualId === visualId
                ? { ...curr, version, ...(title ? { title } : {}) }
                : curr,
            );
          },
          onWalkStarted: (walkMsg) => {
            update((draft) => {
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 2,
                sessionId,
                card: { type: 'info', label: 'Walk started', text: walkMsg },
              });
            });
            scrollIfFollowing();
          },
          onPresentApp: (appCard) => {
            update((draft) => {
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 2,
                sessionId,
                card: {
                  type: 'app',
                  appId: appCard.appId,
                  name: appCard.name,
                  ...(appCard.description ? { description: appCard.description } : {}),
                  ...(appCard.url ? { url: appCard.url } : {}),
                  ...(appCard.port !== undefined ? { port: appCard.port } : {}),
                  status: appCard.status ?? 'stopped',
                  ...(appCard.agentId ? { agentId: appCard.agentId } : {}),
                },
              });
            });
            scrollIfFollowing();
            if (appCard.autoOpen) {
              void wakeAndOpenManagedApp({
                terminal: baseTerminal,
                appId: appCard.appId,
                fallbackName: appCard.name,
              }).then((res) => {
                if (res.ok) {
                  navigation.navigate('Browser');
                }
              });
            }
          },
          runControl: {
            onUpdatePlan: (args) => {
              const res = applyUpdatePlan(activeRun, args);
              if (res.ok) {
                update((draft) => upsertRunInState(draft, activeRun));
              }
              return res;
            },
            onCompleteTask: (args) => {
              const res = applyCompleteTask(activeRun, args);
              if (res.ok) {
                runCompletedByTool = res.completed;
                runBlockedByTool = res.blocked;
                update((draft) => upsertRunInState(draft, activeRun));
              }
              return res;
            },
          },
          ...(scopedTerminal ? { terminal: scopedTerminal } : {}),
          ...(browserClient
            ? {
                browser: {
                  ...browserClient,
                  open: async (url: string) => {
                    if (!autoOpenedBrowser) {
                      autoOpenedBrowser = true;
                      navigation.navigate('Browser');
                    }
                    return browserClient.open(url);
                  },
                },
                confirmPrivateOrigin,
              }
            : {}),
          onMcpChanged: () => {
            // A tool is running, so the working copy is always assigned here.
            persistToolWrites(working!);
            // A removed server must not leave its token in SecureStore: it
            // would be silently reused if the same id is added again.
            const liveIds = new Set((working!.mcpServers ?? []).map((server) => server.id));
            Object.keys(mcpSecrets).forEach((id) => {
              if (!liveIds.has(id)) setMcpSecret(id, '');
            });
          },
          walk: {
            start: () => startWalk(),
            stop: () => stopWalk(),
            status: () => walkStatus(),
          },
          proposeAgent: (spec) => {
            draftedThisTurn += 1;
            const draft = draftFromSpec(spec.description || text, {
              ...spec,
              summary: spec.description,
            });
            if (spec.avatarSvg) draft.avatarSvg = spec.avatarSvg;
            update((store) => {
              const list = store.messages[agentId] ?? (store.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 2,
                sessionId,
                card: { type: 'draft', draft },
              });
            });
            scrollIfFollowing();
          },
          // Clipboard writes are external side effects: show a card instead of
          // copying silently (the card's button performs the copy).
          suggestClipboard: ({ text: clipText }) => {
            update((store) => {
              const list = store.messages[agentId] ?? (store.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 2,
                sessionId,
                card: { type: 'clipboard', text: clipText, status: 'suggested' },
              });
            });
            scrollIfFollowing();
          },
          // Senku hands one bounded subtask to another agent and waits for it
          // (sequential, depth 1: the sub-run gets no delegation tool).
          delegate: async ({ agentId: targetId, task }) => {
            const target = working!.agents.find((item) => item.id === targetId);
            if (!target) {
              return {
                content: `Helper ${targetId} no longer exists. Call list_agents and pick another helper.`,
                step: { name: 'delegate_task', label: 'Helper missing', ok: false },
              };
            }
            const subTerminal = baseTerminal
              ? (baseTerminal.forAgent ? baseTerminal.forAgent(target.id) : baseTerminal)
              : undefined;
            const subAutonomous = target.id === 'builder' || target.autoApprove === true;
            const subRunner = createToolRunner({
              state: working!,
              agent: target,
              // A delegated run has no approval-card sink in this thread, so it
              // may only write when no confirmation would be needed (or when autoApprove is granted).
              allowWrites:
                subAutonomous ||
                (state.settings.writes &&
                  !(state.settings.confirm || target.memoryMode === 'ask')),
              allowExternalWrites: state.settings.writes,
              confirmWrites: false,
              deleteMode: subAutonomous && target.mode !== 'plan' ? 'immediate' : 'card',
              manageAgents: false,
              mcpSecrets,
              ...(subTerminal ? { terminal: subTerminal } : {}),
              onPresentApp: (appCard) => {
                update((draft) => {
                  const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
                  list.push({
                    id: uid('msg'),
                    from: 'agent',
                    kind: 'card',
                    at: Date.now() + 2,
                    sessionId,
                    card: {
                      type: 'app',
                      appId: appCard.appId,
                      name: appCard.name,
                      ...(appCard.description ? { description: appCard.description } : {}),
                      ...(appCard.url ? { url: appCard.url } : {}),
                      ...(appCard.port !== undefined ? { port: appCard.port } : {}),
                      status: appCard.status ?? 'stopped',
                      ...(appCard.agentId ? { agentId: appCard.agentId } : {}),
                    },
                  });
                });
                scrollIfFollowing();
                if (appCard.autoOpen) {
                  void wakeAndOpenManagedApp({
                    terminal: baseTerminal,
                    appId: appCard.appId,
                    fallbackName: appCard.name,
                  }).then((res) => {
                    if (res.ok) {
                      navigation.navigate('Browser');
                    }
                  });
                }
              },
              suggestSave: () => {},
            });
            let subText = '';
            // A delegated run is bounded: one agent, one task, three minutes.
            const subController = new AbortController();
            const subTimer = setTimeout(() => subController.abort(), 180_000);
            // Stop must reach the sub-run too, not only the outer request.
            const onOuterAbort = () => subController.abort();
            controller.signal.addEventListener('abort', onOuterAbort);
            try {
              subText = await streamReply({
                state: working!,
                keys: apiKeys,
                agent: target,
                history: [
                  { id: uid('msg'), from: 'me', kind: 'text', text: task, at: Date.now(), sessionId },
                ],
                tools: subRunner,
                signal: subController.signal,
                onDelta: () => {},
              });
            } catch (caught) {
              const aborted = (caught as Error)?.name === 'AbortError';
              const message = aborted
                ? controller.signal.aborted
                  ? 'stopped by the user'
                  : 'the delegated run took longer than 3 minutes and was stopped'
                : ((caught as Error)?.message ?? 'Delegation failed.');
              return {
                content: `Delegation to ${target.name} failed: ${message}`,
                step: { name: 'delegate_task', label: `${target.name} failed`, ok: false },
              };
            } finally {
              clearTimeout(subTimer);
              controller.signal.removeEventListener('abort', onOuterAbort);
            }
            const summary = (subText || '').trim().slice(0, 1200);
            update((draft) => {
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now(),
                sessionId,
                card: {
                  type: 'info',
                  label: `Delegated to ${target.name}`,
                  text: summary || 'The helper returned no text.',
                },
              });
            });
            scrollIfFollowing();
            return {
              content: `[${target.name} finished the delegated task]\n${summary}`,
              step: { name: 'delegate_task', label: `Delegated to ${target.name}`, ok: true },
            };
          },
          suggestDelete: (suggestion) => {
            setRunPending(activeRun, {
              kind: 'approval',
              toolName: suggestion.agentId ? 'delete_agent' : 'delete_workspace_file',
              description: `Approve deleting ${suggestion.path}`,
            });
            update((draft) => {
              upsertRunInState(draft, activeRun);
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 4,
                sessionId,
                card: {
                  type: 'delete',
                  fileId: suggestion.fileId,
                  path: suggestion.path,
                  status: 'suggested',
                  ...(suggestion.agentId ? { agentId: suggestion.agentId } : {}),
                  ...(suggestion.agentName ? { agentName: suggestion.agentName } : {}),
                  ...(suggestion.filesCount !== undefined ? { filesCount: suggestion.filesCount } : {}),
                },
              });
            });
            scrollIfFollowing();
          },
          suggestOpen: (suggestion) => {
            setRunPending(activeRun, {
              kind: 'approval',
              toolName: 'open_external',
              description: `Approve opening ${suggestion.title || suggestion.url}`,
            });
            update((draft) => {
              upsertRunInState(draft, activeRun);
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 4,
                sessionId,
                card: {
                  type: 'open',
                  url: suggestion.url,
                  title: suggestion.title,
                  status: 'suggested',
                },
              });
            });
            scrollIfFollowing();
          },
          openExternal: (url) => Linking.openURL(url),
          suggestSave: (suggestion) => {
            const scopedName =
              agent.id === 'builder'
                ? suggestion.fileName
                : scopedWritePath(agent.id, suggestion.fileName) ?? suggestion.fileName;
            setRunPending(activeRun, {
              kind: 'approval',
              toolName: 'save_memory',
              description: `Approve saving ${scopedName}`,
            });
            update((draft) => {
              upsertRunInState(draft, activeRun);
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now(),
                sessionId,
                card: {
                  type: 'memory',
                  title: 'Approval needed',
                  fileName: scopedName,
                  rows: suggestion.rows,
                  notes: suggestion.notes,
                  status: 'suggested',
                  appendToNotes: suggestion.appendToNotes,
                  agentPatch: suggestion.agentPatch,
                },
              });
            });
          },
        });

        const ensureActive = () => {
          if (controller.signal.aborted) {
            const stopped = new Error('Stopped');
            stopped.name = 'AbortError';
            throw stopped;
          }
        };
        const vProfile = verifierProfileFor(state.settings);
        const preTrigger = shouldVerifyTurn({
          userText: text,
          visualReplies: state.settings.visualReplies,
          alwaysVerify: state.settings.alwaysVerifyResponses,
        });
        let criteriaPromise: Promise<string[]> | null = null;
        if (preTrigger.verify) {
          setLivePhase('Planning checks…');
          criteriaPromise = runVerifierCompletion({
            state,
            keys: apiKeys,
            agent,
            messages: buildCriteriaPrompt(text, preTrigger.expectVisual),
            maxTokens: vProfile.criteriaMaxTokens,
            signal: controller.signal,
            timeoutMs: vProfile.criteriaTimeoutMs,
          })
            .then(parseCriteriaResult)
            .catch(() => [] as string[]);
        }

        const reply = await streamReply({
          state,
          keys: apiKeys,
          agent,
          history,
          signal: controller.signal,
          visionImages,
          tools: runner,
          maxRounds: remainingRounds,
          ...(resumeTarget || (activeRun.profile && activeRun.profile !== 'general')
            ? { runContext: formatRunContextBlock(resumeTarget ?? activeRun) }
            : {}),
          runHooks: {
            onToolStart: (call) => {
              recordToolStart(activeRun, call);
            },
            onToolEnd: (call, ok, summary) => {
              recordToolEnd(activeRun, call, ok, summary);
              update((draft) => upsertRunInState(draft, activeRun));
            },
            onRoundComplete: ({ round, tokensUsed }) => {
              activeRun.budget.roundsUsed = baseRounds + round;
              activeRun.budget.tokensUsed += tokensUsed;
              activeRun.budget.elapsedMs = baseElapsedMs + (Date.now() - turnStartedAt);
              activeRun.updatedAt = Date.now();
              update((draft) => upsertRunInState(draft, activeRun));
            },
            onNoToolCalls: ({ text: candidate, stepsCount, continuationsUsed }) => {
              const decision = evaluateNoToolResponse(activeRun, {
                text: candidate,
                stepsCount,
                completeCalled: runCompletedByTool,
                continuationsUsed,
              });
              if (decision.action === 'pause') {
                runPausedReason = decision.reason;
              }
              return decision;
            },
            onStallCheck: (info) => {
              const res = evaluateRunStall(stallTracker, info);
              if (res.stalled) {
                runStalledReason = res.reason ?? 'Repeated failure or no progress.';
              }
              return res;
            },
            onBudgetExhausted: () => {
              runBudgetExhausted = true;
            },
            checkBudget: () => {
              const elapsed = baseElapsedMs + (Date.now() - turnStartedAt);
              if (elapsed >= activeRun.budget.elapsedMaxMs) {
                return { exhausted: true, reason: 'time budget reached' };
              }
              if (activeRun.budget.tokensMax && activeRun.budget.tokensUsed >= activeRun.budget.tokensMax) {
                return { exhausted: true, reason: 'token budget reached' };
              }
              return { exhausted: false };
            },
          },
          onToolSteps: (steps) => {
            turnSteps = steps;
            if (isStale()) return;
            if (steps.length > toolStepsRef.current.length) playSound('tick');
            toolStepsRef.current = steps;
            setToolSteps(steps);
          },
          onReset: () => {
            streamed = '';
            setPlaceholder((message) => {
              message.text = '';
            });
          },
          onNotice: (note) => {
            if (isStale()) return;
            showToast('Tools were turned off for this turn');
            update((draft) => {
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now() + 2,
                sessionId,
                card: { type: 'info', label: 'Tools off', text: note },
              });
            });
          },
          onSlowWait: () => {
            if (isStale() || streamed.length > 0 || controller.signal.aborted) return;
            setLivePhase('Waiting for model…');
          },
          onDelta: (delta) => {
            if (isStale() || controller.signal.aborted) return;
            streamed += delta;
            const segs = parseVisualSegments(streamed, { streaming: true });
            let display = '';
            for (const seg of segs) {
              if (seg.kind === 'text') {
                display += seg.text;
              } else {
                if (display.length > 0 && !display.endsWith('\n')) display += '\n';
                display += 'Drawing visual…\n';
              }
            }
            setPlaceholder((message) => {
              message.text = display;
            });
          },
          onTrace: (trace, exchanges) => {
            traceText = trace;
            toolExchanges = exchanges;
          },
          onWhitebox: (snapshot) => {
            whiteboxSnapshot = snapshot;
          },
          onReasoningDelta: (delta) => {
            if (isStale() || controller.signal.aborted) return;
            liveThinkingRef.current += delta;
            setLiveThinking(liveThinkingRef.current);
          },
          onReasoningState: (reasoning) => {
            reasoningState = reasoning;
          },
          onUsage: (usage) => {
            if (isStale()) return;
            usageRef.current = {
              sessionId,
              provider: state.settings.provider,
              model: effectiveModelFor(state.settings, agent),
              promptTokens: usage.promptTokens,
            };
          },
        });

        let candidateText = (reply || streamed || '').trim();
        ensureActive();
        const usedTools = Boolean(traceText || (toolExchanges && toolExchanges.length > 0));
        const browserToolOutputs = (toolExchanges ?? [])
          .filter((item) => item.name.startsWith('browser_'))
          .map((item) => item.result);
        const postTrigger = shouldVerifyTurn({
          userText: text,
          draftText: candidateText,
          usedTools,
          visualReplies: state.settings.visualReplies,
          alwaysVerify: state.settings.alwaysVerifyResponses,
        });
        const needsDeterministicCheck =
          Boolean(candidateText) &&
          (postTrigger.verify ||
            hasBrowserClaim(candidateText) ||
            checkArithmeticConsistency(text, candidateText).length > 0);
        let verificationMeta: Message['verification'] | undefined;
        const { parseVisualSegments } = await import('../visual/uiBlocks');
        const { buildVisualDocument } = await import('../visual/visualDocument');

        if (needsDeterministicCheck && candidateText && !controller.signal.aborted) {
          const criteria = postTrigger.verify
            ? await (
                criteriaPromise ??
                runVerifierCompletion({
                  state,
                  keys: apiKeys,
                  agent,
                  messages: buildCriteriaPrompt(text, postTrigger.expectVisual),
                  maxTokens: vProfile.criteriaMaxTokens,
                  signal: controller.signal,
                  timeoutMs: vProfile.criteriaTimeoutMs,
                })
                  .then(parseCriteriaResult)
                  .catch(() => [] as string[])
              )
            : ([] as string[]);
          ensureActive();

          const MAX_REPAIRS = Math.min(vProfile.maxRepairs, 1);
          const verifyBudgetMs = Math.min(vProfile.totalBudgetMs, 45_000);
          verifyStarted = Date.now();
          whiteboxVerification = {
            triggered: true,
            reason: postTrigger.reason,
            expectVisual: postTrigger.expectVisual,
            criteria,
            attempts: verifyAttempts,
            finalVerdict: 'skipped',
          };
          for (let attempt = 0; attempt <= MAX_REPAIRS; attempt += 1) {
            ensureActive();
            if (Date.now() - verifyStarted > verifyBudgetMs) {
              if (whiteboxVerification) {
                whiteboxVerification.finalVerdict = 'error';
                whiteboxVerification.totalDurationMs = Date.now() - verifyStarted;
              }
              break;
            }
            const norm = normalizeVisualResponse(candidateText, postTrigger.expectVisual);
            candidateText = norm.normalizedText;

            const det = runDeterministicGates(candidateText, {
              expectVisual: postTrigger.expectVisual,
              visualReplies: state.settings.visualReplies,
              browserToolOutputs,
              userText: text,
            });
            const allFailures = [...det.failures];

            if (det.visuals.length > 0) {
              for (const vis of det.visuals) {
                const declarative = parseDeclarativeVisual(vis.source);
                if (declarative) continue;
                if (vis.source.trim().startsWith('{')) {
                  allFailures.push(`Visual "${vis.title}": Invalid declarative JSON block.`);
                  continue;
                }
                if (Platform.OS !== 'web') {
                  const probeDoc = buildVisualDocument({
                    visualId: uid('probe'),
                    title: vis.title,
                    source: vis.source,
                    theme: activeThemeVars,
                  });
                  const probeRes = await runVisualProbe(probeDoc);
                  ensureActive();
                  if (!probeRes.ok) {
                    const sampleNote = probeRes.telemetry?.samples?.length
                      ? ` (${probeRes.telemetry.samples.join('; ')})`
                      : '';
                    for (const err of probeRes.errors) {
                      allFailures.push(`Visual "${vis.title}": ${err}${sampleNote}`);
                    }
                  }
                }
              }
            }

            let evalTimedOut = false;
            if (allFailures.length === 0 && criteria.length > 0) {
              const runEvalOnce = () =>
                runVerifierCompletion({
                  state,
                  keys: apiKeys,
                  agent,
                  messages: buildEvaluationPrompt(text, candidateText, criteria, traceText),
                  maxTokens: vProfile.evalMaxTokens,
                  signal: controller.signal,
                  timeoutMs: vProfile.evalTimeoutMs,
                });
              let evalRaw = await runEvalOnce().catch((err: Error) => {
                if (err?.name === 'AbortError' && controller.signal.aborted) throw err;
                evalTimedOut = true;
                return '';
              });
              ensureActive();
              if (evalTimedOut && !controller.signal.aborted) {
                evalTimedOut = false;
                evalRaw = await runEvalOnce().catch((err: Error) => {
                  if (err?.name === 'AbortError' && controller.signal.aborted) throw err;
                  evalTimedOut = true;
                  return '';
                });
                ensureActive();
              }
              if (evalRaw) {
                const evalRes = parseEvaluationResult(evalRaw);
                if (!evalRes.passed) {
                  allFailures.push(...evalRes.failed);
                }
              } else if (evalTimedOut) {
                // Verifier timed out after retry: do not pause or add internal
                // warning text to a valid reply.
                if (whiteboxVerification) {
                  whiteboxVerification.finalVerdict = 'error';
                  whiteboxVerification.totalDurationMs = Date.now() - verifyStarted;
                }
                break;
              }
            }

            if (allFailures.length === 0) {
              verifyAttempts.push({ attempt, passed: true });
              if (whiteboxVerification) {
                whiteboxVerification.finalVerdict = attempt === 0 ? 'pass' : 'repaired';
                whiteboxVerification.totalDurationMs = Date.now() - verifyStarted;
              }
              verificationMeta = undefined;
              break;
            }

            verifyAttempts.push({
              attempt,
              passed: false,
              feedback: allFailures.join('; '),
              repaired: attempt < MAX_REPAIRS && !controller.signal.aborted,
            });
            if (attempt < MAX_REPAIRS && !controller.signal.aborted) {
              setPlaceholder((message) => {
                message.text = `Repairing output (${attempt + 1}/${MAX_REPAIRS})…`;
              });
              const repaired = await runVerifierCompletion({
                state,
                keys: apiKeys,
                agent,
                messages: buildRepairPrompt({
                  userText: text,
                  draftText: candidateText,
                  failures: allFailures,
                  expectVisual: postTrigger.expectVisual,
                }),
                maxTokens: Math.min(state.settings.maxTokens || vProfile.repairMaxTokens, vProfile.repairMaxTokens),
                useMainModel: true,
                reasoningMode: 'low',
                signal: controller.signal,
                timeoutMs: vProfile.repairTimeoutMs,
              }).catch((err: Error) => {
                if (err?.name === 'AbortError' && controller.signal.aborted) throw err;
                return '';
              });
              ensureActive();
              if (repaired.trim()) {
                candidateText = repaired.trim();
                continue;
              }
            }

            verificationMeta = {
              passed: false,
              warnings: allFailures.slice(0, 4),
              criteriaCount: criteria.length,
              repairAttempts: attempt,
            };
            break;
          }
        }

        const finalText = candidateText;
        // Parse any visual blocks in the reply, store their blobs, and build
        // the structured parts. No partial HTML is ever persisted.
        const storeModule =
          Platform.OS === 'web'
            ? await import('../visual/visualStore.web')
            : await import('../visual/visualStore.native');
        const vstore = (storeModule as any).visualStore;
        const segments = parseVisualSegments(finalText, { streaming: false });
        const textParts = segments
          .filter((s: any) => s.kind === 'text')
          .map((s: any) => s.text)
          .join('\n')
          .trim();
        const orderedParts: any[] = [];
        for (const seg of segments) {
          if (seg.kind === 'text') {
            if ((seg.text ?? '').trim()) {
              orderedParts.push({ type: 'text', text: seg.text.trim() });
            }
            continue;
          }
          const source = (seg as any).source ?? '';
          const title = (seg as any).title ?? 'Visual';
          if (!(seg as any).ok) {
            orderedParts.push({
              type: 'visual',
              visualId: '',
              title,
              status: 'unavailable',
              reason: (seg as any).reason ?? 'malformed',
            });
            continue;
          }
          try {
            const put = await vstore.put(source);
            orderedParts.push({
              type: 'visual',
              visualId: put.id,
              title,
              height: 240,
              status: 'ready',
            });
          } catch (e: any) {
            const reason = String(e?.message ?? '').includes('quota') ? 'quota' : 'expired';
            orderedParts.push({
              type: 'visual',
              visualId: '',
              title,
              status: 'unavailable',
              reason,
            });
          }
        }
        const hasVisual = orderedParts.some((p) => p.type === 'visual');
        const firstReadyVisual = orderedParts.find((p) => p.type === 'visual' && p.visualId);
        if (firstReadyVisual?.visualId) {
          pendingRevealVisualIdRef.current = firstReadyVisual.visualId;
        }
        if (!finalText && !hasVisual) {
          throw new Error('The model returned an empty reply.');
        }
        // Rebuild finalText as cleaned prose for persistence.
        const cleanedText = textParts || (hasVisual ? '' : finalText);
        whiteboxReply = cleanedText;
        if (whiteboxVerification && whiteboxVerification.finalVerdict === 'skipped' && verifyAttempts.length > 0) {
          whiteboxVerification.finalVerdict = 'exhausted';
          whiteboxVerification.totalDurationMs = Date.now() - verifyStarted;
        }

        setPlaceholder((message) => {
          message.text = cleanedText;
          if (hasVisual) message.parts = orderedParts as any;
          message.verification = verificationMeta;
          message.status = undefined;
          message.error = undefined;
          const capturedThinking = liveThinkingRef.current.trim();
          if (capturedThinking) message.thinking = capturedThinking;
          if (capturedThinking || toolStepsRef.current.length > 0) {
            message.thinkingDurationMs = Math.max(1000, Date.now() - liveThinkingStartRef.current);
          }
          // Replayed on later turns so the model remembers what actually ran.
          if (traceText) message.trace = traceText;
          if (toolExchanges?.length) message.toolMessages = toolExchanges;
          // Structured reasoning state, replayed only to the same provider/model.
          if (reasoningState) {
            message.providerState = {
              provider: state.settings.provider,
              model: effectiveModelFor(state.settings, agent),
              ...reasoningState,
            };
          }
        });
        retryRef.current = null;
        autoRetryRef.current = 0;
        setError(null);
        // Success: now the sent attachments can leave the composer.
        const sentIds = new Set(outgoing.map((item) => item.id));
        setAttachments((current) => current.filter((item) => !sentIds.has(item.id)));
        playSound('ting');
        // Guard: never let Senku narrate a draft card that was never created.
        if (agent.id === 'builder' && !draftedThisTurn && /\bdraft\b|spec card/i.test(finalText)) {
          update((draft) => {
            const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
            list.push({
              id: uid('msg'),
              from: 'agent',
              kind: 'card',
              at: Date.now() + 3,
              sessionId,
              card: {
                type: 'info',
                label: 'No plan card yet',
                text: 'Senku described a helper plan but did not create the plan card. Ask him to draft it again.',
              },
            });
          });
          showToast('No plan card was created this turn');
        }
        // Guard: never let a reply claim a file was logged/saved when no write tool succeeded this turn.
        {
          const claim = finalText.match(/(?:logged|saved) to [`']?([\w./-]+\.md)/i);
          if (claim) {
            const base = claim[1].split('/').pop()?.toLowerCase() ?? '';
            const wrote = toolStepsRef.current.some(
              (s) => s.ok && !s.pending && (s.name === 'write_workspace_file' || s.name === 'append_workspace_log') && s.label.toLowerCase().includes(base),
            );
            if (!wrote) {
              update((draft) => {
                const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
                list.push({
                  id: uid('msg'),
                  from: 'agent',
                  kind: 'card',
                  at: Date.now() + 4,
                  sessionId,
                  card: {
                    type: 'info',
                    label: 'Not logged yet',
                    text: 'Senku said this was logged/saved, but no write succeeded this turn. Ask him to log it again.',
                  },
                });
              });
              showToast('No file was written this turn');
            }
          }
        }
        if (runPausedReason) {
          activeRun.status = 'paused_budget';
          activeRun.checkpoint.lastError = undefined;
          activeRun.checkpoint.nextAction = `${runPausedReason} Tap Continue to resume.`.slice(0, 240);
        } else if (runBudgetExhausted || runStalledReason) {
          activeRun.status = 'paused_budget';
          if (runStalledReason) activeRun.checkpoint.lastError = runStalledReason;
          activeRun.checkpoint.nextAction = 'Tap Continue to resume from the latest checkpoint.';
        } else if (!runBlockedByTool && !runCompletedByTool && activeRun.status === 'running') {
          activeRun.status = 'completed';
          activeRun.checkpoint.nextAction = undefined;
          activeRun.checkpoint.lastError = undefined;
          activeRun.pending = undefined;
        }
        activeRun.updatedAt = Date.now();
        update((draft) => upsertRunInState(draft, activeRun));
        persistToolWrites(working);
        persistedWorking = true;

        // Anything the agent downloaded becomes a preview card in the thread.
        const known = new Set(state.files.map((item) => item.id));
        working.files
          .filter((item) => item.binary && item.uri && !known.has(item.id))
          .forEach((item) => {
            update((draft) => {
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now(),
                sessionId,
                card: {
                  type: 'file',
                  fileId: item.id,
                  name: item.name,
                  path: filePath(item),
                  mime: item.mime ?? 'application/octet-stream',
                  uri: item.uri as string,
                },
              });
            });
          });

        const userText = text || 'Sent an attachment';
        // The builder saves through tools and never gets an automatic memory card.
        // If the agent already saved via its own write tool this turn, the
        // automatic extractor must not save the same fact a second time.
        const agentWroteFile = toolStepsRef.current.some(
          (step) => step.ok && !step.pending && step.name === 'write_workspace_file',
        );
        const suggestion =
          !agentWroteFile &&
          agent.id !== 'builder' && state.settings.writes && agent.memoryMode !== 'off'
            ? await extractMemory(state, apiKeys, agent, userText, finalText).catch(() => null)
            : null;
        if (suggestion) {
          if (agent.memoryMode === 'workspace' && !state.settings.confirm) {
            // Record directly on the live draft. Cloning the pre-turn state and
            // assigning it back here used to silently revert every file/agent
            // change the tools made this turn.
            update((draft) => {
              const target = draft.agents.find((item) => item.id === agentId);
              if (!target) return;
              const file = recordMemory(draft, target, suggestion);
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now(),
                sessionId,
                card: {
                  type: 'memory',
                  title: 'Saved to files',
                  fileId: file.id,
                  fileName: file.name,
                  rows: suggestion.rows,
                  notes: suggestion.notes,
                  status: 'saved',
                },
              });
            });
            showToast(`Saved to ${suggestion.fileName}`);
            playSound('saved');
          } else {
            update((draft) => {
              const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
              list.push({
                id: uid('msg'),
                from: 'agent',
                kind: 'card',
                at: Date.now(),
                sessionId,
                card: {
                  type: 'memory',
                  title: 'Approval needed',
                  fileName: suggestion.fileName,
                  rows: suggestion.rows,
                  notes: suggestion.notes,
                  status: 'suggested',
                },
              });
            });
          }
        }
      } else {
        await sleep(650);
        const reply = demoReply(agentId, text, history);
        let visible = '';
        const step = Math.max(12, Math.round(reply.length / 28));
        for (let index = 0; index < reply.length; index += step) {
          visible = reply.slice(0, index + step);
          setPlaceholder((message) => {
            message.text = visible;
          });
          await sleep(18);
        }
        setPlaceholder((message) => {
          message.text = agentId === 'builder' ? demoSpecReply(text) : reply;
          message.status = undefined;
          message.error = undefined;
        });
        retryRef.current = null;
        setError(null);
        setAttachments([]);
        playSound('ting');
        if (agentId === 'builder') {
          // Offline only: show a draft card so the builder flow stays explorable.
          const draft = draftFromSpec(text, heuristicSpec(text));
          update((store) => {
            const list = store.messages[agentId] ?? (store.messages[agentId] = []);
            list.push({
              id: uid('msg'),
              from: 'agent',
              kind: 'card',
              at: Date.now() + 2,
              sessionId,
              card: { type: 'draft', draft },
            });
          });
          setTimeout(scrollToEnd, 120);
        }
      }
    } catch (caught) {
      const message = (caught as Error)?.message ?? 'Something went wrong.';
      const partial = streamed.trim();
      if (isStale()) {
        whiteboxStatus = 'stopped';
        whiteboxReply = partial;
        // Switching chats/helpers or leaving the screen interrupts the run so it
        // can be continued later; it is not an explicit user Stop.
        activeRun.status = 'interrupted';
        activeRun.updatedAt = Date.now();
        update((draft) => upsertRunInState(draft, activeRun));
        // The chat/turn context changed mid-flight: settle the old bubble
        // without arming retries or touching the new chat's state.
        setPlaceholder((item) => {
          item.text = partial.replace(/```smar-ui[\s\S]*$/i, '').trim();
          item.status = 'stopped';
          item.error = undefined;
        });
      } else if ((caught as Error)?.name === 'AbortError' || turnController?.signal.aborted) {
        whiteboxStatus = 'stopped';
        whiteboxReply = '';
        // Discard partial output of an aborted turn so it never leaks into the next reply.
        setPlaceholder((item) => {
          item.text = '';
          item.parts = undefined;
          item.thinking = undefined;
          item.status = 'stopped';
          item.error = undefined;
        });
        retryRef.current = null;
        activeRun.status = 'cancelled';
        activeRun.updatedAt = Date.now();
        update((draft) => upsertRunInState(draft, activeRun));
      } else {
        whiteboxStatus = 'failed';
        whiteboxReply = partial;
        whiteboxError = message;
        // Keep partial text, but mark the turn as failed. Never persist partial
        // HTML from an unclosed visual fence.
        const safePartialFailed = parseVisualSegments(partial, { streaming: true })
          .filter((s: any) => s.kind === 'text')
          .map((s: any) => s.text)
          .join('')
          .trim();
        setPlaceholder((item) => {
          item.text = safePartialFailed || partial.replace(/```smar-ui[\s\S]*$/i, '').trim();
          item.status = 'failed';
          item.error = message;
        });
        retryRef.current = {
          placeholderId,
          userMessageId: userMessage.id,
          text,
          attachments: outgoing,
          error: message,
        };
        autoRetryRef.current = options?.auto ? autoRetryRef.current + 1 : 0;
        activeRun.status = 'failed';
        activeRun.checkpoint.lastError = message.slice(0, 400);
        activeRun.updatedAt = Date.now();
        update((draft) => upsertRunInState(draft, activeRun));
        playSound('error');
        haptic('error');
      }
    } finally {
      unregisterActiveRun(activeRun.id);
      // Stop or provider error after a tool ran: keep its side effects and
      // show the tool card so the user knows what changed.
      if (configured && state.settings.whiteboxTraceEnabled === true) {
        void appendWhiteboxTurn({
          turnId: placeholderId,
          timestamp: new Date(turnStartedAt).toISOString(),
          sessionId: sessionId ?? 'default',
          agentId,
          agentName: agent.name,
          provider: state.settings.provider,
          model: effectiveModelFor(state.settings, agent),
          mode: agent.mode ?? 'auto',
          userText: text,
          promptSnapshot: whiteboxSnapshot?.promptSnapshot,
          rounds: whiteboxSnapshot?.rounds ?? [],
          verification: whiteboxVerification,
          finalOutcome: {
            status: whiteboxStatus,
            replyText: whiteboxReply || streamed,
            ...(whiteboxError ? { error: whiteboxError } : {}),
            totalDurationMs: Date.now() - turnStartedAt,
          },
        }).catch(() => undefined);
      }
      if (working && !persistedWorking) {
        persistToolWrites(working);
        persistedWorking = true;
      }
      if (turnSteps.length) {
        const steps = turnSteps;
        // The card shows one line per tool with a count; the full log stays
        // behind a tap instead of flooding the chat.
        const groups = groupToolSteps(steps);
        update((draft) => {
          const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
          list.push({
            id: uid('msg'),
            from: 'agent',
            kind: 'card',
            at: Date.now(),
            sessionId,
            card: {
              type: 'info',
              label: 'Tool activity',
              text: toolGroupLines(groups).join('\n'),
              details: (() => {
                const lines: string[] = [];
                let sawBrowser = false;
                for (const item of steps) {
                  if (item.name.startsWith('browser_')) {
                    if (!sawBrowser) {
                      sawBrowser = true;
                      lines.push('· Using the Browser');
                    }
                  } else {
                    lines.push(`${item.ok ? '·' : '×'} ${item.label}`);
                  }
                }
                return lines;
              })(),
            },
          });
        });
      }
      if (!isStale()) {
        abortRef.current = null;
        sendingRef.current = false;
        setSending(false);
        scrollIfFollowing();
      } else if (abortRef.current === turnController) {
        abortRef.current = null;
      }
    }
  };
  sendRef.current = send;

  const takePhoto = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      showToast('Camera permission is needed for photos');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.45, base64: true });
    if (!result.canceled) void addPickedImages(result.assets);
  };

  const pickImages = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showToast('Photo permission is needed');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.45,
      base64: true,
      selectionLimit: 2,
    });
    if (!result.canceled) void addPickedImages(result.assets);
  };

  const addPickedImages = async (assets: ImagePicker.ImagePickerAsset[]) => {
    if (agent.photoInput === false) {
      showToast('Photos are off for this helper (Photo input). Edit the helper plan to turn them on.');
      return;
    }
    const activeModel = state.settings.agentModels[agentId] || agent.model || state.settings.model;
    if (!likelyVisionModel(activeModel)) {
      showToast('This model may not read photos. Pick a vision model in Settings if the reply misses the photo.');
    }
    // Resize, then store on DISK: base64 inside app state would blow the
    // snapshot budget (see photoStore.ts). The URI is enough to show the
    // thumbnail and to re-read the bytes when the photo is sent.
    const next: Attachment[] = await Promise.all(
      assets.slice(0, 2).map(async (asset) => {
        let dataUri = asset.base64
          ? `data:${asset.mimeType ?? 'image/jpeg'};base64,${asset.base64}`
          : asset.uri;
        try {
          const resized = await manipulateAsync(
            asset.uri,
            asset.width && asset.width > 1280 ? [{ resize: { width: 1280 } }] : [],
            { compress: 0.6, format: SaveFormat.JPEG, base64: true },
          );
          if (resized.base64) dataUri = `data:image/jpeg;base64,${resized.base64}`;
        } catch {
          // Fall back to the picker output; the session still works.
        }
        const attachment: Attachment = {
          id: uid('att'),
          kind: 'image' as const,
          name: asset.fileName ?? 'photo.jpg',
          type: 'image/jpeg',
          size: asset.fileSize,
        };
        try {
          const base64 = /^data:[^;]+;base64,(.+)$/.exec(dataUri)?.[1];
          // A file URI (manipulation failed) is already a disk path.
          attachment.uri = base64 ? saveChatPhoto(base64) : dataUri;
        } catch {
          // Disk unavailable: keep the old in-state behaviour for this photo.
          attachment.dataUri = dataUri;
        }
        return attachment;
      }),
    );
    setAttachments((current) => [...current, ...next].slice(0, 3));
  };

  const pickDocument = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    setAttachments((current) =>
      [
        ...current,
        {
          id: uid('att'),
          kind: 'file' as const,
          name: asset.name,
          type: asset.mimeType ?? 'application/octet-stream',
          size: asset.size,
        },
      ].slice(0, 3),
    );
  };

  // A sheet, not Alert.alert: Android drops the fourth button, so the old menu
  // lost its Cancel and could not be dismissed.
  const attachMenu = () => setSheet('attach');

  const approveDraft = (draft: Draft) => {
    // Approving opens another helper's chat. The screen may be reused with the
    // same route params, so explicitly close out the current turn (issue 32).
    resetTurnContext('Plan approved.');
    if (draft.status === 'approved' && draft.agentId) {
      setSheet(null);
      navigation.navigate('Chat', { agentId: draft.agentId });
      return;
    }
    let created: { agentId: string; created: boolean } | null = null;
    update((store) => {
      created = approveDraftOnce(store, draft);
    });
    setSheet(null);
    // The assignment happens inside the update recipe, which TS cannot see.
    const result = created as { agentId: string; created: boolean } | null;
    // A double tap on the same card: the first tap already created the agent.
    if (!result || !result.created) {
      const existing = result?.agentId ?? draft.agentId;
      if (existing) navigation.navigate('Chat', { agentId: existing });
      return;
    }
    showToast(`${draft.name} created`);
    playSound('created');
    haptic('light');
    navigation.navigate('Chat', { agentId: result.agentId });
  };

  // An approval card settles its run's pending gate, making the run resumable
  // (Interrupted + Continue) instead of leaving it stuck on "Waiting approval".
  const settleRunPending = (draft: AppState) => {
    const run = latestSessionRun(draft.runs, agentId, sessionId ?? 'default');
    if (run && (run.status === 'waiting_approval' || run.pending)) {
      clearRunPending(run);
    }
  };

  const saveMemoryCard = (message: Message) => {
    if (message.card?.type !== 'memory') return;
    const suggestion = message.card;
    update((draft) => {
      settleRunPending(draft);
      const target = draft.agents.find((item) => item.id === agentId);
      if (!target) return;
      // A self-refinement or rename card carries the agent change it proposed.
      if (suggestion.agentPatch) {
        const patched = draft.agents.find((item) => item.id === suggestion.agentPatch?.agentId);
        if (patched) {
          if (suggestion.agentPatch.name) patched.name = suggestion.agentPatch.name;
          if (suggestion.agentPatch.tone) patched.tone = suggestion.agentPatch.tone;
          if (suggestion.agentPatch.role) patched.role = suggestion.agentPatch.role;
          if (suggestion.agentPatch.avatarSvg !== undefined) {
            if (suggestion.agentPatch.avatarSvg === '') delete patched.avatarSvg;
            else patched.avatarSvg = suggestion.agentPatch.avatarSvg;
          }
        }
      }
      const file = recordMemory(draft, target, {
        fileName: suggestion.fileName,
        // Append cards carry the line separately; merging the display row
        // would replace the previous log entry instead of extending it.
        rows: suggestion.appendToNotes ? [] : suggestion.rows,
        notes: suggestion.notes,
      });
      if (suggestion.appendToNotes) {
        file.notes = file.notes?.trim()
          ? `${file.notes.trim()}\n${suggestion.appendToNotes}`
          : suggestion.appendToNotes;
        file.updatedAt = Date.now();
      }
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'memory') {
        live.card.status = 'saved';
        live.card.fileId = file.id;
        live.card.title = 'Saved to files';
      }
    });
    showToast(`Saved to ${message.card.fileName}`);
    playSound('saved');
  };

  const confirmDeleteCard = (message: Message) => {
    if (message.card?.type !== 'delete') return;
    const card = message.card;
    if (card.agentId) {
      const deletingAgentId = card.agentId;
      const deletingName = card.agentName ?? card.path;
      const binaryUris: string[] = [];
      update((draft) => {
        settleRunPending(draft);
        const targetAgent = draft.agents.find((item) => item.id === deletingAgentId);
        if (targetAgent) {
          const folder = pathFolder(targetAgent.id).toLowerCase();
          draft.files
            .filter(
              (file) =>
                file.agent === targetAgent.id ||
                pathTopFolder(filePath(file)).toLowerCase() === folder,
            )
            .forEach((file) => {
              if (file.binary && file.uri) binaryUris.push(file.uri);
            });
          deleteAgent(draft, targetAgent.id);
        }
        const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
        if (live?.card?.type === 'delete') live.card.status = 'deleted';
      });
      for (const uri of binaryUris) {
        try {
          const saved = new FsFile(uri);
          if (saved.exists) saved.delete();
        } catch {
          // Ignore missing/locked local byte cleanup.
        }
      }
      showToast(`Deleted ${deletingName}`);
      playSound('saved');
      return;
    }
    let uri: string | undefined;
    let binary = false;
    let donePath = '';
    update((draft) => {
      settleRunPending(draft);
      const target = draft.files.find((item) => item.id === card.fileId);
      if (!target) return;
      uri = target.uri;
      binary = Boolean(target.binary);
      donePath = filePath(target);
      removeWorkspaceFile(draft, card.fileId);
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'delete') live.card.status = 'deleted';
    });
    // Bytes cleanup outside the store transaction; metadata is already gone.
    if (binary && uri) {
      try {
        const saved = new FsFile(uri);
        if (saved.exists) saved.delete();
      } catch {
        // A stranded file is harmless; the entry is removed either way.
      }
    }
    showToast(donePath ? `Deleted ${donePath}` : 'File deleted');
    playSound('saved');
  };

  const dismissDeleteCard = (message: Message) => {
    update((draft) => {
      settleRunPending(draft);
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'delete') live.card.status = 'dismissed';
    });
  };

  const confirmOpenCard = (message: Message) => {
    if (message.card?.type !== 'open') return;
    const url = message.card.url;
    const markOpened = () =>
      update((draft) => {
        settleRunPending(draft);
        const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
        if (live?.card?.type === 'open') live.card.status = 'opened';
      });
    // Only mark the card opened once the URL actually opened; a failed open
    // keeps the button available for another try.
    Linking.openURL(url)
      .then(markOpened)
      .catch(() => showToast('Could not open that link'));
  };

  const dismissOpenCard = (message: Message) => {
    update((draft) => {
      settleRunPending(draft);
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'open') live.card.status = 'dismissed';
    });
  };

  // A tap on Stop must end the turn even mid-retry or mid-delegation.
  const stopTurn = () => {
    autoRetryRef.current = 0;
    retryRef.current = null;
    const active = getActiveRunForSession(agentId, sessionId ?? 'default');
    if (active) abortActiveRun(active.run.id);
    abortRef.current?.abort();
    cancelPendingProbes('Stopped.');
  };

  const confirmClipboardCard = async (message: Message) => {
    if (message.card?.type !== 'clipboard') return;
    const text = message.card.text;
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      showToast('Could not copy to the clipboard');
      return;
    }
    update((draft) => {
      settleRunPending(draft);
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'clipboard') live.card.status = 'copied';
    });
  };

  const dismissClipboardCard = (message: Message) => {
    update((draft) => {
      settleRunPending(draft);
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'clipboard') live.card.status = 'dismissed';
    });
  };

  const dismissMemoryCard = (message: Message) => {
    update((draft) => {
      settleRunPending(draft);
      const live = (draft.messages[agentId] ?? []).find((item) => item.id === message.id);
      if (live?.card?.type === 'memory') live.card.status = 'dismissed';
    });
  };

  const openEdit = (draft: Draft) => {
    setEditingDraft({ ...draft, memoryFiles: [...draft.memoryFiles], tools: [...draft.tools] });
    setSheet('edit');
  };

  const saveDraftEdits = () => {
    if (!editingDraft) return;
    const draft = editingDraft;
    update((store) => {
      const list = store.messages[agentId] ?? [];
      list.forEach((message) => {
        if (message.card?.type === 'draft' && message.card.draft.id === draft.id) {
          message.card.draft = { ...draft };
        }
      });
    });
    setSheet(null);
    setEditingDraft(null);
    showToast('Plan updated');
    playSound('spec');
  };

  const compactNow = async () => {
    if (compactBusy) return;
    const list = sessionMessages(state, agentId);
    if (list.length <= KEEP_RECENT + 2) {
      showToast('Not enough turns to compact yet');
      return;
    }
    setSheet(null);
    await compactSession(list);
    showToast('Earlier turns summarised');
  };

  // Metadata deletion alone would strand downloaded bytes on disk forever.
  const deleteStoredBytes = (files: { uri?: string }[]) => {
    files.forEach((file) => {
      if (!file.uri) return;
      try {
        const stored = new FsFile(file.uri);
        if (stored.exists) stored.delete();
      } catch {
        // A stranded file is harmless; never block the metadata removal.
      }
    });
  };

  const confirmClearMemory = () => {
    Alert.alert(
      'Clear this helper’s memory?',
      'It deletes the files this helper owns. A backup is not kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear memory',
          style: 'destructive',
          onPress: () => {
            const folder = agentFolder({ id: agentId }).toLowerCase();
            deleteStoredBytes(
              state.files.filter(
                (file) =>
                  file.agent === agentId ||
                  pathTopFolder(filePath(file)).toLowerCase() === folder,
              ),
            );
            let removed = 0;
            update((draft) => {
              removed = clearAgentMemory(draft, agentId);
            });
            showToast(removed ? `Deleted ${removed} file${removed === 1 ? '' : 's'}` : 'Nothing to clear');
          },
        },
      ],
    );
  };

  const confirmDelete = () => {
    Alert.alert('Delete this helper?', 'Its chat and files are removed from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete helper',
        style: 'destructive',
        onPress: () => {
          const folder = agentFolder({ id: agentId }).toLowerCase();
          deleteStoredBytes(
            state.files.filter(
              (file) =>
                file.agent === agentId ||
                pathTopFolder(filePath(file)).toLowerCase() === folder,
            ),
          );
          update((draft) => deleteAgent(draft, agentId));
          deleteChatPhotos(photoUrisIn(state.messages[agentId] ?? []));
          showToast('Helper deleted');
          navigation.popToTop();
        },
      },
    ]);
  };

  const newSession = () => {
    update((draft) => {
      startSession(draft, agentId);
    });
    setSheet(null);
    showToast('New session started');
    setTimeout(scrollToEnd, 80);
  };

  const applyRename = () => {
    if (!renaming) return;
    update((draft) => renameSession(draft, agentId, renaming.id, renaming.title));
    setRenaming(null);
    showToast('Session renamed');
  };

  const removeSession = (targetId: string) => {
    Alert.alert('Delete this session?', 'Its messages in this session are removed from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          const removed = (state.messages[agentId] ?? []).filter((item) => item.sessionId === targetId);
          deleteChatPhotos(photoUrisIn(removed));
          update((draft) => deleteSession(draft, agentId, targetId));
          if (targetId === sessionId) setSheet(null);
          showToast('Session deleted');
        },
      },
    ]);
  };

  const isVisualVisible = (messageId: string, visualId: string, h = 240): boolean => {
    if (scrollViewport.height <= 0) return false;
    const msgY = messageYRef.current[messageId];
    const localY = visualYRef.current[visualId];
    if (msgY === undefined || localY === undefined) return false;
    const y = msgY + localY;
    const margin = 280;
    return y + h >= scrollViewport.y - margin && y <= scrollViewport.y + scrollViewport.height + margin;
  };

  const handleVisualAction = (env: any): { ok: boolean; reason?: string } => {
    const validator = validatorRef.current!;
    const ctx = {
      visualId: env.visualId,
      agentId,
      sessionId,
      activeSessionId: sessionId,
      busy: sendingRef.current,
      now: Date.now(),
    };
    const res = validator.validate(env, ctx);
    if (!res.ok) return res;
    if (env.action === 'send') {
      const text = String(env.text ?? '').trim();
      if (!text) return { ok: false, reason: 'empty-text' };
      void send(text);
    } else if (env.action === 'open') {
      const url = String(env.url ?? '');
      update((draft) => {
        const list = draft.messages[agentId] ?? (draft.messages[agentId] = []);
        list.push({
          id: uid('msg'),
          from: 'agent',
          kind: 'card',
          at: Date.now(),
          sessionId,
          card: { type: 'open', url, title: 'Open link', status: 'suggested' },
        });
      });
    }
    return res;
  };

  const activeSession = sessions.find((item) => item.id === sessionId);

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.canvas }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
      <View style={{ paddingTop: insets.top, backgroundColor: colors.canvas }}>
        <View style={styles.chatHeader}>
          <IconButton icon="chevron-back" label="Back to chats" onPress={() => navigation.goBack()} />
          <Avatar agent={agent} size={34} />
          <Pressable
            style={{ flex: 1 }}
            onPress={() => setSheet('agent')}
            accessibilityRole="button"
            accessibilityLabel="Helper details"
          >
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }} numberOfLines={1}>
              {agent.name}
            </Text>
            <Text style={{ fontSize: 12, color: colors.muted }} numberOfLines={1}>
              {sending ? 'Replying…' : activeSession?.title ?? agent.role}
            </Text>
          </Pressable>

          {sending ? (
            <IconButton icon="stop-circle-outline" label="Stop the turn" onPress={stopTurn} color={colors.accent} />
          ) : null}
          <IconButton icon="ellipsis-horizontal" label="Helper menu" onPress={() => setSheet('agent')} />
        </View>
      </View>

      {omni && drainVisible ? (
        <View testID="compact-drain" style={{ height: 2, backgroundColor: colors.line }}>
          <Animated.View testID="compact-drain-fill" style={{ height: 2, width: drainWidth, backgroundColor: energy }} />
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space.md, paddingBottom: space.lg }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={(_w, h) => {
          scrollMetricsRef.current.contentHeight = h;
          if (shouldFollowContentResize({ isStreaming: sendingRef.current, isNearBottom: isNearBottomRef.current })) {
            scrollToEndQuiet();
          } else {
            isNearBottomRef.current = isNearScrollBottom(scrollMetricsRef.current);
          }
        }}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          scrollMetricsRef.current.viewportHeight = h;
          isNearBottomRef.current = isNearScrollBottom(scrollMetricsRef.current);
          setScrollViewport((prev) => (prev.height === h ? prev : { ...prev, height: h }));
        }}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          const vh = e.nativeEvent.layoutMeasurement.height;
          const ch = e.nativeEvent.contentSize.height;
          scrollMetricsRef.current = { offsetY: y, viewportHeight: vh, contentHeight: ch };
          isNearBottomRef.current = isNearScrollBottom(scrollMetricsRef.current);
          setScrollViewport((prev) => (Math.abs(prev.y - y) < 40 ? prev : { ...prev, y }));
        }}
        scrollEventThrottle={100}
      >
        <Text style={[styles.daySep, { color: colors.muted }]}>Today</Text>

        {messages.length === 0 ? (
          <View style={{ alignItems: 'center', paddingTop: space.xl, paddingHorizontal: space.lg }}>
            <Avatar agent={agent} size={60} />
            <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text, marginTop: 12 }}>
              New chat
            </Text>
            <Text
              style={{
                fontSize: 14,
                color: colors.muted,
                textAlign: 'center',
                marginTop: 6,
                lineHeight: 20,
              }}
            >
              Notes carry over. This chat starts fresh.
            </Text>
          </View>
        ) : null}

        {messages.map((message) => {
          const card = message.card;
          if (message.kind === 'card' && card) {
            if (card.type === 'draft') {
              return (
                <DraftCardView
                  key={message.id}
                  draft={card.draft}
                  colors={colors}
                  onEdit={() => openEdit(card.draft)}
                  onApprove={() => approveDraft(card.draft)}
                />
              );
            }
            if (card.type === 'memory') {
              return (
                <MemoryCardView
                  key={message.id}
                  card={card}
                  agent={agent}
                  colors={colors}
                  onSave={() => saveMemoryCard(message)}
                  onDismiss={() => dismissMemoryCard(message)}
                  onOpenFile={(fileId) => navigation.navigate('File', { fileId })}
                />
              );
            }
            if (card.type === 'summary') {
              return (
                <View
                  key={message.id}
              onLayout={(e) => {
                messageYRef.current[message.id] = e.nativeEvent.layout.y;
              }}
                  style={[styles.summary, { backgroundColor: colors.soft, borderColor: colors.line }]}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.muted }}>
                    Earlier conversation
                  </Text>
                  <Text style={{ fontSize: 13, color: colors.text2, lineHeight: 19, marginTop: 6 }}>
                    {card.text}
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 6 }}>
                    {card.archivedCount} earlier messages summarised
                  </Text>
                </View>
              );
            }
            if (card.type === 'delete') {
              return (
                <DeleteCardView
                  key={message.id}
                  card={card}
                  colors={colors}
                  onConfirm={() => confirmDeleteCard(message)}
                  onDismiss={() => dismissDeleteCard(message)}
                />
              );
            }
            if (card.type === 'open') {
              return (
                <OpenCardView
                  key={message.id}
                  card={card}
                  colors={colors}
                  onOpen={() => confirmOpenCard(message)}
                  onDismiss={() => dismissOpenCard(message)}
                />
              );
            }
            if (card.type === 'app') {
              return (
                <AppCardView
                  key={message.id}
                  card={card}
                  colors={colors}
                  onOpenInBrowser={async () => {
                    const res = await wakeAndOpenManagedApp({
                      terminal: getTerminalRuntime().client,
                      appId: card.appId,
                      fallbackName: card.name,
                    });
                    if (!res.ok) {
                      Alert.alert('Could not open app', res.error);
                      return;
                    }
                    update((draft) => {
                      const target = (draft.messages[agentId] ?? []).find((m) => m.id === message.id);
                      if (target?.card?.type === 'app') {
                        target.card.status = res.app.status;
                        target.card.port = res.port;
                        target.card.url = res.url;
                      }
                    });
                    navigation.navigate('Browser');
                  }}
                  onRestart={async () => {
                    const term = getTerminalRuntime().client;
                    if (!term?.restartApp) {
                      Alert.alert('Engine not connected', 'SMAR Linux Engine is not connected.');
                      return;
                    }
                    try {
                      const res = await term.restartApp({ appId: card.appId });
                      update((draft) => {
                        const target = (draft.messages[agentId] ?? []).find((m) => m.id === message.id);
                        if (target?.card?.type === 'app') {
                          target.card.status = res.status;
                          target.card.port = res.port;
                          target.card.url = res.url;
                        }
                      });
                      showToast(`Restarted ${res.name}`);
                    } catch (err) {
                      Alert.alert('Restart failed', (err as Error)?.message ?? 'Could not restart app.');
                    }
                  }}
                  onStop={async () => {
                    const term = getTerminalRuntime().client;
                    if (!term?.stopApp) {
                      Alert.alert('Engine not connected', 'SMAR Linux Engine is not connected.');
                      return;
                    }
                    try {
                      const res = await term.stopApp({ appId: card.appId });
                      update((draft) => {
                        const target = (draft.messages[agentId] ?? []).find((m) => m.id === message.id);
                        if (target?.card?.type === 'app') {
                          target.card.status = res.status;
                          target.card.port = undefined;
                          target.card.url = undefined;
                        }
                      });
                      showToast(`Stopped ${res.name}`);
                    } catch (err) {
                      Alert.alert('Stop failed', (err as Error)?.message ?? 'Could not stop app.');
                    }
                  }}
                  onViewLogs={async () => {
                    const term = getTerminalRuntime().client;
                    if (!term?.appLogs) {
                      Alert.alert('Engine not connected', 'SMAR Linux Engine is not connected.');
                      return;
                    }
                    try {
                      const res = await term.appLogs({ appId: card.appId, tailLines: 80 });
                      Alert.alert(`${card.name} logs`, res.text || '(no logs yet)');
                    } catch (err) {
                      Alert.alert('Could not read logs', (err as Error)?.message ?? 'Failed to fetch logs.');
                    }
                  }}
                />
              );
            }
            if (card.type === 'clipboard') {
              return (
                <ClipboardCardView
                  key={message.id}
                  card={card}
                  colors={colors}
                  onCopy={() => void confirmClipboardCard(message)}
                  onDismiss={() => dismissClipboardCard(message)}
                />
              );
            }
            if (card.type === 'file') {
              const isImage = (card.mime ?? '').startsWith('image/');
              return (
                <Pressable
                  key={message.id}
              onLayout={(e) => {
                messageYRef.current[message.id] = e.nativeEvent.layout.y;
              }}
                  onPress={() => navigation.navigate('File', { fileId: card.fileId })}
                  style={[styles.infoCard, { backgroundColor: colors.soft }]}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.muted }}>
                    Saved to files
                  </Text>
                  {isImage ? (
                    <Pressable onPress={() => setViewer({ uri: card.uri, title: card.path })} accessibilityRole="button" accessibilityLabel="Open full screen">
                    <Image
                      source={{ uri: card.uri }}
                      style={{ width: '100%', height: 190, borderRadius: 8, marginTop: 8 }}
                      resizeMode="cover"
                    />
                    </Pressable>
                  ) : null}
                  <Text style={{ fontSize: 14, color: colors.text, marginTop: 8 }} numberOfLines={1}>
                    {card.path}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>
                    {card.mime ?? 'application/octet-stream'} · tap to open
                  </Text>
                </Pressable>
              );
            }
            return <InfoCardView key={message.id} card={card} colors={colors} />;
          }

          const mine = message.from === 'me';
          if (
            !message.text &&
            !message.attachments?.length &&
            !message.error &&
            message.status !== 'failed' &&
            message.status !== 'stopped'
          ) {
            // streaming placeholder
            const retry =
              retryRef.current && retryRef.current.placeholderId === message.id ? retryRef.current : null;
            return (
              <View key={message.id} style={{ alignSelf: 'flex-start', maxWidth: '88%', marginVertical: 6 }}>
                <ThinkingCard
                  live
                  thinkingText={liveThinking}
                  startedAt={liveThinkingStart}
                  phaseLabel={retry ? `Retrying (${Math.min(autoRetryRef.current + 1, 3)}/3)…` : livePhase}
                  steps={toolSteps.map((s) => ({
                    label: s.label,
                    status: s.pending ? 'running' : s.ok ? 'done' : 'error',
                  }))}
                  onStop={stopTurn}
                />
                {retry ? (
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }} numberOfLines={2}>
                    {retry.error}
                  </Text>
                ) : null}
              </View>
            );
          }
          return (
            <View
              key={message.id}
              onLayout={(e) => {
                messageYRef.current[message.id] = e.nativeEvent.layout.y;
              }}
              style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%', marginVertical: 5 }}
            >
              {!mine &&
              (message.thinking ||
                message.thinkingDurationMs ||
                (sending && message.id === messages[messages.length - 1]?.id && (liveThinking || toolSteps.length > 0))) ? (
                <View style={{ marginBottom: 6 }}>
                  <ThinkingCard
                    live={false}
                    thinkingText={message.thinking ?? (liveThinking.trim() || undefined)}
                    durationMs={
                      message.thinkingDurationMs ?? Math.max(1000, Date.now() - liveThinkingStartRef.current)
                    }
                    steps={
                      sending && message.id === messages[messages.length - 1]?.id && toolSteps.length > 0
                        ? toolSteps.map((s) => ({
                            label: s.label,
                            status: s.pending ? 'running' : s.ok ? 'done' : 'error',
                          }))
                        : undefined
                    }
                  />
                </View>
              ) : null}
              <View
                style={{
                  backgroundColor: mine ? colors.bubbleMe : colors.bubbleAgent,
                  paddingHorizontal: 13,
                  paddingVertical: 10,
                  borderRadius: 14,
                  borderBottomRightRadius: mine ? 4 : 14,
                  borderBottomLeftRadius: mine ? 14 : 4,
                }}
              >
                {message.attachments?.map((attachment) =>
                  attachment.kind === 'image' ? (
                    <Pressable key={attachment.id} onPress={() => setViewer({ uri: attachment.uri ?? attachment.dataUri ?? '', title: attachment.name })} accessibilityRole="button" accessibilityLabel="Open full screen">
                    <Image
                      source={{ uri: attachment.uri ?? attachment.dataUri }}
                      style={{ width: 190, height: 150, borderRadius: 8, marginBottom: 6 }}
                      resizeMode="cover"
                    />
                    </Pressable>
                  ) : (
                    <View
                      key={attachment.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        backgroundColor: mine ? 'rgba(255,255,255,0.14)' : colors.soft2,
                        borderRadius: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 6,
                        marginBottom: 6,
                      }}
                    >
                      <Ionicons name="document-outline" size={14} color={mine ? colors.bubbleMeText : colors.text} />
                      <Text style={{ fontSize: 12, color: mine ? colors.bubbleMeText : colors.text }} numberOfLines={1}>
                        {attachment.name}
                      </Text>
                    </View>
                  ),
                )}
                {!mine && message.parts && message.parts.length > 0 ? (
                  message.parts.map((part: any, idx: number) => {
                    if (part.type === 'text') {
                      if (!part.text?.trim()) return null;
                      return (
                        <RichText
                          key={`txt-${idx}`}
                          text={part.text}
                          style={{
                            fontSize: 15,
                            lineHeight: 22,
                            color: colors.bubbleAgentText,
                          }}
                        />
                      );
                    }
                    if (part.type === 'visual') {
                      return state.settings.visualReplies !== false ? (
                        <View
                          key={`vis-${idx}`}
                          onLayout={(e) => {
                            const vy = e.nativeEvent.layout.y;
                            visualYRef.current[part.visualId] = vy;
                            if (pendingRevealVisualIdRef.current === part.visualId) {
                              pendingRevealVisualIdRef.current = null;
                              const msgY = messageYRef.current[message.id] ?? 0;
                              setTimeout(() => {
                                scrollRef.current?.scrollTo({
                                  y: Math.max(0, msgY + vy - 24),
                                  animated: true,
                                });
                              }, 60);
                            }
                          }}
                        >
                          <VisualCard
                            visualId={part.visualId}
                            title={part.title}
                            status={part.status}
                            reason={part.reason}
                            busy={message.status === 'streaming' || sendingRef.current}
                            height={part.height}
                            version={part.version}
                            visible={
                              (!expandedVisual || expandedVisual.visualId !== part.visualId) &&
                              isVisualVisible(message.id, part.visualId, part.height ?? 240)
                            }
                            onGesture={() => validatorRef.current?.recordGesture()}
                            onAction={handleVisualAction}
                            onExpand={() =>
                              setExpandedVisual({ visualId: part.visualId, title: part.title, version: part.version })
                            }
                          />
                        </View>
                      ) : (
                        <View key={`vis-${idx}`} style={{ padding: 8 }}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>
                            Visual hidden (enable Visual replies in settings)
                          </Text>
                        </View>
                      );
                    }
                    return null;
                  })
                ) : message.text ? (
                  <RichText
                    text={message.text}
                    style={{
                      fontSize: 15,
                      lineHeight: 22,
                      color: mine ? colors.bubbleMeText : colors.bubbleAgentText,
                    }}
                  />
                ) : null}
                {!mine && message.status === 'failed' ? (
                  <View style={{ marginTop: message.text ? 6 : 0 }}>
                    <Text style={{ fontSize: 12, lineHeight: 17, color: colors.accent }}>
                      {`${agent.name} could not reach your AI service. Check the connection or try again.`}
                    </Text>
                    {retryRef.current?.placeholderId === message.id ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Try again"
                        onPress={() => void send(undefined, { retry: true })}
                        style={{ marginTop: 6 }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>Try again</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
                {!mine && message.status === 'stopped' && !(message.text ?? '').startsWith('Stopped') ? (
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: message.text ? 4 : 0 }}>
                    Stopped
                  </Text>
                ) : null}
              </View>
              <Text
                style={{
                  fontSize: 10,
                  color: colors.muted,
                  marginTop: 3,
                  marginLeft: mine ? 0 : 4,
                  marginRight: mine ? 4 : 0,
                  textAlign: mine ? 'right' : 'left',
                }}
              >
                {formatRelative(message.at)}
              </Text>
            </View>
          );
        })}

        {browserSnap.pendingHandoff || browserSnap.session.url ? (
          <Pressable
            onPress={() => navigation.navigate('Browser')}
            style={[
              styles.toolCard,
              {
                backgroundColor: colors.soft,
                borderWidth: 1,
                borderColor: browserSnap.pendingHandoff ? colors.accent : colors.line,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              },
            ]}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
              {browserSnap.pendingHandoff ? 'Needs you in the Browser' : 'Browser active'}
            </Text>
            <Text style={{ fontSize: 13, fontWeight: '700', color: colors.accent }}>Open Browser</Text>
          </Pressable>
        ) : null}

        {false && sending && toolSteps.length ? (
          <View
            style={[
              styles.toolCard,
              {
                backgroundColor: colors.soft,
                borderWidth: omni ? 1 : 0,
                borderColor: omni ? energy + '33' : 'transparent',
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => setWorkingExpanded((current) => !current)}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
            >
              <Text style={{ fontSize: 13, color: colors.text2, flex: 1 }} numberOfLines={1}>
                {summarizeToolWork(
                  toolSteps.map((s) => s.label),
                  toolSteps.length,
                )}
              </Text>
              <Ionicons
                name={workingExpanded ? 'chevron-down' : 'chevron-forward'}
                size={15}
                color={colors.muted}
              />
            </Pressable>
            {workingExpanded ? (
              <View style={{ marginTop: 8 }}>
                {toolSteps.map((step, index) => (
                  <Text
                    key={`${step.name}-${index}`}
                    style={{ fontSize: 12, color: colors.muted, lineHeight: 18, marginTop: index === 0 ? 0 : 4 }}
                  >
                    {plainToolStep(step.label)}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {error ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: space.md }}>
            <Ionicons name="alert-circle-outline" size={16} color={colors.accent} />
            <Text style={{ flex: 1, fontSize: 12, color: colors.text2, lineHeight: 17 }}>
              {`${agent.name} could not reach your AI service. Check the connection or try again.`}
            </Text>
            {retryRef.current ? (
              <Text
                onPress={() => void send(undefined, { retry: true })}
                style={{ fontSize: 12, color: colors.accent, fontWeight: '600' }}
              >
                Try again
              </Text>
            ) : null}
            <Text
              onPress={() => setError(null)}
              style={{ fontSize: 12, color: colors.muted, fontWeight: '600' }}
            >
              Dismiss
            </Text>
          </View>
        ) : null}

        {compactBusy ? (
          <View style={{ marginTop: space.md }}>
            <Spinner label="Compacting earlier turns" />
          </View>
        ) : null}
      </ScrollView>

      {quick.length && !sending && messages.length === 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: space.md, gap: 6, paddingBottom: 6 }}
        >
          {quick.map((item) => (
            <Pressable
              key={item}
              onPress={() => void send(item)}
              style={({ pressed }) => [
                styles.quick,
                { borderColor: colors.lineStrong, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Text style={{ fontSize: 13, color: colors.text2 }}>{item}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {attachments.length ? (
        <ScrollView
          horizontal
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: space.md, gap: 8, paddingBottom: 6 }}
        >
          {attachments.map((attachment) => (
            <View
              key={attachment.id}
              style={[styles.attachChip, { backgroundColor: colors.soft, borderColor: colors.line }]}
            >
              <Text style={{ fontSize: 12, color: colors.text, maxWidth: 140 }} numberOfLines={1}>
                {attachment.name}
              </Text>
              <Pressable
                accessibilityLabel={`Remove ${attachment.name}`}
                onPress={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
              >
                <Ionicons name="close" size={14} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {(() => {
        const sessionRun = latestSessionRun(state.runs, agentId, sessionId ?? 'default');
        const shouldShowRun =
          sessionRun &&
          !dismissedRunIds.has(sessionRun.id) &&
          (sessionRun.status === 'running' ||
            sessionRun.status === 'paused_budget' ||
            sessionRun.status === 'interrupted' ||
            sessionRun.status === 'waiting_user' ||
            sessionRun.status === 'waiting_approval' ||
            sessionRun.plan.length > 0);
        if (!shouldShowRun || !sessionRun) return null;
        return (
          <TaskRunCard
            run={sessionRun}
            onStop={() => {
              abortActiveRun(sessionRun.id);
              stopTurn();
            }}
            onContinue={() => void send(undefined, { resumeRun: sessionRun })}
            onDismiss={() =>
              setDismissedRunIds((prev) => {
                const next = new Set(prev);
                next.add(sessionRun.id);
                return next;
              })
            }
          />
        );
      })()}

      {sending ? (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'center',
            paddingHorizontal: space.md,
            paddingTop: 6,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop the turn"
            onPress={stopTurn}
            hitSlop={8}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: 44,
              minWidth: 160,
              paddingHorizontal: 18,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.lineStrong,
              backgroundColor: colors.soft,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Ionicons name="stop-circle-outline" size={18} color={colors.text} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>Stop</Text>
          </Pressable>
        </View>
      ) : null}

      {!configured ? (
        <View
          style={{
            backgroundColor: colors.soft,
            paddingHorizontal: space.md,
            paddingVertical: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.line,
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, color: colors.text2, lineHeight: 17 }}>
            Sample data — replies are not from your AI service. Set it up.
          </Text>
          <Button
            label="Set up"
            variant="ghost"
            small
            onPress={() => navigation.navigate('Tabs', { screen: 'Settings' })}
          />
        </View>
      ) : null}

      <View
        style={[
          styles.composer,
          {
            borderTopColor: colors.line,
            paddingBottom: Math.max(insets.bottom, 8),
            backgroundColor: colors.canvas,
            opacity: compactBusy ? 0.55 : 1,
          },
        ]}
      >
        <IconButton icon="camera-outline" label="Add photo" onPress={() => void pickImages()} color={colors.muted} />
        <IconButton icon="attach-outline" label="Attach" onPress={attachMenu} color={colors.muted} />
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder={`Message ${agent.name}`}
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, backgroundColor: colors.soft }]}
          multiline
          maxLength={4000}
          editable={!compactBusy}
          accessibilityLabel="Message"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send message"
          onPress={() => void send()}
          disabled={sending || compactBusy || (!input.trim() && !attachments.length)}
          style={{
            width: 38,
            height: 38,
            borderRadius: 19,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.accent,
            opacity: sending || compactBusy || (!input.trim() && !attachments.length) ? 0.4 : 1,
          }}
        >
          <Ionicons name="arrow-up" size={18} color={colors.onAccent} />
        </Pressable>
      </View>

      <Sheet visible={sheet === 'attach'} onClose={() => setSheet(null)} title="Add to the message">
        <Button
          label="Photo from library"
          icon="images-outline"
          onPress={() => {
            setSheet(null);
            void pickImages();
          }}
        />
        <Button
          label="Take a photo"
          icon="camera-outline"
          onPress={() => {
            setSheet(null);
            void takePhoto();
          }}
          style={{ marginTop: space.sm }}
        />
        <Button
          label="Document"
          icon="document-outline"
          onPress={() => {
            setSheet(null);
            void pickDocument();
          }}
          style={{ marginTop: space.sm }}
        />
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 }}>
          Documents go by name only — the helper cannot read their contents yet.
        </Text>
        <Button
          label="Cancel"
          onPress={() => setSheet(null)}
          style={{ marginTop: space.md }}
        />
      </Sheet>

      <Sheet visible={sheet === 'agent'} onClose={() => setSheet(null)} title={agent.name} scroll>
        {omni ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ padding: 3, borderRadius: 14, borderWidth: 1, borderColor: energy }}>
              <Avatar agent={agent} size={54} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text }} numberOfLines={1}>
                {agent.name}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted }} numberOfLines={2}>
                {agent.role}
              </Text>
            </View>
            <Core size={22} state="active" />
          </View>
        ) : (
          <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20 }}>{agent.role}</Text>
        )}
        {agent.avatarSvg ? (
          <Button
            label="Reset avatar"
            icon="refresh-outline"
            small
            onPress={() => {
              update((draft) => {
                const target = draft.agents.find((item) => item.id === agentId);
                if (target) target.avatarSvg = undefined;
              });
              showToast('Avatar reset to default');
            }}
            style={{ alignSelf: 'flex-start', marginTop: 8 }}
          />
        ) : null}
        <SectionLabel>1. This chat</SectionLabel>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label="New chat" icon="add" onPress={newSession} style={{ flex: 1 }} />
          <Button
            label={`Chats (${sessions.length})`}
            icon="albums-outline"
            onPress={() => setSheet('sessions')}
            style={{ flex: 1 }}
          />
        </View>

        <SectionLabel>2. What it remembers</SectionLabel>
        <PanelChoice
          colors={colors}
          options={[
            { value: 'workspace', label: 'On', note: 'Saves notes between chats' },
            { value: 'ask', label: 'Ask me first', note: 'Asks before saving a note' },
            { value: 'off', label: 'Off', note: 'Forgets everything after each chat' },
          ]}
          value={agent.memoryMode}
          onChange={(value) => {
            update((draft) => {
              const target = draft.agents.find((item) => item.id === agentId);
              if (target) target.memoryMode = value as typeof target.memoryMode;
            });
          }}
        />

        <SectionLabel>3. What it can read</SectionLabel>
        <Pressable
          accessibilityRole="button"
          onPress={() => setReadsExpanded((current) => !current)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: colors.soft,
            borderRadius: radius,
            paddingHorizontal: 14,
            paddingVertical: 12,
          }}
        >
          <Text style={{ fontSize: 14, color: colors.text, flex: 1 }}>
            Shared files and its own files
          </Text>
          <Ionicons
            name={readsExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={colors.muted}
          />
        </Pressable>
        {readsExpanded ? (
          <View style={{ marginTop: 8 }}>
            {(() => {
              const ownFolder = agentFolder(agent).toLowerCase();
              const folders = [...new Set(state.files.map((f) => pathTopFolder(filePath(f))).filter(Boolean))]
                .filter((folder) => folder.toLowerCase() !== ownFolder)
                .sort();
              const granted = new Set((agent.readFolders ?? []).map((f) => f.toLowerCase()));
              return folders.length ? (
                <>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted, marginTop: 4 }}>
                    Read folders
                  </Text>
                  {folders.map((folder) => {
                    const on = granted.has(folder.toLowerCase());
                    return (
                      <Pressable
                        key={folder}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        onPress={() => {
                          update((draft) => {
                            const target = draft.agents.find((entry) => entry.id === agentId);
                            if (!target) return;
                            const current = new Set((target.readFolders ?? []).map((f) => f.toLowerCase()));
                            if (current.has(folder.toLowerCase())) current.delete(folder.toLowerCase());
                            else current.add(folder.toLowerCase());
                            target.readFolders = [...current];
                          });
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 8,
                          paddingVertical: 8,
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: colors.line,
                        }}
                      >
                        <Ionicons name={on ? 'checkbox' : 'square-outline'} size={18} color={on ? colors.accent : colors.muted} />
                        <Text style={{ fontSize: 14, color: colors.text, flex: 1 }}>{folder}/</Text>
                        {omni ? (
                          <View
                            style={{
                              width: 30,
                              height: 12,
                              borderWidth: 1.5,
                              borderRadius: 3,
                              padding: 2,
                              borderColor: on ? energy : colors.lineStrong,
                            }}
                          >
                            <View style={{ flex: 1, borderRadius: 1, backgroundColor: on ? energy : 'transparent' }} />
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </>
              ) : null;
            })()}
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted, marginTop: 8 }}>Files</Text>
            {(() => {
              const otherFiles = state.files.filter((item) => item.agent !== agentId);
              if (otherFiles.length === 0) {
                return <Text style={{ fontSize: 13, color: colors.muted }}>No other files yet.</Text>;
              }
              const regularFiles = otherFiles.filter((item) => !isHelperWorkFile(item));
              const workFiles = otherFiles.filter((item) => isHelperWorkFile(item));
              const visibleFiles = showWorkFilesInReads ? [...regularFiles, ...workFiles] : regularFiles;
              const fallback = state.files.filter((file) => file.agent === null).map((file) => file.id);
              return (
                <>
                  {visibleFiles.map((item) => {
                    const loaded = (agent.reads ?? fallback).includes(item.id);
                    const owner = item.agent ? agentById(state, item.agent)?.name : undefined;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: loaded }}
                        onPress={() => {
                          update((draft) => {
                            const target = draft.agents.find((entry) => entry.id === agentId);
                            if (!target) return;
                            const current =
                              target.reads ??
                              draft.files.filter((file) => file.agent === null).map((file) => file.id);
                            target.reads = current.includes(item.id)
                              ? current.filter((id) => id !== item.id)
                              : [...current, item.id];
                          });
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 8,
                          paddingVertical: 8,
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: colors.line,
                        }}
                      >
                        <Ionicons
                          name={loaded ? 'checkbox' : 'square-outline'}
                          size={18}
                          color={loaded ? colors.accent : colors.muted}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 14, color: colors.text }}>{displayFileTitle(item)}</Text>
                          <Text style={{ fontSize: 12, color: colors.muted }}>
                            {owner ? `${owner}'s note` : 'Shared'}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                  {workFiles.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowWorkFilesInReads((current) => !current)}
                      style={{
                        paddingVertical: 10,
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: colors.line,
                      }}
                    >
                      <Text style={{ fontSize: 13, color: colors.muted }}>
                        {showWorkFilesInReads
                          ? 'Hide helper work files'
                          : `Show ${workFiles.length} helper work file${workFiles.length === 1 ? '' : 's'}`}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              );
            })()}
          </View>
        ) : null}

        <SectionLabel>4. How much it may do</SectionLabel>
        <PanelChoice
          colors={colors}
          options={[
            { value: 'plan', label: 'Look only', note: 'Reads files, makes no changes' },
            { value: 'build', label: 'Normal', note: 'Asks before big changes' },
            { value: 'auto', label: 'Automatic', note: 'Acts without asking each time' },
          ]}
          value={agent.mode ?? 'build'}
          onChange={(value) => {
            update((draft) => {
              const target = draft.agents.find((item) => item.id === agentId);
              if (target) target.mode = value as NonNullable<typeof target.mode>;
            });
          }}
        />

        <SectionLabel>More</SectionLabel>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label="Shorten chat" icon="contract-outline" onPress={() => void compactNow()} style={{ flex: 1 }} />
          <Button label="Forget saved notes" variant="danger" onPress={confirmClearMemory} style={{ flex: 1 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
          <Button
            label="Open files"
            icon="folder-open-outline"
            onPress={() => navigation.navigate('Tabs', { screen: 'Workspace' })}
            style={{ flex: 1 }}
          />
          {agent.type === 'system' ? null : (
            <Button label="Delete helper" variant="danger" onPress={confirmDelete} style={{ flex: 1 }} />
          )}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'sessions'} onClose={() => setSheet(null)} title="Chats">
        <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
          Notes carry across chats. Earlier messages stay in each chat.
        </Text>
        {renaming ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: space.md }}>
            <TextInput
              value={renaming.title}
              onChangeText={(title) => setRenaming({ ...renaming, title })}
              style={[styles.input, { flex: 1, color: colors.text, backgroundColor: colors.soft }]}
              accessibilityLabel="Chat name"
              maxLength={60}
            />
            <Button label="Save" variant="primary" onPress={applyRename} />
            <Button label="Cancel" onPress={() => setRenaming(null)} />
          </View>
        ) : null}
        <Button label="New chat" icon="add" variant="primary" onPress={newSession} style={{ marginTop: space.md }} />
        <View style={{ marginTop: space.md }}>
          {sessions.map((session) => {
            const active = session.id === sessionId;
            const sessionMsgs = (state.messages[agentId] ?? []).filter((item) => item.sessionId === session.id);
            const fill = Math.min(
              1,
              estimateTokens(sessionMsgs) /
                contextAllowance(
                  requestOverheadTokens(state, agent),
                  modelContextWindow,
                  state.settings.maxTokens,
                  state.settings.historyBudgetTokens,
                ),
            );
            return (
              <Pressable
                key={session.id}
                onPress={() => {
                  update((draft) => switchSession(draft, agentId, session.id));
                  setSheet(null);
                }}
                style={{
                  paddingVertical: 11,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.line,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <Ionicons
                  name={active ? 'radio-button-on' : 'radio-button-off'}
                  size={16}
                  color={active ? colors.accent : colors.muted}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, color: colors.text, fontWeight: active ? '600' : '400' }}>
                    {session.title}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.muted, marginTop: 1 }}>
                    {sessionMsgs.length} messages · updated {formatRelative(session.updatedAt)}
                  </Text>
                  {omni ? (
                    <View
                      style={{
                        height: 3,
                        borderRadius: 2,
                        backgroundColor: colors.line,
                        marginTop: 6,
                        overflow: 'hidden',
                      }}
                    >
                      <View
                        style={{
                          width: `${Math.round(fill * 100)}%`,
                          height: 3,
                          borderRadius: 2,
                          backgroundColor: fill > 0.9 ? colors.accent : energy,
                        }}
                      />
                    </View>
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Rename ${session.title}`}
                  onPress={() => setRenaming({ id: session.id, title: session.title })}
                  style={{ padding: 6 }}
                >
                  <Ionicons name="pencil-outline" size={16} color={colors.muted} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${session.title}`}
                  onPress={() => removeSession(session.id)}
                  style={{ padding: 6 }}
                >
                  <Ionicons name="trash-outline" size={16} color={colors.accent} />
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'edit'} onClose={() => setSheet(null)} title="Edit plan">
        {editingDraft ? (
          <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled">
            <EditField
              label="Name"
              value={editingDraft.name}
              onChange={(value) => setEditingDraft({ ...editingDraft, name: value })}
              colors={colors}
            />
            <EditField
              label="Role"
              value={editingDraft.role}
              onChange={(value) => setEditingDraft({ ...editingDraft, role: value })}
              colors={colors}
            />
            <EditField
              label="Tone"
              value={editingDraft.tone}
              onChange={(value) => setEditingDraft({ ...editingDraft, tone: value })}
              colors={colors}
            />
            <Text style={{ fontSize: 12, color: colors.muted, marginTop: 12 }}>Access</Text>
            <View style={{ marginTop: 6 }}>
              <Segmented
                label="Access"
                options={['Reads and writes', 'Reads only', 'No access']}
                value={
                  editingDraft.access.includes('No')
                    ? 'No access'
                    : editingDraft.access.includes('only')
                      ? 'Reads only'
                      : 'Reads and writes'
                }
                onChange={(value) =>
                  setEditingDraft({
                    ...editingDraft,
                    access:
                      value === 'No access'
                        ? 'No file access'
                        : value === 'Reads only'
                          ? 'Reads files only'
                          : 'Reads files · writes on request',
                  })
                }
              />
            </View>
            <EditField
              label="Memory files (comma separated)"
              value={editingDraft.memoryFiles.join(', ')}
              onChange={(value) =>
                setEditingDraft({ ...editingDraft, memoryFiles: value.split(',').map((item) => item.trim()) })
              }
              colors={colors}
            />
            <View style={{ marginTop: 12, gap: 8 }}>
              {['Workspace memory', 'Photo input'].map((tool) => {
                const label = tool === 'Workspace memory' ? 'File memory' : tool;
                return (
                <View key={tool} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 14, color: colors.text }}>{label}</Text>
                  <Switch
                    label={label}
                    value={editingDraft.tools.includes(tool)}
                    onChange={(enabled) =>
                      setEditingDraft({
                        ...editingDraft,
                        tools: enabled
                          ? [...editingDraft.tools, tool]
                          : editingDraft.tools.filter((item) => item !== tool),
                      })
                    }
                  />
                </View>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.lg, marginBottom: space.sm }}>
              <Button label="Cancel" onPress={() => setSheet(null)} style={{ flex: 1 }} />
              <Button label="Save plan" variant="primary" onPress={saveDraftEdits} style={{ flex: 1 }} />
            </View>
          </ScrollView>
        ) : null}
      </Sheet>
      <ImageViewer uri={viewer?.uri ?? null} title={viewer?.title} onClose={() => setViewer(null)} />
      <HiddenVisualProbe
        probe={visualProbe}
        onResult={(res) => {
          setVisualProbe((curr) => (curr?.id === res.id ? null : curr));
          const entry = probeResolversRef.current.get(res.id);
          if (!entry) return;
          probeResolversRef.current.delete(res.id);
          clearTimeout(entry.timer);
          entry.resolve(res);
        }}
      />
      </KeyboardAvoidingView>
      {expandedVisual ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              zIndex: 50,
              elevation: 24,
              backgroundColor: 'rgba(0,0,0,0.8)',
              justifyContent: 'center',
              alignItems: 'center',
              padding: 16,
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setExpandedVisual(null)}
            accessibilityRole="button"
            accessibilityLabel="Close expanded visual"
          />
          <View
            style={{
              backgroundColor: colors.canvas,
              borderRadius: 12,
              padding: 12,
              width: '100%',
              maxHeight: '90%',
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ fontWeight: '600', color: colors.text, flex: 1, marginRight: 12 }} numberOfLines={1}>
                {expandedVisual.title}
              </Text>
              <Pressable onPress={() => setExpandedVisual(null)} hitSlop={8}>
                <Text style={{ color: colors.accent, fontWeight: '600' }}>Close</Text>
              </Pressable>
            </View>
            <VisualCard
              key={`expanded-${expandedVisual.visualId}`}
              visualId={expandedVisual.visualId}
              title={expandedVisual.title}
              status="ready"
              height={500}
              version={expandedVisual.version}
              bypassSlotCap
              busy={sendingRef.current}
              onGesture={() => validatorRef.current?.recordGesture()}
              onAction={handleVisualAction}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function EditField({
  label,
  value,
  onChange,
  colors,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={{ fontSize: 12, color: colors.muted }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        style={{
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.lineStrong,
          borderRadius: radius,
          paddingHorizontal: 10,
          paddingVertical: 9,
          fontSize: 14,
          color: colors.text,
          marginTop: 5,
        }}
      />
    </View>
  );
}

function PanelChoice({
  options,
  value,
  onChange,
  colors,
}: {
  options: { value: string; label: string; note: string }[];
  value: string;
  onChange: (value: string) => void;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View>
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingVertical: 11,
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              borderTopColor: colors.line,
            }}
          >
            <Ionicons
              name={active ? 'radio-button-on' : 'radio-button-off'}
              size={17}
              color={active ? colors.accent : colors.muted}
            />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, color: colors.text, fontWeight: active ? '600' : '400' }}>
                {option.label}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{option.note}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function DraftCardView({
  draft,
  colors,
  onEdit,
  onApprove,
}: {
  draft: Draft;
  colors: ReturnType<typeof useTheme>['colors'];
  onEdit: () => void;
  onApprove: () => void;
}) {
  const approved = draft.status === 'approved';
  return (
    <View style={[styles.card, { backgroundColor: colors.soft }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.muted }}>
          Draft plan
        </Text>
        <Text style={{ fontSize: 11, color: approved ? colors.success : colors.accent, fontWeight: '600' }}>
          {approved ? 'Approved · live' : 'Draft'}
        </Text>
      </View>
      {draft.avatarSvg ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 }}>
          <Avatar
            agent={{
              name: draft.name,
              theme: 'slate',
              avatarSvg: draft.avatarSvg,
            }}
            size={44}
          />
          <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text, flex: 1 }} numberOfLines={2}>
            {draft.name}
          </Text>
        </View>
      ) : (
        <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text, marginTop: 6 }}>{draft.name}</Text>
      )}
      <View style={{ marginTop: 6 }}>
        <KeyValue
          colors={colors}
          rows={[
            ['Role', draft.role],
            ['Tone', draft.tone],
            ...(draft.knowledge
              ? ([
                  [
                    'Expertise',
                    `${draft.knowledge.split('\n')[0].slice(0, 90)}${draft.knowledge.length > 90 ? '…' : ''}`,
                  ],
                ] as [string, string][])
              : []),
            ['Memory', (draft.memoryFiles ?? []).join(', ') || 'None'],
            ['Tools', (draft.tools ?? []).join(', ') || 'Chat only'],
            ['Access', draft.access],
          ]}
        />
      </View>
      {draft.description ? (
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 }}>
          “{draft.description}”
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
        <Button label="Edit plan" small onPress={onEdit} style={{ flex: 1 }} />
        <Button
          label={approved ? 'Open chat' : 'Approve & create'}
          variant="primary"
          small
          onPress={onApprove}
          style={{ flex: 1.3 }}
        />
      </View>
    </View>
  );
}

function DeleteCardView({
  card,
  colors,
  onConfirm,
  onDismiss,
}: {
  card: Extract<NonNullable<Message['card']>, { type: 'delete' }>;
  colors: ReturnType<typeof useTheme>['colors'];
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  return (
    <View style={[styles.card, { backgroundColor: colors.soft }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.accent }}>
          Delete file?
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>{card.path}</Text>
      </View>
      <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20, marginTop: 6 }}>
        {card.status === 'deleted'
          ? 'Deleted from your files.'
          : card.status === 'dismissed'
            ? 'Kept — nothing was deleted.'
            : 'The helper wants to delete this file. This cannot be undone.'}
      </Text>
      {card.status === 'suggested' ? (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          <Button label="Keep file" small onPress={onDismiss} style={{ flex: 1 }} />
          <Button label="Delete" small variant="danger" onPress={onConfirm} style={{ flex: 1.4 }} />
        </View>
      ) : null}
    </View>
  );
}

function OpenCardView({
  card,
  colors,
  onOpen,
  onDismiss,
}: {
  card: Extract<NonNullable<Message['card']>, { type: 'open' }>;
  colors: ReturnType<typeof useTheme>['colors'];
  onOpen: () => void;
  onDismiss: () => void;
}) {
  return (
    <View style={[styles.card, { backgroundColor: colors.soft }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.accent }}>
          Open link?
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }} numberOfLines={1}>
          {card.title ?? 'External link'}
        </Text>
      </View>
      <Text style={{ fontSize: 13, color: colors.text2, marginTop: 6 }} numberOfLines={3}>
        {card.url}
      </Text>
      <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20, marginTop: 6 }}>
        {card.status === 'opened'
          ? 'Opened on this device.'
          : card.status === 'dismissed'
            ? 'Dismissed — nothing was opened.'
            : 'The helper wants to open this on your device.'}
      </Text>
      {card.status === 'suggested' ? (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          <Button label="Dismiss" small onPress={onDismiss} style={{ flex: 1 }} />
          <Button label="Open" small variant="primary" onPress={onOpen} style={{ flex: 1.4 }} />
        </View>
      ) : null}
    </View>
  );
}

function AppCardView({
  card,
  colors,
  onOpenInBrowser,
  onRestart,
  onStop,
  onViewLogs,
}: {
  card: Extract<NonNullable<Message['card']>, { type: 'app' }>;
  colors: ReturnType<typeof useTheme>['colors'];
  onOpenInBrowser: () => Promise<void>;
  onRestart: () => Promise<void>;
  onStop: () => Promise<void>;
  onViewLogs: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const statusLabel =
    card.status === 'running'
      ? `Running${card.port ? ` · :${card.port}` : ''}`
      : card.status === 'crashed'
        ? 'Crashed'
        : 'Stopped (auto-wakes)';

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.soft }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.accent }}>
          LOCAL APP
        </Text>
        <Text style={{ fontSize: 11, color: card.status === 'running' ? colors.accent : colors.muted }} numberOfLines={1}>
          {statusLabel}
        </Text>
      </View>
      <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 6 }} numberOfLines={1}>
        {card.name}
      </Text>
      {card.description ? (
        <Text style={{ fontSize: 13, color: colors.text2, lineHeight: 19, marginTop: 4 }} numberOfLines={3}>
          {card.description}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md, flexWrap: 'wrap' }}>
        <Button
          label={busy ? 'Waking…' : 'Open in Browser'}
          small
          variant="primary"
          disabled={busy}
          onPress={() => void runAction(onOpenInBrowser)}
          style={{ flex: 1.5 }}
        />
        <Button
          label="Restart"
          small
          disabled={busy}
          onPress={() => void runAction(onRestart)}
        />
        {card.status === 'running' ? (
          <Button
            label="Stop"
            small
            disabled={busy}
            onPress={() => void runAction(onStop)}
          />
        ) : null}
        <Button
          label="Logs"
          small
          disabled={busy}
          onPress={() => void runAction(onViewLogs)}
        />
      </View>
    </View>
  );
}

function InfoCardView({
  card,
  colors,
}: {
  card: Extract<NonNullable<Message['card']>, { type: 'info' }>;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  const [open, setOpen] = useState(false);
  const details = card.details ?? [];
  const rawLines = card.text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const isToolActivity = card.label === 'Tool activity';

  if (isToolActivity) {
    const stepItems = details.length ? details : rawLines;
    const summary = summarizeToolWork(rawLines, stepItems.length);
    return (
      <View style={[styles.infoCard, { backgroundColor: colors.soft }]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setOpen((current) => !current)}
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
        >
          <Text style={{ fontSize: 13, color: colors.text2, flex: 1 }} numberOfLines={1}>
            {summary}
          </Text>
          <Ionicons
            name={open ? 'chevron-down' : 'chevron-forward'}
            size={15}
            color={colors.muted}
          />
        </Pressable>
        {open
          ? stepItems.map((line, index) => (
              <Text
                key={`detail-${index}`}
                style={{ fontSize: 12, color: colors.muted, lineHeight: 18, marginTop: index === 0 ? 8 : 4 }}
              >
                {plainToolStep(line)}
              </Text>
            ))
          : null}
      </View>
    );
  }

  return (
    <View style={[styles.infoCard, { backgroundColor: colors.soft }]}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted }}>
        {card.label ?? 'Info'}
      </Text>
      <Text style={{ fontSize: 14, color: colors.text, lineHeight: 21, marginTop: 4 }}>
        {card.text}
      </Text>
      {card.chips?.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {card.chips.map((chip) => (
            <Chip key={chip} label={chip} />
          ))}
        </View>
      ) : null}
      {details.length ? (
        <>
          <Text
            onPress={() => setOpen((current) => !current)}
            style={{ fontSize: 12, fontWeight: '600', color: colors.accent, marginTop: 8 }}
          >
            {open ? 'Hide details' : `Show all ${details.length} steps`}
          </Text>
          {open
            ? details.map((line, index) => (
                <Text
                  key={`detail-${index}`}
                  style={{ fontSize: 12, color: colors.muted, lineHeight: 17, marginTop: 3 }}
                >
                  {line}
                </Text>
              ))
            : null}
        </>
      ) : null}
    </View>
  );
}

function ClipboardCardView({
  card,
  colors,
  onCopy,
  onDismiss,
}: {
  card: Extract<NonNullable<Message['card']>, { type: 'clipboard' }>;
  colors: ReturnType<typeof useTheme>['colors'];
  onCopy: () => void;
  onDismiss: () => void;
}) {
  const preview = card.text.length > 280 ? `${card.text.slice(0, 280)}…` : card.text;
  return (
    <View style={[styles.card, { backgroundColor: colors.soft }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.accent }}>
          Copy to clipboard?
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          {card.text.length} chars
        </Text>
      </View>
      <Text style={{ fontSize: 13, color: colors.text2, marginTop: 6, fontFamily: 'monospace' }} numberOfLines={6}>
        {preview}
      </Text>
      <Text style={{ fontSize: 14, color: colors.text2, lineHeight: 20, marginTop: 6 }}>
        {card.status === 'copied'
          ? 'Copied to the clipboard.'
          : card.status === 'dismissed'
            ? 'Dismissed — nothing was copied.'
            : 'The helper wants to copy this text to your clipboard.'}
      </Text>
      {card.status === 'suggested' ? (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          <Button label="Dismiss" small onPress={onDismiss} style={{ flex: 1 }} />
          <Button label="Copy" small variant="primary" onPress={onCopy} style={{ flex: 1.4 }} />
        </View>
      ) : null}
    </View>
  );
}

function MemoryCardView({
  card,
  agent,
  colors,
  onSave,
  onDismiss,
  onOpenFile,
}: {
  card: Extract<NonNullable<Message['card']>, { type: 'memory' }>;
  agent: Pick<import('../types').Agent, 'name' | 'portrait' | 'theme'>;
  colors: ReturnType<typeof useTheme>['colors'];
  onSave: () => void;
  onDismiss: () => void;
  onOpenFile: (fileId: string) => void;
}) {
  return (
    <View style={[styles.card, { backgroundColor: colors.soft }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.muted }}>
          {card.title ?? 'Memory'}
        </Text>
        <Text style={{ fontSize: 11, color: colors.muted }}>{card.fileName}</Text>
      </View>
      {card.agentPatch?.avatarSvg !== undefined ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
          <Avatar
            agent={{
              name: agent.name,
              portrait: card.agentPatch.avatarSvg === '' ? agent.portrait : undefined,
              theme: agent.theme,
              avatarSvg: card.agentPatch.avatarSvg === '' ? undefined : card.agentPatch.avatarSvg,
            }}
            size={44}
          />
          <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>
            {card.agentPatch.avatarSvg === '' ? 'Reset avatar to default' : 'Proposed avatar'}
          </Text>
        </View>
      ) : null}
      <View style={{ marginTop: 6 }}>
        <KeyValue colors={colors} rows={card.rows ?? []} />
      </View>
      {card.chips?.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {card.chips.map((chip) => (
            <Chip key={chip} label={chip} />
          ))}
        </View>
      ) : null}
      {card.status === 'suggested' ? (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          <Button label="Dismiss" small onPress={onDismiss} style={{ flex: 1 }} />
          <Button label="Save to files" small variant="primary" onPress={onSave} style={{ flex: 1.4 }} />
        </View>
      ) : card.status === 'saved' && card.fileId ? (
        <Button
          label="Open file"
          small
          icon="open-outline"
          onPress={() => onOpenFile(card.fileId!)}
          style={{ marginTop: space.md }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
  },
  daySep: { fontSize: 11, textAlign: 'center', marginBottom: space.sm, letterSpacing: 0.4 },
  card: { borderRadius: radius, padding: space.md, marginVertical: 8, alignSelf: 'stretch' },
  infoCard: { borderRadius: radius, padding: space.md, marginVertical: 8, alignSelf: 'stretch' },
  toolCard: { borderRadius: radius, padding: space.md, marginVertical: 8 },
  summary: { borderRadius: radius, padding: space.md, marginVertical: 8, borderWidth: StyleSheet.hairlineWidth },
  quick: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  attachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    paddingHorizontal: space.sm,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 110,
    borderRadius: 19,
    paddingHorizontal: 13,
    paddingTop: 9,
    paddingBottom: 9,
    fontSize: 15,
  },
});

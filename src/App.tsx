import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowUp,
  Brain,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Lightbulb,
  Link2,
  LogOut,
  Menu,
  MessageCircle,
  Mic,
  MoreHorizontal,
  PanelRight,
  Plus,
  PlusSquare,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ApprovalRequest,
  ChatMessage,
  ChatThread,
  CompanionActivity,
  GeneratedImageAsset,
  GeneratedVideoReel,
  GroundingSource,
  LinkTechnicalProbe,
  MediaAspectRatio,
  WorkspaceArtifact,
  WorkspaceSnapshot,
} from './types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { AuthScreen } from './components/AuthScreen';
import { BabyLionAvatar } from './components/AchieverCompanion';
import { CompanionPanel, type RightPanelTab } from './components/CompanionPanel';
import { GeneratedImageCard, MotionVideoPlayer } from './components/MediaStudioCard';
import { MarkdownView } from './components/MarkdownView';
import { apiFetch, clearLocalSession, downloadAuthenticatedFile } from './utils/apiClient';
import { getHostnameLabel, sanitizeExternalUrl } from './utils/safeUrl';

type ComposerMode = 'chat' | 'image' | 'video';

const STORAGE_KEYS = {
  threads: 'achievers_ai_threads_v4',
  seenReports: 'achievers_ai_seen_reports_v4',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function createInitialThreads(): ChatThread[] {
  const now = Date.now();
  return [
    {
      id: 'main_chat',
      title: 'Main chat',
      isMain: true,
      messages: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function parseNameFromIdentity(identityMd?: string): string {
  if (!identityMd) return 'Leo';
  const match = identityMd.match(/^-\s*Name:\s*(.+)$/im);
  return match?.[1]?.trim() || 'Leo';
}

function updateNameInIdentity(identityMd: string, nextName: string): string {
  if (/^-\s*Name:\s*.+$/im.test(identityMd)) {
    return identityMd.replace(/^-\s*Name:\s*.+$/im, `- Name: ${nextName}`);
  }
  return `# Identity\n\n- Name: ${nextName}\n\n${identityMd}`;
}

function detectFirstUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"')\]}]+/i);
  return match ? match[0].replace(/[.,;:!?]+$/, '') : null;
}

function detectImplicitMediaIntent(text: string): ComposerMode {
  const lower = text.trim().toLowerCase();
  if (/^(create|generate|make|render|produce)\s+(a|an|me\s+a)?\s*(short\s+|animated\s+|promo\s+|motion\s+)?video\b/.test(lower)) {
    return 'video';
  }
  if (/^(create|generate|make|design|draw|illustrate)\s+(a|an|me\s+a)?\s*(image|picture|graphic|poster|logo|thumbnail|banner|illustration|artwork|visual)\b/.test(lower)) {
    return 'image';
  }
  return 'chat';
}

function detectClientMood(text: string, hasUrl: boolean, mode: ComposerMode): CompanionActivity['mood'] {
  if (mode === 'image' || mode === 'video') return 'creating';
  if (hasUrl) return 'checking_link';
  const lower = text.toLowerCase();
  if (/\b(scout|find clients|find leads|prospects|potential clients|outreach|cold email)\b/.test(lower)) {
    return 'scouting';
  }
  if (/\b(write|post|thread|script|copy|caption|blog|landing page|content|artifact)\b/.test(lower)) {
    return 'creating';
  }
  return 'thinking';
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `id_${Date.now()}`;
}

export default function App() {
  // Authentication state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [localGuestMode, setLocalGuestMode] = useState(false);

  // Workspace & threads
  const [threads, setThreads] = useState<ChatThread[]>(() => {
    const saved = readStorage<ChatThread[]>(STORAGE_KEYS.threads, []);
    if (saved.length === 0 || !saved.some((t) => t.isMain)) {
      return createInitialThreads();
    }
    return saved;
  });

  const [activeThreadId, setActiveThreadId] = useState<string>('main_chat');
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [decidingApprovalId, setDecidingApprovalId] = useState<string | null>(null);

  // UI & layout state
  const [searchQuery, setSearchQuery] = useState('');
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightPanelTab>('tasks');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Composer, Voice & Media Studio state
  const [input, setInput] = useState('');
  const [composerMode, setComposerMode] = useState<ComposerMode>('chat');
  const [imageRatio, setImageRatio] = useState<MediaAspectRatio>('1:1');
  const [videoRatio, setVideoRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [reasoningMode, setReasoningMode] = useState<'balanced' | 'max'>('balanced');
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingProbes, setStreamingProbes] = useState<LinkTechnicalProbe[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Microphone recording & TTS playback state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  const [activity, setActivity] = useState<CompanionActivity>({
    mood: 'idle',
    headline: 'Ready when you are',
    detail: 'Speak, type, paste a link, or create images & videos.',
    updatedAt: Date.now(),
  });

  const seenReportIdsRef = useRef<Set<string>>(
    new Set(readStorage<string[]>(STORAGE_KEYS.seenReports, []))
  );
  const workspaceHydratedRef = useRef(false);
  const lastSavedWorkspaceHashRef = useRef('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const companionName = useMemo(
    () => parseNameFromIdentity(snapshot?.files.identityMd),
    [snapshot?.files.identityMd]
  );

  const approvalById = useMemo(() => {
    const map = new Map<string, ApprovalRequest>();
    for (const a of snapshot?.approvals ?? []) {
      map.set(a.id, a);
    }
    return map;
  }, [snapshot?.approvals]);

  // Listen to Firebase Auth session
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      if (nextUser) {
        clearLocalSession();
      }
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Sync user profile & cloud chat threads once authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    async function bootstrapUserCloud(currentUser: User) {
      const uid = currentUser.uid;
      const profilePath = `users/${uid}`;
      const privatePath = `users/${uid}/private/info`;
      const threadsPath = `users/${uid}/threads`;

      try {
        const profileRef = doc(db, 'users', uid);
        const profileSnap = await getDoc(profileRef);
        const rawName = (
          currentUser.displayName ||
          currentUser.email?.split('@')[0] ||
          'Achiever'
        ).trim();
        const safeName = (rawName || 'Achiever').slice(0, 80);
        const safePhoto = (currentUser.photoURL || '').trim().slice(0, 512);

        if (!profileSnap.exists()) {
          await setDoc(profileRef, {
            uid,
            displayName: safeName,
            ...(safePhoto ? { photoURL: safePhoto } : {}),
            companionName: 'Leo',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const safeEmail = (currentUser.email || '').trim().slice(0, 254);
        if (safeEmail.length >= 3) {
          const privateRef = doc(db, 'users', uid, 'private', 'info');
          const privateSnap = await getDoc(privateRef);
          if (!privateSnap.exists()) {
            await setDoc(privateRef, {
              uid,
              email: safeEmail,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        console.warn('[Achievers Ai] Profile bootstrap skipped:', err);
        try {
          handleFirestoreError(err, OperationType.WRITE, profilePath);
        } catch {
          // Non-fatal so user can keep working if Firestore rules or verification are pending
        }
      }

      // Ensure Main chat thread exists and hydrate threads (no composite index required)
      try {
        const mainRef = doc(db, 'users', uid, 'threads', 'main_chat');
        const mainSnap = await getDoc(mainRef);
        if (!mainSnap.exists()) {
          await setDoc(mainRef, {
            uid,
            title: 'Main chat',
            isMain: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const threadsQuery = query(
          collection(db, 'users', uid, 'threads'),
          where('uid', '==', uid)
        );
        const threadsSnap = await getDocs(threadsQuery);
        if (cancelled) return;

        if (!threadsSnap.empty) {
          const sortedDocs = threadsSnap.docs
            .slice()
            .sort((a, b) => {
              const aMs = a.data().updatedAt?.toMillis?.() || 0;
              const bMs = b.data().updatedAt?.toMillis?.() || 0;
              return bMs - aMs;
            })
            .slice(0, 20);

          const loaded: ChatThread[] = [];
          for (const tDoc of sortedDocs) {
            const d = tDoc.data();
            const msgsSnap = await getDocs(
              query(
                collection(db, 'users', uid, 'threads', tDoc.id, 'messages'),
                where('uid', '==', uid)
              )
            );
            const msgs: ChatMessage[] = msgsSnap.docs
              .map((mDoc) => {
                const md = mDoc.data();
                return {
                  id: mDoc.id,
                  role: (md.role === 'user' ? 'user' : 'assistant') as ChatMessage['role'],
                  content: String(md.content || ''),
                  createdAt: md.createdAt?.toMillis?.() || Date.now(),
                };
              })
              .sort((a, b) => a.createdAt - b.createdAt);

            loaded.push({
              id: tDoc.id,
              title: String(d.title || 'Chat'),
              isMain: Boolean(d.isMain),
              messages: msgs,
              createdAt: d.createdAt?.toMillis?.() || Date.now(),
              updatedAt: d.updatedAt?.toMillis?.() || Date.now(),
            });
          }
          if (!cancelled && loaded.length > 0) {
            const hasMain = loaded.some((t) => t.isMain);
            const sorted = hasMain
              ? [loaded.find((t) => t.isMain)!, ...loaded.filter((t) => !t.isMain)]
              : [...createInitialThreads(), ...loaded];
            setThreads(sorted);
            setActiveThreadId(sorted[0].id);
          }
        }
      } catch (err) {
        console.warn('[Achievers Ai] Cloud thread load note:', err);
        try {
          handleFirestoreError(err, OperationType.LIST, `${threadsPath} (${privatePath})`);
        } catch {
          // Keep local thread state working seamlessly
        }
      }

      // Hydrate serverless workspace (Persona files, Memory, Goals, Schedules) from Firestore
      try {
        const wsRef = doc(db, 'users', uid, 'workspace', 'state');
        const wsSnap = await getDoc(wsRef);
        if (!cancelled && wsSnap.exists()) {
          const data = wsSnap.data();
          const parseSafeArray = <T,>(raw: unknown): T[] => {
            if (typeof raw !== 'string') return [];
            try {
              const parsed = JSON.parse(raw);
              return Array.isArray(parsed) ? (parsed as T[]) : [];
            } catch {
              return [];
            }
          };
          const hydrateRes = await apiFetch('/api/workspace/hydrate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              identityMd: typeof data.identityMd === 'string' ? data.identityMd : undefined,
              soulMd: typeof data.soulMd === 'string' ? data.soulMd : undefined,
              userMd: typeof data.userMd === 'string' ? data.userMd : undefined,
              memory: parseSafeArray(data.memoryJson),
              goals: parseSafeArray(data.goalsJson),
              schedules: parseSafeArray(data.schedulesJson),
            }),
          });
          if (!cancelled && hydrateRes.ok) {
            const hydrated = (await hydrateRes.json()) as { snapshot?: WorkspaceSnapshot };
            if (hydrated.snapshot) {
              setSnapshot(hydrated.snapshot);
            }
          }
        }
      } catch (err) {
        console.warn('[Achievers Ai] Workspace cloud hydrate skipped:', err);
      } finally {
        if (!cancelled) {
          workspaceHydratedRef.current = true;
        }
      }
    }

    workspaceHydratedRef.current = false;
    lastSavedWorkspaceHashRef.current = '';
    bootstrapUserCloud(user);
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Persist user's workspace state (Persona, Memory, Goals, Schedules) to Firestore for serverless/cross-device continuity
  useEffect(() => {
    if (!authReady || !user || !snapshot || !workspaceHydratedRef.current) return;

    const uid = user.uid;
    const identityMd = (snapshot.files.identityMd || '').slice(0, 12_000);
    const soulMd = (snapshot.files.soulMd || '').slice(0, 12_000);
    const userMd = (snapshot.files.userMd || '').slice(0, 12_000);
    const memoryMd = (snapshot.files.memoryMd || '').slice(0, 40_000);

    const boundedJson = (arr: unknown[], maxBytes: number): string => {
      let slice = arr;
      let serialized = JSON.stringify(slice);
      while (serialized.length > maxBytes && slice.length > 0) {
        slice = slice.slice(0, Math.floor(slice.length * 0.75));
        serialized = JSON.stringify(slice);
      }
      return serialized.length <= maxBytes ? serialized : '[]';
    };

    const memoryJson = boundedJson(snapshot.memory, 180_000);
    const goalsJson = boundedJson(snapshot.goals, 60_000);
    const schedulesJson = boundedJson(snapshot.schedules, 60_000);

    const signature = `${identityMd.length}|${soulMd.length}|${userMd.length}|${memoryJson}|${goalsJson}|${schedulesJson}`;
    if (signature === lastSavedWorkspaceHashRef.current) return;

    const timer = window.setTimeout(async () => {
      try {
        const wsRef = doc(db, 'users', uid, 'workspace', 'state');
        const existing = await getDoc(wsRef);
        const payload = {
          identityMd,
          soulMd,
          userMd,
          memoryMd,
          memoryJson,
          goalsJson,
          schedulesJson,
          updatedAt: serverTimestamp(),
        };
        if (!existing.exists()) {
          await setDoc(wsRef, {
            uid,
            ...payload,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(wsRef, payload);
        }
        lastSavedWorkspaceHashRef.current = signature;
      } catch {
        // Non-blocking cloud backup
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [authReady, user, snapshot]);

  // Persist lightweight thread mirror locally (strip large SVG strings to avoid quota issues)
  useEffect(() => {
    try {
      const compact = threads.slice(0, 25).map((t) => ({
        ...t,
        messages: t.messages.slice(-40).map((m) => ({
          ...m,
          generatedImage: undefined,
          generatedVideo: undefined,
        })),
      }));
      window.localStorage.setItem(STORAGE_KEYS.threads, JSON.stringify(compact));
    } catch {
      // ignore quota errors
    }
  }, [threads]);

  // Cloud write helpers (matching hardened Firestore rules)
  const syncThreadToCloud = useCallback(
    async (thread: ChatThread, isNew: boolean) => {
      if (!user) return;
      const tid = sanitizeDocId(thread.id);
      const ref = doc(db, 'users', user.uid, 'threads', tid);
      try {
        if (isNew) {
          await setDoc(ref, {
            uid: user.uid,
            title: thread.title.slice(0, 120) || 'Chat',
            isMain: Boolean(thread.isMain),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existing = await getDoc(ref);
          if (!existing.exists()) {
            await setDoc(ref, {
              uid: user.uid,
              title: thread.title.slice(0, 120) || 'Chat',
              isMain: Boolean(thread.isMain),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              title: thread.title.slice(0, 120) || 'Chat',
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch {
        // Non-blocking sync
      }
    },
    [user]
  );

  const syncMessageToCloud = useCallback(
    async (threadId: string, msg: ChatMessage) => {
      if (!user) return;
      const tid = sanitizeDocId(threadId);
      const mid = sanitizeDocId(msg.id);
      const trimmed = msg.content.trim().slice(0, 20000);
      if (!trimmed) return;
      try {
        await setDoc(doc(db, 'users', user.uid, 'threads', tid, 'messages', mid), {
          uid: user.uid,
          threadId: tid,
          role: msg.role,
          content: trimmed,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking sync
      }
    },
    [user]
  );

  // Merge new proactive background reports into Main chat cleanly
  const syncProactiveReportsIntoMainChat = useCallback((ws: WorkspaceSnapshot) => {
    const unseen = ws.proactiveReports.filter((r) => !seenReportIdsRef.current.has(r.id));
    if (unseen.length === 0) return;

    for (const r of unseen) {
      seenReportIdsRef.current.add(r.id);
    }
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.seenReports,
        JSON.stringify(Array.from(seenReportIdsRef.current).slice(-60))
      );
    } catch {
      // ignore
    }

    const incomingMessages: ChatMessage[] = unseen
      .slice()
      .reverse()
      .map((r) => ({
        id: `proactive_${r.id}`,
        role: 'assistant',
        content: r.content,
        createdAt: r.createdAt,
        artifact: r.artifact,
        isProactiveReport: true,
      }));

    setThreads((prev) =>
      prev.map((t) =>
        t.isMain
          ? {
              ...t,
              messages: [...t.messages, ...incomingMessages],
              updatedAt: Date.now(),
            }
          : t
      )
    );
  }, []);

  const fetchWorkspace = useCallback(async () => {
    try {
      const res = await apiFetch('/api/workspace');
      if (!res.ok) return;
      const ws = (await res.json()) as WorkspaceSnapshot;
      setSnapshot(ws);
      syncProactiveReportsIntoMainChat(ws);
    } catch {
      // ignore transient poll errors
    }
  }, [syncProactiveReportsIntoMainChat]);

  useEffect(() => {
    if (!user && !localGuestMode) return;
    fetchWorkspace();
    const timer = window.setInterval(fetchWorkspace, 25_000);
    return () => window.clearInterval(timer);
  }, [fetchWorkspace, user, localGuestMode]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      activeAudioRef.current?.pause();
    };
  }, []);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || threads[0],
    [threads, activeThreadId]
  );

  const mainThread = useMemo(() => threads.find((t) => t.isMain) || threads[0], [threads]);

  const sideThreads = useMemo(() => {
    const list = threads
      .filter((t) => !t.isMain)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [threads, searchQuery]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThread?.messages.length, streamingText, isLoading]);

  async function handleRenameCompanion(nextName: string) {
    const currentMd = snapshot?.files.identityMd || `# Identity\n\n- Name: ${nextName}\n`;
    const updatedMd = updateNameInIdentity(currentMd, nextName);
    try {
      const res = await apiFetch('/api/workspace/files/identityMd', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: updatedMd }),
      });
      if (res.ok) {
        const data = await res.json();
        setSnapshot((prev) => (prev ? { ...prev, files: data.files } : prev));
      }
      if (user) {
        await updateDoc(doc(db, 'users', user.uid), {
          companionName: nextName.slice(0, 32),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    } catch {
      // ignore
    }
  }

  async function handleRunJobNow(jobId: string, jobTitle: string) {
    if (runningJobId) return;
    setRunningJobId(jobId);
    setActivity({
      mood: 'creating',
      headline: `Running "${jobTitle}"`,
      detail: `${companionName} is executing your scheduled task on PC.`,
      updatedAt: Date.now(),
    });
    try {
      const res = await apiFetch(`/api/schedules/${encodeURIComponent(jobId)}/run`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scheduled run failed.');

      await fetchWorkspace();
      setActiveThreadId(mainThread.id);
      setActivity({
        mood: 'celebrating',
        headline: `Finished "${jobTitle}"`,
        detail: 'Handoff report delivered to Main chat.',
        updatedAt: Date.now(),
      });
      window.setTimeout(() => {
        setActivity((prev) =>
          prev.mood === 'celebrating'
            ? {
                mood: 'idle',
                headline: 'Ready when you are',
                detail: 'Speak, type, paste a link, or create images & videos.',
                updatedAt: Date.now(),
              }
            : prev
        );
      }, 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scheduled task failed.');
      setActivity({
        mood: 'error',
        headline: 'Scheduled run failed',
        detail: err instanceof Error ? err.message : 'Could not run task.',
        updatedAt: Date.now(),
      });
    } finally {
      setRunningJobId(null);
    }
  }

  async function handleApprovalDecision(approvalId: string, decision: 'approved' | 'declined') {
    if (decidingApprovalId) return;
    setDecidingApprovalId(approvalId);
    try {
      const res = await apiFetch(`/api/approvals/${encodeURIComponent(approvalId)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not record decision.');
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      } else {
        await fetchWorkspace();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process approval.');
    } finally {
      setDecidingApprovalId(null);
    }
  }

  // ---- MICROPHONE VOICE RECORDING -> GEMINI TRANSCRIBE ----
  async function startVoiceRecording() {
    if (isRecording || isTranscribing || isLoading) return;
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is not supported in this browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const supportedMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);
      const actualMime = recorder.mimeType || supportedMime || 'audio/webm';
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        setIsRecording(false);
        setRecordSeconds(0);

        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        if (chunks.length === 0) {
          setActivity({
            mood: 'idle',
            headline: 'Ready when you are',
            detail: 'Speak, type, paste a link, or create images & videos.',
            updatedAt: Date.now(),
          });
          return;
        }

        const blob = new Blob(chunks, { type: actualMime });
        if (blob.size < 200) {
          setError('Voice recording was too short. Hold or speak for at least 1 second.');
          return;
        }

        setIsTranscribing(true);
        setActivity({
          mood: 'thinking',
          headline: 'Transcribing your voice...',
          detail: `${companionName} is converting your speech into text.`,
          updatedAt: Date.now(),
        });

        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const result = String(reader.result || '');
              const idx = result.indexOf(',');
              resolve(idx >= 0 ? result.slice(idx + 1) : result);
            };
            reader.onerror = () => reject(new Error('Could not read audio clip.'));
            reader.readAsDataURL(blob);
          });

          const res = await apiFetch('/api/voice/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType: actualMime }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Voice transcription failed.');

          const transcript = String(data.transcript || '').trim();
          if (transcript) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
            window.setTimeout(() => composerRef.current?.focus(), 50);
          }
          setActivity({
            mood: 'idle',
            headline: 'Voice captured',
            detail: 'Review or press Enter to send.',
            updatedAt: Date.now(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not transcribe voice.';
          setError(msg);
          setActivity({
            mood: 'error',
            headline: 'Voice transcription failed',
            detail: msg,
            updatedAt: Date.now(),
          });
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
      setActivity({
        mood: 'listening',
        headline: 'Listening to you...',
        detail: 'Speak naturally, then tap stop to transcribe.',
        updatedAt: Date.now(),
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Please allow microphone access in your browser.'
          : err instanceof Error
          ? err.message
          : 'Could not access microphone.';
      setError(msg);
    }
  }

  function stopVoiceRecording(discard = false) {
    if (discard) {
      audioChunksRef.current = [];
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  }

  // ---- LEO TEXT-TO-SPEECH READ-ALOUD ----
  async function handleSpeakMessage(msgId: string, content: string) {
    if (speakingMsgId === msgId) {
      activeAudioRef.current?.pause();
      activeAudioRef.current = null;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setSpeakingMsgId(null);
      return;
    }

    activeAudioRef.current?.pause();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(msgId);
    try {
      const res = await apiFetch('/api/voice/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: content }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate voice playback.');

      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      activeAudioRef.current = audio;
      audio.onended = () => setSpeakingMsgId(null);
      audio.onerror = () => setSpeakingMsgId(null);
      await audio.play();
    } catch {
      // Fallback to native browser speech synthesis so Read Aloud works even on restricted free keys
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const cleanText = content
          .replace(/```[\s\S]*?```/g, ' ')
          .replace(/[#*_`>~[\]()]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 1200);
        if (cleanText) {
          const utter = new SpeechSynthesisUtterance(cleanText);
          utter.onend = () => setSpeakingMsgId(null);
          utter.onerror = () => setSpeakingMsgId(null);
          window.speechSynthesis.speak(utter);
          return;
        }
      }
      setSpeakingMsgId(null);
      setError('Voice playback is temporarily unavailable.');
    }
  }

  function createSideChat(initialFocus = true) {
    const now = Date.now();
    const newThread: ChatThread = {
      id: `chat_${now}`,
      title: 'New chat',
      isMain: false,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    setThreads((prev) => [prev[0], newThread, ...prev.slice(1)]);
    setActiveThreadId(newThread.id);
    setMobileSidebarOpen(false);
    setError(null);
    syncThreadToCloud(newThread, true);
    if (initialFocus) {
      window.setTimeout(() => composerRef.current?.focus(), 60);
    }
  }

  function deleteThread(id: string) {
    setThreads((prev) => prev.filter((t) => t.id !== id));
    if (activeThreadId === id) {
      setActiveThreadId('main_chat');
    }
    if (user) {
      deleteDoc(doc(db, 'users', user.uid, 'threads', sanitizeDocId(id))).catch(() => undefined);
    }
  }

  function clearActiveThread() {
    setThreads((prev) =>
      prev.map((t) => (t.id === activeThread.id ? { ...t, messages: [], updatedAt: Date.now() } : t))
    );
    setError(null);
    setHistoryMenuOpen(false);
  }

  // ---- UNIFIED SEND (CHAT + IMAGE CREATION + VIDEO CREATION) ----
  async function sendMessage(overrideText?: string, overrideMode?: ComposerMode) {
    const content = (overrideText ?? input).trim();
    if (!content || isLoading || !activeThread) return;

    const effectiveMode: ComposerMode =
      overrideMode ??
      (composerMode !== 'chat' ? composerMode : detectImplicitMediaIntent(content));

    const targetThreadId = activeThread.id;
    const userMessage: ChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      content,
      createdAt: Date.now(),
    };

    const existingMessages = activeThread.messages;
    const nextMessages = [...existingMessages, userMessage];

    const autoTitle =
      !activeThread.isMain && existingMessages.length === 0
        ? content.slice(0, 42).trim() + (content.length > 42 ? '...' : '')
        : activeThread.title;

    const updatedThread: ChatThread = {
      ...activeThread,
      title: autoTitle,
      messages: nextMessages,
      updatedAt: Date.now(),
    };

    setThreads((prev) => prev.map((t) => (t.id === targetThreadId ? updatedThread : t)));
    syncThreadToCloud(updatedThread, false);
    syncMessageToCloud(targetThreadId, userMessage);

    setInput('');
    setPlusMenuOpen(false);
    setError(null);
    setStreamingText('');
    setStreamingProbes([]);
    setIsLoading(true);

    const detectedUrl = detectFirstUrl(content);
    const mood = detectClientMood(content, Boolean(detectedUrl), effectiveMode);
    const workingHeadline =
      effectiveMode === 'image'
        ? `Designing ${imageRatio} visual`
        : effectiveMode === 'video'
        ? `Directing ${videoRatio} motion video`
        : mood === 'checking_link' && detectedUrl
        ? `Checking ${getHostnameLabel(detectedUrl)}`
        : mood === 'scouting'
        ? 'Scouting clients & saving to memory'
        : mood === 'creating'
        ? 'Drafting your deliverable'
        : 'Typing your answer';

    setActivity({
      mood,
      headline: workingHeadline,
      detail: `${companionName} is at his PC working on your request.`,
      updatedAt: Date.now(),
    });

    try {
      // ---- IMAGE GENERATION ROUTE ----
      if (effectiveMode === 'image') {
        const res = await apiFetch('/api/media/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: content, aspectRatio: imageRatio }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not generate image.');
        const image = data.image as GeneratedImageAsset;

        const assistantMessage: ChatMessage = {
          id: `msg_${Date.now()}_a`,
          role: 'assistant',
          content: image.caption,
          createdAt: Date.now(),
          generatedImage: image,
        };

        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetThreadId
              ? { ...t, messages: [...nextMessages, assistantMessage], updatedAt: Date.now() }
              : t
          )
        );
        syncMessageToCloud(targetThreadId, assistantMessage);
        setComposerMode('chat');
        setActivity({
          mood: 'celebrating',
          headline: `Created "${image.title}"`,
          detail: 'Ready to download as PNG or SVG.',
          updatedAt: Date.now(),
        });
        window.setTimeout(() => {
          setActivity((prev) =>
            prev.mood === 'celebrating'
              ? {
                  mood: 'idle',
                  headline: 'Ready when you are',
                  detail: 'Speak, type, paste a link, or create images & videos.',
                  updatedAt: Date.now(),
                }
              : prev
          );
        }, 2200);
        return;
      }

      // ---- VIDEO GENERATION ROUTE ----
      if (effectiveMode === 'video') {
        const res = await apiFetch('/api/media/video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: content, aspectRatio: videoRatio }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not generate video.');
        const video = data.video as GeneratedVideoReel;

        const assistantMessage: ChatMessage = {
          id: `msg_${Date.now()}_a`,
          role: 'assistant',
          content: video.caption,
          createdAt: Date.now(),
          generatedVideo: video,
        };

        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetThreadId
              ? { ...t, messages: [...nextMessages, assistantMessage], updatedAt: Date.now() }
              : t
          )
        );
        syncMessageToCloud(targetThreadId, assistantMessage);
        setComposerMode('chat');
        setActivity({
          mood: 'celebrating',
          headline: `Directed "${video.title}"`,
          detail: 'Playing live — export as WebM anytime.',
          updatedAt: Date.now(),
        });
        window.setTimeout(() => {
          setActivity((prev) =>
            prev.mood === 'celebrating'
              ? {
                  mood: 'idle',
                  headline: 'Ready when you are',
                  detail: 'Speak, type, paste a link, or create images & videos.',
                  updatedAt: Date.now(),
                }
              : prev
          );
        }, 2200);
        return;
      }

      // ---- STANDARD STREAMING AGENT CHAT ----
      const response = await apiFetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
          reasoningMode,
          enableWebSearch: true,
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({ error: 'Request failed.' }));
        throw new Error(errBody.error || 'Could not process your message.');
      }

      if (!response.body) {
        throw new Error('Streaming unavailable.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let sources: GroundingSource[] = [];
      let probes: LinkTechnicalProbe[] = [];
      let savedMemoryCount = 0;
      let artifact: WorkspaceArtifact | undefined;
      let approval: ApprovalRequest | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const jsonStr = trimmed.slice(5).trim();
          if (!jsonStr) continue;

          try {
            const payload = JSON.parse(jsonStr) as {
              type: 'delta' | 'probes' | 'done' | 'error';
              text?: string;
              sources?: GroundingSource[];
              probes?: LinkTechnicalProbe[];
              savedMemoryCount?: number;
              artifact?: WorkspaceArtifact;
              approval?: ApprovalRequest;
              snapshot?: WorkspaceSnapshot;
              error?: string;
            };

            if (payload.type === 'probes' && Array.isArray(payload.probes)) {
              probes = payload.probes;
              setStreamingProbes(payload.probes);
            } else if (payload.type === 'delta' && payload.text) {
              accumulated += payload.text;
              setStreamingText(accumulated);
            } else if (payload.type === 'done') {
              sources = Array.isArray(payload.sources) ? payload.sources : [];
              if (Array.isArray(payload.probes)) probes = payload.probes;
              if (typeof payload.savedMemoryCount === 'number') {
                savedMemoryCount = payload.savedMemoryCount;
              }
              if (payload.artifact) artifact = payload.artifact;
              if (payload.approval) approval = payload.approval;
              if (payload.snapshot) setSnapshot(payload.snapshot);
            } else if (payload.type === 'error') {
              throw new Error(payload.error || 'Stream error.');
            }
          } catch (parseErr) {
            if (parseErr instanceof Error && !jsonStr.startsWith('{')) continue;
            if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
              throw parseErr;
            }
          }
        }
      }

      const assistantMessage: ChatMessage = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        content: accumulated.trim() || 'Done.',
        createdAt: Date.now(),
        sources,
        inspectedProbes: probes.length > 0 ? probes : undefined,
        savedMemoryCount: savedMemoryCount > 0 ? savedMemoryCount : undefined,
        artifact,
        approvalId: approval?.id,
      };

      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetThreadId
            ? { ...t, messages: [...nextMessages, assistantMessage], updatedAt: Date.now() }
            : t
        )
      );
      syncMessageToCloud(targetThreadId, assistantMessage);

      setStreamingText('');
      setStreamingProbes([]);

      setActivity({
        mood: 'celebrating',
        headline: approval
          ? 'Waiting for your approval'
          : savedMemoryCount > 0
          ? `Saved ${savedMemoryCount} to Memory`
          : artifact
          ? `Saved ${artifact.filename}`
          : 'Finished!',
        detail: 'Ready for your next request.',
        updatedAt: Date.now(),
      });

      window.setTimeout(() => {
        setActivity((prev) =>
          prev.mood === 'celebrating'
            ? {
                mood: 'idle',
                headline: 'Ready when you are',
                detail: 'Speak, type, paste a link, or create images & videos.',
                updatedAt: Date.now(),
              }
            : prev
        );
      }, 2200);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong.';
      setError(message);
      setStreamingText('');
      setStreamingProbes([]);
      setActivity({
        mood: 'error',
        headline: 'Could not complete request',
        detail: message,
        updatedAt: Date.now(),
      });
    } finally {
      setIsLoading(false);
    }
  }

  function handleCopy(id: string, text: string) {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  function prefillComposer(text: string, mode: ComposerMode = 'chat') {
    setComposerMode(mode);
    setInput(text);
    setPlusMenuOpen(false);
    window.setTimeout(() => composerRef.current?.focus(), 40);
  }

  // Loading auth state
  if (!authReady) {
    return (
      <div className="min-h-screen w-full bg-white flex flex-col items-center justify-center gap-3">
        <div className="w-16 h-16 rounded-full overflow-hidden border border-[#EAECEF] bg-[#FFFDF7]">
          <BabyLionAvatar mood="thinking" />
        </div>
        <span className="text-xs font-medium text-[#6B7280]">Loading Achievers Ai...</span>
      </div>
    );
  }

  // Sign Up & Log In Gateway
  if (!user && !localGuestMode) {
    return <AuthScreen onContinueLocal={() => setLocalGuestMode(true)} />;
  }

  const userInitial = (user?.displayName || user?.email || 'A').charAt(0).toUpperCase();
  const formatTimer = (secs: number) =>
    `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  const chatListSidebarContent = (
    <div className="flex flex-col h-full">
      {/* Top Search Pill + Options */}
      <div className="p-3 flex items-center gap-2 shrink-0">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#E5E7EB] rounded-full text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#9CA3AF]"
          />
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setHistoryMenuOpen((v) => !v)}
            aria-label="Chat options"
            className="p-1.5 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-full transition-colors cursor-pointer"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {historyMenuOpen && (
            <div className="absolute right-0 mt-1 w-44 bg-white border border-[#E5E7EB] rounded-xl shadow-lg py-1 z-30">
              <button
                type="button"
                onClick={clearActiveThread}
                className="w-full text-left px-3 py-2 text-xs text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
              >
                Clear current chat
              </button>
              <button
                type="button"
                onClick={() => {
                  setRightPanelOpen(true);
                  setRightTab('memory');
                  setHistoryMenuOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
              >
                Open Curated Memory
              </button>
              <button
                type="button"
                onClick={() => {
                  setRightPanelOpen(true);
                  setRightTab('files');
                  setHistoryMenuOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
              >
                Edit Persona & Vault
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main chat + Side chats */}
      <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-4">
        <div>
          <button
            type="button"
            onClick={() => {
              setActiveThreadId(mainThread.id);
              setMobileSidebarOpen(false);
            }}
            className={`w-full text-left px-3 py-2 rounded-xl text-sm transition-colors cursor-pointer ${
              activeThread?.id === mainThread.id
                ? 'bg-[#F3F4F6] text-[#111827] font-semibold'
                : 'text-[#1F2937] hover:bg-[#F9FAFB] font-medium'
            }`}
          >
            Main chat
          </button>
        </div>

        <div>
          <div className="px-3 mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-[#6B7280]">Side chats</span>
            <button
              type="button"
              onClick={() => createSideChat(true)}
              title="New side chat"
              aria-label="Start new side chat"
              className="w-6 h-6 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {sideThreads.length === 0 ? (
            <p className="px-3 py-2 text-xs text-[#9CA3AF]">
              {searchQuery ? 'No matching chats' : 'Click + to start a side chat'}
            </p>
          ) : (
            <div className="space-y-0.5">
              {sideThreads.map((thread) => {
                const isSelected = activeThread?.id === thread.id;
                return (
                  <div
                    key={thread.id}
                    className={`group flex items-center justify-between gap-1 px-3 py-2 rounded-xl transition-colors ${
                      isSelected ? 'bg-[#F3F4F6]' : 'hover:bg-[#F9FAFB]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveThreadId(thread.id);
                        setMobileSidebarOpen(false);
                      }}
                      className={`flex-1 min-w-0 text-left text-sm truncate cursor-pointer ${
                        isSelected ? 'text-[#111827] font-medium' : 'text-[#374151]'
                      }`}
                    >
                      {thread.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteThread(thread.id)}
                      aria-label={`Delete ${thread.title}`}
                      className="opacity-0 group-hover:opacity-100 p-1 text-[#9CA3AF] hover:text-red-600 transition-opacity cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Signed-in / Local Account Footer */}
      <div className="px-3 py-3 border-t border-[#F3F4F6] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Account'}
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-full object-cover border border-[#EAECEF] shrink-0"
            />
          ) : (
            <div className="w-7 h-7 rounded-full bg-[#111827] text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {userInitial}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#111827] truncate">
              {user ? user.displayName || 'Achievers Member' : 'Local workspace'}
            </div>
            <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
              {snapshot?.memory.length ?? 0} in memory
            </div>
          </div>
        </div>
        {user ? (
          <button
            type="button"
            onClick={() => {
              clearLocalSession();
              setSnapshot(null);
              signOut(auth);
            }}
            title="Sign out"
            aria-label="Sign out"
            className="p-1.5 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-full transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setLocalGuestMode(false)}
            className="px-2.5 py-1 text-[11px] font-medium text-[#111827] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-full transition-colors shrink-0 cursor-pointer"
          >
            Sign in
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-screen w-full flex overflow-hidden bg-white text-[#111827]">
      {/* COLUMN 1: Muse-Style Far-Left Slim Icon Rail (56px) */}
      <nav
        aria-label="Quick navigation"
        className="hidden md:flex flex-col items-center justify-between w-14 shrink-0 bg-white border-r border-[#EFEFEF] py-4"
      >
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => setActiveThreadId('main_chat')}
            title="Main chat"
            aria-label="Main chat"
            className="w-10 h-10 rounded-full bg-[#F3F4F6] text-[#111827] flex items-center justify-center transition-colors cursor-pointer"
          >
            <MessageCircle className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => searchInputRef.current?.focus()}
            title="Search chat history"
            aria-label="Search chat history"
            className="w-10 h-10 rounded-full text-[#374151] hover:bg-[#F3F4F6] flex items-center justify-center transition-colors cursor-pointer"
          >
            <Search className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setRightPanelOpen(true);
              setRightTab('tasks');
            }}
            title="Scheduled tasks & goals"
            aria-label="Scheduled tasks and goals"
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              rightPanelOpen && rightTab === 'tasks'
                ? 'bg-[#F3F4F6] text-[#111827]'
                : 'text-[#374151] hover:bg-[#F3F4F6]'
            }`}
          >
            <CalendarClock className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setRightPanelOpen(true);
              setRightTab('memory');
            }}
            title="Curated memory & standing rules"
            aria-label="Curated memory and standing rules"
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              rightPanelOpen && rightTab === 'memory'
                ? 'bg-[#F3F4F6] text-[#111827]'
                : 'text-[#374151] hover:bg-[#F3F4F6]'
            }`}
          >
            <Lightbulb className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setRightPanelOpen(true);
              setRightTab('files');
            }}
            title="Persona files, artifacts & Vault"
            aria-label="Persona files, artifacts and Vault"
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              rightPanelOpen && rightTab === 'files'
                ? 'bg-[#F3F4F6] text-[#111827]'
                : 'text-[#374151] hover:bg-[#F3F4F6]'
            }`}
          >
            <FolderOpen className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => createSideChat(true)}
            title="New side chat"
            aria-label="New side chat"
            className="w-10 h-10 rounded-full text-[#374151] hover:bg-[#F3F4F6] flex items-center justify-center transition-colors cursor-pointer"
          >
            <PlusSquare className="w-5 h-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setRightPanelOpen((v) => !v)}
          title={rightPanelOpen ? 'Hide companion panel' : 'Show companion panel'}
          aria-label="Toggle companion panel"
          className="w-10 h-10 rounded-full text-[#374151] hover:bg-[#F3F4F6] flex items-center justify-center transition-colors cursor-pointer"
        >
          <PanelRight className="w-5 h-5" />
        </button>
      </nav>

      {/* COLUMN 2: Muse-Style Chat History Panel (248px) */}
      <aside className="hidden md:flex flex-col w-[248px] shrink-0 bg-white border-r border-[#EFEFEF] h-full">
        {chatListSidebarContent}
      </aside>

      {/* Mobile Slide-Over Chat History */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/30"
            onClick={() => setMobileSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[82vw] bg-white h-full border-r border-[#EFEFEF] flex flex-col">
            <div className="h-12 px-4 flex items-center justify-between border-b border-[#F3F4F6]">
              <span className="font-[var(--font-display)] font-bold text-sm text-[#111827]">
                Achievers Ai
              </span>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                className="p-1.5 text-[#6B7280]"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">{chatListSidebarContent}</div>
          </aside>
        </div>
      )}

      {/* COLUMN 3: Center Pure White Chat Stage */}
      <main className="flex-1 flex flex-col min-w-0 h-full bg-white relative">
        <header className="h-14 px-4 sm:px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-2 -ml-1 text-[#374151] hover:bg-[#F3F4F6] rounded-full"
              aria-label="Open chat history"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-[#6B7280] truncate">
              {activeThread?.isMain ? '' : activeThread?.title}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setRightPanelOpen((v) => !v)}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-[#EAECEF] shadow-[0_2px_10px_rgba(0,0,0,0.05)] hover:bg-[#FAFAFA] text-xs font-medium text-[#111827] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="w-5 h-5 rounded-full overflow-hidden border border-[#EAECEF] shrink-0">
                <BabyLionAvatar mood={activity.mood} size="sm" />
              </span>
              <span>{rightPanelOpen ? companionName : `Open ${companionName}`}</span>
            </button>
          </div>
        </header>

        {/* Scrollable Chat Conversation Area */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 pb-6">
          <div className="max-w-2xl mx-auto min-h-full flex flex-col">
            {activeThread && activeThread.messages.length === 0 && !isLoading ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12">
                <div className="w-20 h-20 rounded-full overflow-hidden border border-[#EAECEF] shadow-[0_2px_12px_rgba(0,0,0,0.04)] mb-4">
                  <BabyLionAvatar mood={activity.mood} />
                </div>
                <h1 className="text-xl font-bold tracking-tight text-[#111827]">
                  Hi {user?.displayName?.split(' ')[0] || 'there'}, I&apos;m {companionName}
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] max-w-md">
                  Talk with your microphone, verify any live link, scout clients into memory, or generate custom images and animated videos.
                </p>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-2 max-w-lg">
                  <button
                    type="button"
                    onClick={() =>
                      sendMessage(
                        'A futuristic minimalist studio desk at golden hour overlooking a calm ocean horizon',
                        'image'
                      )
                    }
                    className="px-3.5 py-2 text-xs font-medium text-[#374151] bg-[#F9FAFB] border border-[#EAECEF] rounded-full hover:bg-[#F3F4F6] transition-colors cursor-pointer"
                  >
                    Create an image
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      sendMessage(
                        'A sleek 12-second launch promo reel for an AI creative agency called Achievers Studio',
                        'video'
                      )
                    }
                    className="px-3.5 py-2 text-xs font-medium text-[#374151] bg-[#F9FAFB] border border-[#EAECEF] rounded-full hover:bg-[#F3F4F6] transition-colors cursor-pointer"
                  >
                    Generate a video
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      sendMessage('Check https://stripe.com and tell me why its homepage converts')
                    }
                    className="px-3.5 py-2 text-xs font-medium text-[#374151] bg-[#F9FAFB] border border-[#EAECEF] rounded-full hover:bg-[#F3F4F6] transition-colors cursor-pointer"
                  >
                    Check a live link
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      sendMessage('Scout 4 boutique dental clinics in Austin, TX that need web design')
                    }
                    className="px-3.5 py-2 text-xs font-medium text-[#374151] bg-[#F9FAFB] border border-[#EAECEF] rounded-full hover:bg-[#F3F4F6] transition-colors cursor-pointer"
                  >
                    Scout clients to memory
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6 pt-2">
                {activeThread?.messages.map((msg) => {
                  const approval = msg.approvalId ? approvalById.get(msg.approvalId) : undefined;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        msg.role === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        <div className="max-w-[82%] bg-[#F3F4F6] text-[#111827] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="w-full space-y-3 group">
                          {/* Compact live link check telemetry */}
                          {msg.inspectedProbes && msg.inspectedProbes.length > 0 && (
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7280] font-mono tabular-nums">
                                {msg.inspectedProbes.map((p) => (
                                  <span
                                    key={p.requestedUrl}
                                    className="inline-flex items-center gap-1.5"
                                  >
                                    <Link2 className="w-3.5 h-3.5 text-[#111827]" />
                                    <span>{getHostnameLabel(p.finalUrl)}</span>
                                    <span aria-hidden="true">·</span>
                                    <span
                                      className={
                                        p.reachable ? 'text-emerald-700' : 'text-amber-700'
                                      }
                                    >
                                      HTTP {p.statusCode ?? 'N/A'}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{p.responseTimeMs}ms</span>
                                  </span>
                                ))}
                              </div>
                              {msg.inspectedProbes.some((p) => p.injectionWarning) && (
                                <div className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    Page contained untrusted prompt-like text; treated strictly as data.
                                  </span>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Generated Visual Artwork */}
                          {msg.generatedImage && (
                            <GeneratedImageCard asset={msg.generatedImage} />
                          )}

                          {/* Generated Motion Video Reel */}
                          {msg.generatedVideo && (
                            <MotionVideoPlayer reel={msg.generatedVideo} />
                          )}

                          {msg.content && <MarkdownView content={msg.content} />}

                          {/* Downloadable Workspace Artifact Link */}
                          {msg.artifact && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-[#EAECEF] bg-[#FAFAFA]">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FileText className="w-4 h-4 text-[#111827] shrink-0" />
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-[#111827] truncate">
                                    {msg.artifact.title}
                                  </div>
                                  <div className="text-[11px] text-[#6B7280] font-mono">
                                    {msg.artifact.filename} · {(msg.artifact.sizeBytes / 1024).toFixed(1)} KB
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadAuthenticatedFile(
                                    msg.artifact!.url,
                                    msg.artifact!.filename || 'artifact.md'
                                  ).catch((e) =>
                                    setError(e instanceof Error ? e.message : 'Download failed.')
                                  )
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-[#E5E7EB] rounded-lg text-[#111827] hover:bg-[#F3F4F6] shrink-0 cursor-pointer"
                              >
                                <span>Download file</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            </div>
                          )}

                          {/* Approval Card for Consequential External Actions */}
                          {approval && (
                            <div className="p-4 rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] space-y-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <ShieldAlert className="w-4 h-4 text-[#111827] shrink-0" />
                                  <span className="text-sm font-semibold text-[#111827]">
                                    {approval.title}
                                  </span>
                                </div>
                                <span
                                  className={`text-xs font-medium capitalize ${
                                    approval.status === 'approved'
                                      ? 'text-emerald-700'
                                      : approval.status === 'declined'
                                      ? 'text-[#6B7280]'
                                      : 'text-amber-700'
                                  }`}
                                >
                                  {approval.status}
                                </span>
                              </div>
                              <div className="text-xs text-[#4B5563]">
                                <span className="text-[#9CA3AF]">Destination: </span>
                                <span className="font-mono">{approval.destination}</span>
                              </div>
                              <div className="text-xs text-[#374151] bg-white border border-[#EAECEF] rounded-xl p-3 whitespace-pre-wrap max-h-40 overflow-y-auto">
                                {approval.previewContent}
                              </div>
                              {approval.status === 'pending' ? (
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={decidingApprovalId === approval.id}
                                    onClick={() => handleApprovalDecision(approval.id, 'approved')}
                                    className="px-3.5 py-1.5 text-xs font-medium bg-[#111827] text-white rounded-lg hover:bg-[#1F2937] disabled:opacity-50 cursor-pointer"
                                  >
                                    Approve action
                                  </button>
                                  <button
                                    type="button"
                                    disabled={decidingApprovalId === approval.id}
                                    onClick={() => handleApprovalDecision(approval.id, 'declined')}
                                    className="px-3.5 py-1.5 text-xs font-medium bg-white border border-[#E5E7EB] text-[#374151] rounded-lg hover:bg-[#F3F4F6] disabled:opacity-50 cursor-pointer"
                                  >
                                    Decline
                                  </button>
                                </div>
                              ) : (
                                approval.resultNote && (
                                  <div className="text-[11px] text-[#6B7280]">
                                    {approval.resultNote}
                                  </div>
                                )
                              )}
                            </div>
                          )}

                          {/* Quiet Footer Actions: Copy, Voice Listen, Memory Saved, Sources */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-[#9CA3AF]">
                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 hover:text-[#111827] transition-colors cursor-pointer"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  <span className="text-[#111827]">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>

                            {msg.content && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => handleSpeakMessage(msg.id, msg.content)}
                                  className="inline-flex items-center gap-1 hover:text-[#111827] transition-colors cursor-pointer"
                                >
                                  {speakingMsgId === msg.id ? (
                                    <>
                                      <Square className="w-3 h-3 text-[#111827]" />
                                      <span className="text-[#111827]">Stop</span>
                                    </>
                                  ) : (
                                    <>
                                      <Volume2 className="w-3.5 h-3.5" />
                                      <span>Listen</span>
                                    </>
                                  )}
                                </button>
                              </>
                            )}

                            {msg.savedMemoryCount && msg.savedMemoryCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRightPanelOpen(true);
                                    setRightTab('memory');
                                  }}
                                  className="inline-flex items-center gap-1 text-[#4B5563] hover:text-[#111827] transition-colors cursor-pointer"
                                >
                                  <Brain className="w-3.5 h-3.5" />
                                  <span>Saved {msg.savedMemoryCount} to Memory</span>
                                </button>
                              </>
                            )}

                            {msg.sources && msg.sources.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                {msg.sources.slice(0, 3).map((src, i) => {
                                  const safe = sanitizeExternalUrl(src.uri);
                                  if (!safe) return null;
                                  return (
                                    <span
                                      key={src.uri}
                                      className="inline-flex items-center gap-1.5"
                                    >
                                      {i > 0 && <span aria-hidden="true">·</span>}
                                      <a
                                        href={safe}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 text-[#4B5563] hover:text-[#111827] max-w-[160px] truncate"
                                      >
                                        <span className="truncate">
                                          {src.title || getHostnameLabel(safe)}
                                        </span>
                                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                      </a>
                                    </span>
                                  );
                                })}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Live Streaming Response */}
                {isLoading && (
                  <div className="space-y-2" aria-live="polite">
                    {streamingProbes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7280] font-mono tabular-nums">
                        {streamingProbes.map((p) => (
                          <span key={p.requestedUrl} className="inline-flex items-center gap-1.5">
                            <Link2 className="w-3.5 h-3.5 text-[#111827]" />
                            <span>{getHostnameLabel(p.finalUrl)}</span>
                            <span aria-hidden="true">·</span>
                            <span>HTTP {p.statusCode ?? 'N/A'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{p.responseTimeMs}ms</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {streamingText ? (
                      <MarkdownView content={streamingText} />
                    ) : (
                      <div className="text-sm text-[#9CA3AF]">
                        {activity.headline || `${companionName} is working...`}
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2">
                    <span>{error}</span>
                    <button
                      type="button"
                      onClick={() => setError(null)}
                      className="text-red-500 hover:text-red-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </div>

        {/* Bottom Floating White Pill Composer — Muse Signature + Voice Microphone + Studio Modes */}
        <div className="px-4 sm:px-8 pb-5 pt-2 bg-white shrink-0">
          <div className="max-w-2xl mx-auto relative space-y-2">
            {/* Compact Mode + Aspect Ratio Selector when creating Image or Video */}
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="inline-flex items-center gap-1 p-0.5 bg-[#F3F4F6] rounded-full text-xs">
                {(
                  [
                    { id: 'chat', label: 'Chat' },
                    { id: 'image', label: 'Image' },
                    { id: 'video', label: 'Video' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setComposerMode(m.id)}
                    className={`px-3 py-1 rounded-full font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      composerMode === m.id
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {composerMode === 'image' && (
                <div className="flex items-center gap-1 text-[11px] font-mono">
                  {(['1:1', '16:9', '9:16', '4:3'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setImageRatio(r)}
                      className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                        imageRatio === r
                          ? 'bg-[#111827] text-white'
                          : 'text-[#6B7280] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}

              {composerMode === 'video' && (
                <div className="flex items-center gap-1 text-[11px] font-mono">
                  {(['16:9', '9:16', '1:1'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setVideoRatio(r)}
                      className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                        videoRatio === r
                          ? 'bg-[#111827] text-white'
                          : 'text-[#6B7280] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}

              {composerMode === 'chat' && (
                <button
                  type="button"
                  onClick={() => setReasoningMode((m) => (m === 'balanced' ? 'max' : 'balanced'))}
                  className="text-xs text-[#6B7280] hover:text-[#111827] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {reasoningMode === 'max' ? 'Gemini 4 · Max Depth' : 'Fast mode'}
                </button>
              )}
            </div>

            {plusMenuOpen && (
              <div className="absolute bottom-16 left-0 w-64 bg-white border border-[#EAECEF] rounded-2xl shadow-[0_10px_30px_rgba(0,0,0,0.08)] p-1.5 z-30">
                <button
                  type="button"
                  onClick={() => prefillComposer('Design a ', 'image')}
                  className="w-full flex items-center gap-2 text-left px-3 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] rounded-xl cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#4B5563]" />
                  <span>Create an image graphic</span>
                </button>
                <button
                  type="button"
                  onClick={() => prefillComposer('Create a motion video reel for ', 'video')}
                  className="w-full flex items-center gap-2 text-left px-3 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] rounded-xl cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5 text-[#4B5563]" />
                  <span>Generate an animated video</span>
                </button>
                <div className="my-1 border-t border-[#F3F4F6]" />
                <button
                  type="button"
                  onClick={() => prefillComposer('Check this link properly: https://', 'chat')}
                  className="w-full text-left px-3 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] rounded-xl cursor-pointer"
                >
                  Check a link
                </button>
                <button
                  type="button"
                  onClick={() => prefillComposer('For all future outreach emails, always ', 'chat')}
                  className="w-full text-left px-3 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] rounded-xl cursor-pointer"
                >
                  Add a standing rule
                </button>
                <button
                  type="button"
                  onClick={() =>
                    prefillComposer('Scout 5 clients for [service] in [industry/location]', 'chat')
                  }
                  className="w-full text-left px-3 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] rounded-xl cursor-pointer"
                >
                  Scout clients (saves to Memory)
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="flex items-center gap-2 bg-white border border-[#EAECEF] rounded-full px-3 py-2 shadow-[0_4px_24px_rgba(0,0,0,0.06)] focus-within:border-[#D1D5DB] transition-colors"
            >
              <button
                type="button"
                onClick={() => setPlusMenuOpen((v) => !v)}
                aria-label="Quick actions"
                className="w-9 h-9 rounded-full text-[#374151] hover:bg-[#F3F4F6] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <Plus className="w-5 h-5" />
              </button>

              {isRecording ? (
                <div className="flex-1 flex items-center justify-between px-2 py-1">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-semibold text-red-600">Recording</span>
                    <span className="text-xs font-mono tabular-nums text-[#4B5563]">
                      {formatTimer(recordSeconds)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(true)}
                      className="px-2.5 py-1 text-xs text-[#6B7280] hover:text-[#111827] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(false)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-medium cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Done</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <textarea
                    ref={composerRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    rows={1}
                    placeholder={
                      isTranscribing
                        ? 'Transcribing your voice...'
                        : composerMode === 'image'
                        ? 'Describe the image or poster to create...'
                        : composerMode === 'video'
                        ? 'Describe the video reel to direct...'
                        : 'Message'
                    }
                    className="flex-1 bg-transparent resize-none text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none py-1.5 max-h-32 leading-snug"
                    disabled={isLoading || isTranscribing}
                  />

                  {/* Voice Microphone Button — Muse Style */}
                  <button
                    type="button"
                    disabled={isLoading || isTranscribing}
                    onClick={startVoiceRecording}
                    title="Voice microphone (dictate prompt)"
                    aria-label="Start voice recording"
                    className="w-9 h-9 rounded-full text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827] flex items-center justify-center shrink-0 transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                  </button>

                  {input.trim() && (
                    <button
                      type="submit"
                      disabled={isLoading || isTranscribing}
                      aria-label="Send message"
                      className="w-9 h-9 rounded-full bg-[#111827] text-white hover:bg-[#1F2937] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                  )}
                </>
              )}
            </form>
          </div>
        </div>
      </main>

      {/* COLUMN 4: Muse-Style Right Companion, Tasks, Memory & Vault Panel */}
      {rightPanelOpen && (
        <div className="hidden lg:flex h-full shrink-0">
          <CompanionPanel
            companionName={companionName}
            onRenameCompanion={handleRenameCompanion}
            activity={activity}
            activeTab={rightTab}
            onTabChange={setRightTab}
            snapshot={snapshot}
            onRefreshSnapshot={fetchWorkspace}
            onPatchSnapshot={setSnapshot}
            onRunJobNow={handleRunJobNow}
            runningJobId={runningJobId}
            onUseInChat={(prompt) => sendMessage(prompt, 'chat')}
            onClose={() => setRightPanelOpen(false)}
          />
        </div>
      )}

      {/* Mobile Overlay for Companion Panel */}
      {rightPanelOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-end">
          <div
            className="fixed inset-0 bg-black/30"
            onClick={() => setRightPanelOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full max-w-[90vw]">
            <CompanionPanel
              companionName={companionName}
              onRenameCompanion={handleRenameCompanion}
              activity={activity}
              activeTab={rightTab}
              onTabChange={setRightTab}
              snapshot={snapshot}
              onRefreshSnapshot={fetchWorkspace}
              onPatchSnapshot={setSnapshot}
              onRunJobNow={handleRunJobNow}
              runningJobId={runningJobId}
              onUseInChat={(prompt) => {
                setRightPanelOpen(false);
                sendMessage(prompt, 'chat');
              }}
              onClose={() => setRightPanelOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import {
  Brain,
  CalendarClock,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  KeyRound,
  Pencil,
  Play,
  Plug,
  Plus,
  ShieldCheck,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CompanionActivity,
  GoalItem,
  MemoryRecord,
  MemoryRecordType,
  PersonaFiles,
  WorkspaceSnapshot,
} from '../types';
import { BabyLionAvatar } from './AchieverCompanion';
import { apiFetch, downloadAuthenticatedFile } from '../utils/apiClient';
import { formatRelativeTime, getHostnameLabel, sanitizeExternalUrl } from '../utils/safeUrl';

export type RightPanelTab = 'tasks' | 'memory' | 'files';

interface CompanionPanelProps {
  companionName: string;
  onRenameCompanion: (name: string) => Promise<void>;
  activity: CompanionActivity;
  activeTab: RightPanelTab;
  onTabChange: (tab: RightPanelTab) => void;
  snapshot: WorkspaceSnapshot | null;
  onRefreshSnapshot: () => Promise<void>;
  onPatchSnapshot: (updater: (prev: WorkspaceSnapshot | null) => WorkspaceSnapshot | null) => void;
  onRunJobNow: (jobId: string, jobTitle: string) => Promise<void>;
  runningJobId: string | null;
  onUseInChat: (prompt: string) => void;
  onClose: () => void;
}

const MOOD_STATUS: Record<CompanionActivity['mood'], { label: string; color: string }> = {
  idle: { label: 'Connected', color: '#16A34A' },
  listening: { label: 'Listening to you...', color: '#EF4444' },
  thinking: { label: 'Working on PC...', color: '#D97706' },
  checking_link: { label: 'Checking link on PC...', color: '#0284C7' },
  scouting: { label: 'Scouting clients on PC...', color: '#059669' },
  creating: { label: 'Creating on PC...', color: '#D97706' },
  celebrating: { label: 'Completed', color: '#16A34A' },
  error: { label: 'Needs attention', color: '#DC2626' },
};

const RECORD_TYPE_LABELS: Record<MemoryRecordType, string> = {
  standing_rule: 'Standing rule',
  client_lead: 'Client lead',
  fact: 'Fact',
  preference: 'Preference',
  commitment: 'Commitment',
  unresolved: 'Open decision',
};

type EditableFileKey = 'identityMd' | 'soulMd' | 'userMd' | 'memoryMd' | 'dailyNoteMd';

function formatNextRun(ts: number): string {
  const diff = ts - Date.now();
  if (diff <= 0) return 'Due shortly';
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return `In ${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `In ${hrs}h`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function CompanionPanel({
  companionName,
  onRenameCompanion,
  activity,
  activeTab,
  onTabChange,
  snapshot,
  onRefreshSnapshot,
  onPatchSnapshot,
  onRunJobNow,
  runningJobId,
  onUseInChat,
  onClose,
}: CompanionPanelProps) {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(companionName);

  // Tasks & Goals forms
  const [addingJob, setAddingJob] = useState(false);
  const [jobTitle, setJobTitle] = useState('');
  const [jobCadence, setJobCadence] = useState('Daily');
  const [jobInterval, setJobInterval] = useState('1440');
  const [jobGoalId, setJobGoalId] = useState('');
  const [jobInstruction, setJobInstruction] = useState('');

  const [addingGoal, setAddingGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalOutcome, setGoalOutcome] = useState('');
  const [goalCadence, setGoalCadence] = useState('Weekly');
  const [goalStoryState, setGoalStoryState] = useState('');
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editingStoryDraft, setEditingStoryDraft] = useState('');

  // Memory & Rules state
  const [memoryFilter, setMemoryFilter] = useState<'all' | 'standing_rule' | 'client_lead' | 'facts' | 'unresolved'>('all');
  const [addingMem, setAddingMem] = useState(false);
  const [memType, setMemType] = useState<MemoryRecordType>('standing_rule');
  const [memTitle, setMemTitle] = useState('');
  const [memStatement, setMemStatement] = useState('');
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemStatement, setEditingMemStatement] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Files & Vault state
  const [selectedFile, setSelectedFile] = useState<EditableFileKey>('memoryMd');
  const [fileDrafts, setFileDrafts] = useState<Partial<Record<EditableFileKey, string>>>({});
  const [savingFile, setSavingFile] = useState(false);
  const [fileSavedMsg, setFileSavedMsg] = useState<string | null>(null);

  const [addingConnector, setAddingConnector] = useState(false);
  const [connUrl, setConnUrl] = useState('');
  const [connName, setConnName] = useState('');
  const [connKey, setConnKey] = useState('');
  const [connHeader, setConnHeader] = useState('Authorization');
  const [connPrefix, setConnPrefix] = useState('Bearer ');
  const [connRule, setConnRule] = useState('');
  const [connBusy, setConnBusy] = useState(false);
  const [connFeedback, setConnFeedback] = useState<string | null>(null);

  const [updatingSecretId, setUpdatingSecretId] = useState<string | null>(null);
  const [newSecretValue, setNewSecretValue] = useState('');

  const [panelError, setPanelError] = useState<string | null>(null);

  const schedules = snapshot?.schedules ?? [];
  const goals = snapshot?.goals ?? [];
  const memory = snapshot?.memory ?? [];
  const artifacts = snapshot?.artifacts ?? [];
  const connectors = snapshot?.connectors ?? [];
  const auditLog = snapshot?.auditLog ?? [];
  const files = snapshot?.files;

  const filteredMemory = useMemo(() => {
    if (memoryFilter === 'all') return memory;
    if (memoryFilter === 'standing_rule') return memory.filter((m) => m.type === 'standing_rule');
    if (memoryFilter === 'client_lead') return memory.filter((m) => m.type === 'client_lead');
    if (memoryFilter === 'unresolved') return memory.filter((m) => m.type === 'unresolved' && m.status !== 'resolved');
    return memory.filter((m) => m.type === 'fact' || m.type === 'preference' || m.type === 'commitment');
  }, [memory, memoryFilter]);

  const clientLeads = useMemo(() => memory.filter((m) => m.type === 'client_lead'), [memory]);

  const statusInfo = MOOD_STATUS[activity.mood];

  async function saveRename(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (trimmed) {
      await onRenameCompanion(trimmed);
    }
    setEditingName(false);
  }

  // ---- Scheduled Jobs Handlers ----
  async function handleCreateJob(e: React.FormEvent) {
    e.preventDefault();
    if (!jobTitle.trim() || !jobInstruction.trim()) return;
    setPanelError(null);
    try {
      const res = await apiFetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: jobTitle.trim(),
          cadenceLabel: jobCadence.trim() || 'Daily',
          intervalMinutes: Number(jobInterval) || 1440,
          goalId: jobGoalId || undefined,
          instruction: jobInstruction.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save scheduled task.');
      onPatchSnapshot((prev) => (prev ? { ...prev, schedules: data.schedules } : prev));
      setJobTitle('');
      setJobInstruction('');
      setJobGoalId('');
      setAddingJob(false);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to create scheduled task.');
    }
  }

  async function handleToggleJob(id: string, enabled: boolean) {
    setPanelError(null);
    try {
      const res = await apiFetch(`/api/schedules/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update schedule.');
      onPatchSnapshot((prev) => (prev ? { ...prev, schedules: data.schedules } : prev));
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to update schedule.');
    }
  }

  async function handleDeleteJob(id: string) {
    setPanelError(null);
    try {
      const res = await apiFetch(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not remove schedule.');
      onPatchSnapshot((prev) => (prev ? { ...prev, schedules: data.schedules } : prev));
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to delete schedule.');
    }
  }

  // ---- Goals Handlers ----
  async function handleCreateGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!goalTitle.trim() || !goalOutcome.trim()) return;
    setPanelError(null);
    try {
      const res = await apiFetch('/api/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: goalTitle.trim(),
          outcome: goalOutcome.trim(),
          cadence: goalCadence.trim(),
          storyState: goalStoryState.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create goal.');
      onPatchSnapshot((prev) => (prev ? { ...prev, goals: data.goals } : prev));
      setGoalTitle('');
      setGoalOutcome('');
      setGoalStoryState('');
      setAddingGoal(false);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to create goal.');
    }
  }

  async function handleSaveGoalStory(goal: GoalItem) {
    setPanelError(null);
    try {
      const res = await apiFetch(`/api/goals/${encodeURIComponent(goal.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyState: editingStoryDraft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update goal.');
      onPatchSnapshot((prev) => (prev ? { ...prev, goals: data.goals } : prev));
      setEditingGoalId(null);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to update goal.');
    }
  }

  async function handleUpdateGoalStatus(id: string, status: GoalItem['status']) {
    try {
      const res = await apiFetch(`/api/goals/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (res.ok) onPatchSnapshot((prev) => (prev ? { ...prev, goals: data.goals } : prev));
    } catch {
      // ignore
    }
  }

  async function handleDeleteGoal(id: string) {
    try {
      const res = await apiFetch(`/api/goals/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) onPatchSnapshot((prev) => (prev ? { ...prev, goals: data.goals } : prev));
    } catch {
      // ignore
    }
  }

  // ---- Curated Memory Handlers ----
  async function handleCreateMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!memTitle.trim() || !memStatement.trim()) return;
    setPanelError(null);
    try {
      const res = await apiFetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: memType,
          title: memTitle.trim(),
          statement: memStatement.trim(),
          source: 'Added in Memory panel',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save memory.');
      onPatchSnapshot((prev) => (prev ? { ...prev, memory: data.memory, files: data.files } : prev));
      setMemTitle('');
      setMemStatement('');
      setAddingMem(false);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to save memory.');
    }
  }

  async function handleCorrectMemory(id: string) {
    if (!editingMemStatement.trim()) return;
    setPanelError(null);
    try {
      const res = await apiFetch(`/api/memory/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statement: editingMemStatement.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update memory.');
      onPatchSnapshot((prev) => (prev ? { ...prev, memory: data.memory, files: data.files } : prev));
      setEditingMemId(null);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to update memory.');
    }
  }

  async function handleUpdateLeadStage(id: string, stage: NonNullable<MemoryRecord['stage']>) {
    try {
      const res = await apiFetch(`/api/memory/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage }),
      });
      const data = await res.json();
      if (res.ok) {
        onPatchSnapshot((prev) => (prev ? { ...prev, memory: data.memory, files: data.files } : prev));
      }
    } catch {
      // ignore
    }
  }

  async function handleResolveDecision(id: string) {
    try {
      const res = await apiFetch(`/api/memory/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'resolved' }),
      });
      const data = await res.json();
      if (res.ok) {
        onPatchSnapshot((prev) => (prev ? { ...prev, memory: data.memory, files: data.files } : prev));
      }
    } catch {
      // ignore
    }
  }

  async function handleDeleteMemory(id: string) {
    try {
      const res = await apiFetch(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        onPatchSnapshot((prev) => (prev ? { ...prev, memory: data.memory, files: data.files } : prev));
      }
    } catch {
      // ignore
    }
  }

  function exportClientsCsv() {
    if (clientLeads.length === 0) return;
    const headers = ['Company', 'Website', 'Service', 'Stage', 'Summary', 'Pitch'];
    const escapeCell = (val: string) => {
      const str = String(val || '');
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = clientLeads.map((l) =>
      [l.title, l.website || '', l.service || '', l.stage || 'new', l.statement, l.outreachPitch || '']
        .map(escapeCell)
        .join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `achievers-ai-clients-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---- Workspace Files & Connectors Handlers ----
  const currentFileContent = useMemo(() => {
    if (fileDrafts[selectedFile] !== undefined) return fileDrafts[selectedFile]!;
    if (!files) return '';
    return files[selectedFile as keyof PersonaFiles] || '';
  }, [fileDrafts, files, selectedFile]);

  async function handleSaveWorkspaceFile() {
    if (selectedFile === 'dailyNoteMd') return;
    setSavingFile(true);
    setPanelError(null);
    try {
      const res = await apiFetch(`/api/workspace/files/${selectedFile}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: currentFileContent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save file.');
      onPatchSnapshot((prev) => (prev ? { ...prev, files: data.files } : prev));
      setFileDrafts((prev) => {
        const next = { ...prev };
        delete next[selectedFile];
        return next;
      });
      setFileSavedMsg('Saved');
      window.setTimeout(() => setFileSavedMsg(null), 1800);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to save file.');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleAddConnector(e: React.FormEvent) {
    e.preventDefault();
    if (!connUrl.trim()) return;
    setConnBusy(true);
    setPanelError(null);
    setConnFeedback(null);
    try {
      const res = await apiFetch('/api/connectors/openapi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          openApiUrl: connUrl.trim(),
          name: connName.trim() || undefined,
          apiKey: connKey.trim() || undefined,
          authHeaderName: connHeader.trim() || 'Authorization',
          authPrefix: connPrefix,
          standingRuleText: connRule.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not connect OpenAPI service.');
      if (data.snapshot) {
        onPatchSnapshot(() => data.snapshot);
      } else {
        await onRefreshSnapshot();
      }
      setConnFeedback(data.connector?.statusCheckNote || 'Connector added and key stored in encrypted Vault.');
      setConnUrl('');
      setConnName('');
      setConnKey('');
      setConnRule('');
      setAddingConnector(false);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to validate OpenAPI connector.');
    } finally {
      setConnBusy(false);
    }
  }

  async function handleUpdateConnectorSecret(id: string) {
    if (!newSecretValue.trim()) return;
    setPanelError(null);
    try {
      const res = await apiFetch(`/api/connectors/${encodeURIComponent(id)}/secret`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: newSecretValue.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update Vault key.');
      onPatchSnapshot((prev) => (prev ? { ...prev, connectors: data.connectors } : prev));
      setUpdatingSecretId(null);
      setNewSecretValue('');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to update secret.');
    }
  }

  async function handleDeleteConnector(id: string) {
    try {
      const res = await apiFetch(`/api/connectors/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) onPatchSnapshot((prev) => (prev ? { ...prev, connectors: data.connectors } : prev));
    } catch {
      // ignore
    }
  }

  function handleCopy(id: string, text: string) {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <aside className="w-[340px] shrink-0 bg-white border-l border-[#EFEFEF] h-full flex flex-col">
      {/* Top Close Action */}
      <div className="h-12 px-4 flex items-center justify-end shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-full transition-colors cursor-pointer"
          aria-label="Close companion panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Centered Circular Baby Lion Avatar — Muse Style */}
      <div className="px-6 pb-5 flex flex-col items-center text-center shrink-0">
        <div className="relative">
          <div className="w-32 h-32 rounded-full overflow-hidden border border-[#EAECEF] bg-[#FFFDF7] shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
            <BabyLionAvatar mood={activity.mood} />
          </div>
          <button
            type="button"
            onClick={() => {
              setDraftName(companionName);
              setEditingName((v) => !v);
            }}
            title="Rename companion (updates IDENTITY.md)"
            aria-label="Rename companion"
            className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-white border border-[#EAECEF] shadow-xs flex items-center justify-center text-[#374151] hover:text-[#111827] hover:bg-[#F9FAFB] transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Name + Live Status */}
        {editingName ? (
          <form onSubmit={saveRename} className="mt-3 flex items-center gap-1.5">
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              maxLength={24}
              autoFocus
              className="w-28 px-2.5 py-1 text-sm text-center font-semibold border border-[#D1D5DB] rounded-lg focus:outline-none focus:border-[#111827]"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-medium bg-[#111827] text-white rounded-lg cursor-pointer"
            >
              Save
            </button>
          </form>
        ) : (
          <h2 className="mt-3 text-lg font-bold tracking-tight text-[#111827]">{companionName}</h2>
        )}

        <div className="mt-0.5 text-xs font-medium" style={{ color: statusInfo.color }}>
          {statusInfo.label}
        </div>
        <p className="mt-1 text-xs text-[#6B7280] leading-snug max-w-[250px]">{activity.headline}</p>

        {/* Muse-Style 3-Tab Segmented Control */}
        <div className="mt-5 w-full flex items-center p-1 bg-[#F3F4F6] rounded-full">
          <button
            type="button"
            onClick={() => onTabChange('tasks')}
            title="Scheduled tasks & goals"
            aria-label="Scheduled tasks and goals"
            className={`flex-1 py-2 rounded-full flex items-center justify-center gap-1.5 text-xs font-medium transition-all cursor-pointer ${
              activeTab === 'tasks'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <CalendarClock className="w-4 h-4" />
            {schedules.length > 0 && (
              <span className="font-mono tabular-nums text-[11px]">{schedules.length}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onTabChange('memory')}
            title="Curated memory, standing rules & scouted clients"
            aria-label="Memory and rules"
            className={`flex-1 py-2 rounded-full flex items-center justify-center gap-1.5 text-xs font-medium transition-all cursor-pointer ${
              activeTab === 'memory'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Brain className="w-4 h-4" />
            {memory.length > 0 && (
              <span className="font-mono tabular-nums text-[11px]">{memory.length}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onTabChange('files')}
            title="Persona files, artifacts, connectors & Vault"
            aria-label="Files and vault"
            className={`flex-1 py-2 rounded-full flex items-center justify-center gap-1.5 text-xs font-medium transition-all cursor-pointer ${
              activeTab === 'files'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <FolderOpen className="w-4 h-4" />
            {connectors.length + artifacts.length > 0 && (
              <span className="font-mono tabular-nums text-[11px]">
                {connectors.length + artifacts.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {panelError && (
        <div className="mx-5 mb-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start justify-between gap-2">
          <span>{panelError}</span>
          <button type="button" onClick={() => setPanelError(null)} className="shrink-0 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tab Content Area */}
      <div className="flex-1 overflow-y-auto px-5 pb-6">
        {/* ================================================================ */}
        {/* TAB 1: SCHEDULED TASKS & GOALS (Muse "3 scheduled tasks" view)   */}
        {/* ================================================================ */}
        {activeTab === 'tasks' && (
          <div className="space-y-6">
            {/* Scheduled Tasks Section */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111827]">
                  {schedules.length} scheduled task{schedules.length === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  onClick={() => setAddingJob((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:opacity-75 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Schedule</span>
                </button>
              </div>

              {addingJob && (
                <form
                  onSubmit={handleCreateJob}
                  className="p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] space-y-2"
                >
                  <input
                    type="text"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="Task title (e.g. Morning client scout)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                    required
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={jobCadence}
                      onChange={(e) => setJobCadence(e.target.value)}
                      placeholder="Label (e.g. Daily)"
                      className="px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                    />
                    <select
                      value={jobInterval}
                      onChange={(e) => setJobInterval(e.target.value)}
                      aria-label="Run frequency"
                      className="px-2 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg text-[#374151]"
                    >
                      <option value="15">Every 15 min</option>
                      <option value="60">Hourly</option>
                      <option value="720">Twice daily</option>
                      <option value="1440">Daily</option>
                      <option value="10080">Weekly</option>
                    </select>
                  </div>
                  {goals.length > 0 && (
                    <select
                      value={jobGoalId}
                      onChange={(e) => setJobGoalId(e.target.value)}
                      aria-label="Link to goal"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg text-[#374151]"
                    >
                      <option value="">No linked goal</option>
                      {goals.map((g) => (
                        <option key={g.id} value={g.id}>
                          Goal: {g.title}
                        </option>
                      ))}
                    </select>
                  )}
                  <textarea
                    rows={2}
                    value={jobInstruction}
                    onChange={(e) => setJobInstruction(e.target.value)}
                    placeholder="What should Leo do and hand off to Main chat?"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827] resize-none"
                    required
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingJob(false)}
                      className="px-2.5 py-1 text-xs text-[#6B7280] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1 text-xs font-medium bg-[#111827] text-white rounded-lg cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {schedules.length === 0 ? (
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  No recurring tasks yet. Schedule daily briefings, content drops, or client scouts—results land cleanly in Main chat.
                </p>
              ) : (
                <div className="divide-y divide-[#F3F4F6]">
                  {schedules.map((job) => {
                    const isRunning = runningJobId === job.id;
                    return (
                      <div key={job.id} className="py-3 flex items-start gap-3">
                        <div className="w-9 h-9 rounded-xl border border-[#EAECEF] bg-white flex items-center justify-center shrink-0 text-[#374151]">
                          <CalendarClock className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-sm font-medium text-[#111827] leading-snug">
                              {job.title}
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={job.enabled}
                              aria-label={`Toggle ${job.title}`}
                              onClick={() => handleToggleJob(job.id, !job.enabled)}
                              className={`w-8 h-4.5 rounded-full transition-colors shrink-0 relative cursor-pointer ${
                                job.enabled ? 'bg-[#111827]' : 'bg-[#E5E7EB]'
                              }`}
                            >
                              <span
                                className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform absolute top-0.5 ${
                                  job.enabled ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                          </div>
                          <div className="text-xs text-[#6B7280]">
                            {job.enabled ? formatNextRun(job.nextRunAt) : 'Paused'} · {job.cadenceLabel}
                          </div>
                          {job.lastOutcome && (
                            <div className="text-[11px] text-[#4B5563] truncate">{job.lastOutcome}</div>
                          )}
                          <div className="pt-1 flex items-center gap-3 text-xs">
                            <button
                              type="button"
                              disabled={isRunning}
                              onClick={() => onRunJobNow(job.id, job.title)}
                              className="inline-flex items-center gap-1 font-medium text-[#111827] hover:underline disabled:opacity-50 cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              <span>{isRunning ? 'Running...' : 'Run now'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteJob(job.id)}
                              className="text-[#9CA3AF] hover:text-red-600 cursor-pointer"
                              aria-label={`Delete ${job.title}`}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Goals & Story State Section */}
            <section className="pt-4 border-t border-[#F3F4F6] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111827]">
                  Active goals ({goals.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAddingGoal((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:opacity-75 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Goal</span>
                </button>
              </div>

              {addingGoal && (
                <form
                  onSubmit={handleCreateGoal}
                  className="p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] space-y-2"
                >
                  <input
                    type="text"
                    value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="Goal title (e.g. Q2 Agency Pipeline)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                    required
                  />
                  <input
                    type="text"
                    value={goalOutcome}
                    onChange={(e) => setGoalOutcome(e.target.value)}
                    placeholder="Target outcome (e.g. Close 5 web redesign clients)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                    required
                  />
                  <input
                    type="text"
                    value={goalCadence}
                    onChange={(e) => setGoalCadence(e.target.value)}
                    placeholder="Cadence (e.g. Daily / Weekly)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                  />
                  <textarea
                    rows={2}
                    value={goalStoryState}
                    onChange={(e) => setGoalStoryState(e.target.value)}
                    placeholder="State so far / continuity notes (optional)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827] resize-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingGoal(false)}
                      className="px-2.5 py-1 text-xs text-[#6B7280] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1 text-xs font-medium bg-[#111827] text-white rounded-lg cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {goals.length === 0 ? (
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  Track ongoing projects and goals here so {companionName} maintains continuity across chats and scheduled runs.
                </p>
              ) : (
                <div className="divide-y divide-[#F3F4F6]">
                  {goals.map((g) => (
                    <div key={g.id} className="py-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Target className="w-4 h-4 text-[#374151] mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#111827] leading-snug">
                              {g.title}
                            </div>
                            <div className="text-xs text-[#6B7280]">{g.outcome}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteGoal(g.id)}
                          aria-label={`Delete ${g.title}`}
                          className="p-1 text-[#9CA3AF] hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {editingGoalId === g.id ? (
                        <div className="pl-6 space-y-1.5">
                          <textarea
                            rows={2}
                            value={editingStoryDraft}
                            onChange={(e) => setEditingStoryDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D1D5DB] rounded-lg focus:outline-none focus:border-[#111827]"
                          />
                          <div className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => handleSaveGoalStory(g)}
                              className="px-2.5 py-1 bg-[#111827] text-white rounded-md font-medium cursor-pointer"
                            >
                              Save state
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingGoalId(null)}
                              className="text-[#6B7280] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="pl-6 text-xs text-[#4B5563]">
                          <span className="text-[#9CA3AF]">State so far: </span>
                          {g.storyState || 'No continuity notes yet.'}{' '}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGoalId(g.id);
                              setEditingStoryDraft(g.storyState || '');
                            }}
                            className="text-[#111827] underline underline-offset-2 ml-1 cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                      )}

                      <div className="pl-6 flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                        <span>{g.cadence || 'Ongoing'}</span>
                        <select
                          aria-label={`Status for ${g.title}`}
                          value={g.status}
                          onChange={(e) =>
                            handleUpdateGoalStatus(g.id, e.target.value as GoalItem['status'])
                          }
                          className="bg-[#F9FAFB] border border-[#E5E7EB] rounded-md px-1.5 py-0.5 text-[#374151] cursor-pointer"
                        >
                          <option value="active">Active</option>
                          <option value="paused">Paused</option>
                          <option value="completed">Completed</option>
                        </select>
                      </div>

                      {g.progressLog.length > 0 && (
                        <div className="pl-6 pt-1 space-y-1">
                          {g.progressLog.slice(0, 3).map((entry, i) => (
                            <div key={`${g.id}_log_${i}`} className="text-[11px] text-[#6B7280] flex items-center gap-1.5">
                              <span className="truncate">{entry.summary}</span>
                              {entry.evidenceLink && (
                                <a
                                  href={entry.evidenceLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#111827] hover:underline shrink-0 inline-flex items-center gap-0.5"
                                >
                                  <span>Artifact</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 2: CURATED MEMORY, STANDING RULES & SCOUTED CLIENTS          */}
        {/* ================================================================ */}
        {activeTab === 'memory' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#111827]">
                Curated Memory ({filteredMemory.length})
              </span>
              <div className="flex items-center gap-2.5">
                {clientLeads.length > 0 && (
                  <button
                    type="button"
                    onClick={exportClientsCsv}
                    title="Export scouted clients CSV"
                    className="inline-flex items-center gap-1 text-xs text-[#4B5563] hover:text-[#111827] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(
                      '/api/workspace/export',
                      `achievers-ai-workspace-${new Date().toISOString().slice(0, 10)}.json`
                    ).catch((e) =>
                      setPanelError(e instanceof Error ? e.message : 'Export failed.')
                    )
                  }
                  title="Export full workspace JSON"
                  className="text-xs text-[#4B5563] hover:text-[#111827] cursor-pointer"
                >
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => setAddingMem((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:opacity-75 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            {/* Filter controls */}
            <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'standing_rule', label: 'Rules' },
                  { id: 'client_lead', label: 'Clients' },
                  { id: 'facts', label: 'Facts' },
                  { id: 'unresolved', label: 'Open' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMemoryFilter(tab.id)}
                  className={`flex-1 py-1 font-medium rounded-md transition-colors cursor-pointer ${
                    memoryFilter === tab.id
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {addingMem && (
              <form
                onSubmit={handleCreateMemory}
                className="p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] space-y-2"
              >
                <select
                  value={memType}
                  onChange={(e) => setMemType(e.target.value as MemoryRecordType)}
                  aria-label="Memory record type"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg text-[#374151]"
                >
                  <option value="standing_rule">Standing rule (applies to future tasks)</option>
                  <option value="fact">Fact (about you or your business)</option>
                  <option value="preference">Preference (tone or style)</option>
                  <option value="commitment">Commitment</option>
                  <option value="unresolved">Unresolved decision</option>
                  <option value="client_lead">Scouted client lead</option>
                </select>
                <input
                  type="text"
                  value={memTitle}
                  onChange={(e) => setMemTitle(e.target.value)}
                  placeholder="Short title (e.g. Email sign-off rule)"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                  required
                />
                <textarea
                  rows={2}
                  value={memStatement}
                  onChange={(e) => setMemStatement(e.target.value)}
                  placeholder="Exact rule, fact, or client summary..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827] resize-none"
                  required
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingMem(false)}
                    className="px-2.5 py-1 text-xs text-[#6B7280] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 text-xs font-medium bg-[#111827] text-white rounded-lg cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {filteredMemory.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  Nothing in this view yet. Tell {companionName} a standing rule, your services, or ask to scout clients—durable items save automatically with provenance.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onUseInChat('Scout 4 boutique dental clinics in Austin, TX that need a website redesign')
                  }
                  className="text-xs font-medium text-[#111827] underline underline-offset-2 cursor-pointer"
                >
                  Try scouting clients in chat
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#F3F4F6]">
                {filteredMemory.map((item) => {
                  const safeUrl = sanitizeExternalUrl(item.website);
                  const isEditing = editingMemId === item.id;
                  return (
                    <div key={item.id} className="py-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#111827] leading-snug">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-[#6B7280]">
                            {RECORD_TYPE_LABELS[item.type]}
                            {item.scope ? ` · ${item.scope}` : ''}
                            {' · '}
                            <span className="font-mono tabular-nums">
                              {formatRelativeTime(item.updatedAt)}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMemId(item.id);
                              setEditingMemStatement(item.statement);
                            }}
                            aria-label={`Correct ${item.title}`}
                            title="Correct record (preserves history)"
                            className="p-1 text-[#9CA3AF] hover:text-[#111827] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(item.id)}
                            aria-label={`Remove ${item.title} from memory`}
                            className="p-1 text-[#9CA3AF] hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isEditing ? (
                        <div className="space-y-1.5">
                          <textarea
                            rows={2}
                            value={editingMemStatement}
                            onChange={(e) => setEditingMemStatement(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D1D5DB] rounded-lg focus:outline-none focus:border-[#111827]"
                          />
                          <div className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => handleCorrectMemory(item.id)}
                              className="px-2.5 py-1 bg-[#111827] text-white rounded-md font-medium cursor-pointer"
                            >
                              Save correction
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMemId(null)}
                              className="text-[#6B7280] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#4B5563] leading-relaxed">{item.statement}</p>
                      )}

                      {/* Provenance & Correction Lineage */}
                      <div className="text-[11px] text-[#9CA3AF]">
                        Source: {item.source}
                        {item.replaces && (
                          <span className="block text-[#6B7280] mt-0.5">
                            Replaced: &ldquo;{item.replaces}&rdquo;
                          </span>
                        )}
                      </div>

                      {item.outreachPitch && (
                        <div className="pt-1 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[#6B7280] truncate">
                            Pitch: {item.outreachPitch}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.id, item.outreachPitch!)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#111827] shrink-0 cursor-pointer"
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2.5">
                          {safeUrl && (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#111827] hover:underline font-mono text-[11px]"
                            >
                              <span>{getHostnameLabel(safeUrl)}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {safeUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                onUseInChat(
                                  `Check ${safeUrl} properly and write a personalized cold email for ${item.title}`
                                )
                              }
                              className="text-[11px] text-[#6B7280] hover:text-[#111827] underline underline-offset-2 cursor-pointer"
                            >
                              Inspect & pitch
                            </button>
                          )}
                        </div>

                        {item.type === 'client_lead' && (
                          <select
                            aria-label={`Stage for ${item.title}`}
                            value={item.stage || 'new'}
                            onChange={(e) =>
                              handleUpdateLeadStage(
                                item.id,
                                e.target.value as NonNullable<MemoryRecord['stage']>
                              )
                            }
                            className="text-[11px] font-medium bg-[#F9FAFB] border border-[#E5E7EB] rounded-md px-2 py-0.5 text-[#374151] cursor-pointer"
                          >
                            <option value="new">New</option>
                            <option value="qualified">Qualified</option>
                            <option value="pitched">Pitched</option>
                            <option value="won">Won</option>
                          </select>
                        )}

                        {item.type === 'unresolved' && item.status !== 'resolved' && (
                          <button
                            type="button"
                            onClick={() => handleResolveDecision(item.id)}
                            className="text-[11px] font-medium text-[#111827] underline underline-offset-2 cursor-pointer"
                          >
                            Mark resolved
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 3: PERSONA FILES, ARTIFACTS, OPENAPI CONNECTORS & VAULT      */}
        {/* ================================================================ */}
        {activeTab === 'files' && (
          <div className="space-y-6">
            {/* Human-readable Workspace Files */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>Workspace Files</span>
                </span>
                {selectedFile !== 'dailyNoteMd' && (
                  <button
                    type="button"
                    disabled={savingFile}
                    onClick={handleSaveWorkspaceFile}
                    className="text-xs font-medium text-[#111827] hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    {fileSavedMsg || (savingFile ? 'Saving...' : 'Save file')}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { key: 'memoryMd', label: 'MEMORY.md' },
                    { key: 'identityMd', label: 'IDENTITY.md' },
                    { key: 'soulMd', label: 'SOUL.md' },
                    { key: 'userMd', label: 'USER.md' },
                    { key: 'dailyNoteMd', label: 'Today' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setSelectedFile(f.key)}
                    className={`px-2 py-1 text-[11px] font-mono rounded-md transition-colors cursor-pointer ${
                      selectedFile === f.key
                        ? 'bg-[#111827] text-white'
                        : 'bg-[#F3F4F6] text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={7}
                readOnly={selectedFile === 'dailyNoteMd'}
                value={currentFileContent}
                onChange={(e) =>
                  setFileDrafts((prev) => ({ ...prev, [selectedFile]: e.target.value }))
                }
                className="w-full p-2.5 text-[11px] font-mono leading-relaxed bg-[#FAFAFA] border border-[#E5E7EB] rounded-xl text-[#1F2937] focus:outline-none focus:border-[#111827]"
              />
            </section>

            {/* OpenAPI Connectors + Encrypted Vault (BeaconMail flow) */}
            <section className="pt-4 border-t border-[#F3F4F6] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5">
                  <Plug className="w-3.5 h-3.5" />
                  <span>Connectors & Vault ({connectors.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAddingConnector((v) => !v);
                    setConnFeedback(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:opacity-75 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Connect</span>
                </button>
              </div>

              {connFeedback && (
                <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
                  {connFeedback}
                </div>
              )}

              {addingConnector && (
                <form
                  onSubmit={handleAddConnector}
                  className="p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] space-y-2"
                >
                  <div className="text-[11px] text-[#6B7280] flex items-center gap-1">
                    <KeyRound className="w-3 h-3 shrink-0" />
                    <span>API keys are encrypted in the server Vault—never stored in chat.</span>
                  </div>
                  <input
                    type="url"
                    value={connUrl}
                    onChange={(e) => setConnUrl(e.target.value)}
                    placeholder="OpenAPI JSON URL (https://.../openapi.json)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                    required
                  />
                  <input
                    type="text"
                    value={connName}
                    onChange={(e) => setConnName(e.target.value)}
                    placeholder="Connector name (optional)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                  />
                  <input
                    type="password"
                    value={connKey}
                    onChange={(e) => setConnKey(e.target.value)}
                    placeholder="API key (stored encrypted in Vault)"
                    autoComplete="off"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={connHeader}
                      onChange={(e) => setConnHeader(e.target.value)}
                      placeholder="Header (Authorization)"
                      className="px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg"
                    />
                    <input
                      type="text"
                      value={connPrefix}
                      onChange={(e) => setConnPrefix(e.target.value)}
                      placeholder="Prefix (Bearer )"
                      className="px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg"
                    />
                  </div>
                  <input
                    type="text"
                    value={connRule}
                    onChange={(e) => setConnRule(e.target.value)}
                    placeholder="Standing rule (optional, e.g. Always verify links first)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#111827]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingConnector(false)}
                      className="px-2.5 py-1 text-xs text-[#6B7280] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={connBusy}
                      className="px-3 py-1 text-xs font-medium bg-[#111827] text-white rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      {connBusy ? 'Validating...' : 'Validate & save'}
                    </button>
                  </div>
                </form>
              )}

              {connectors.length === 0 ? (
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  Paste any public OpenAPI spec URL to connect external tools with Vault-encrypted credentials.
                </p>
              ) : (
                <div className="divide-y divide-[#F3F4F6]">
                  {connectors.map((c) => (
                    <div key={c.id} className="py-2.5 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#111827] truncate">{c.name}</div>
                          <div className="text-[11px] text-[#6B7280] font-mono truncate">
                            {c.endpoints.length} endpoints ·{' '}
                            {c.hasSecret ? `Vault ${c.maskedSecret || '••••'}` : 'No key'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteConnector(c.id)}
                          aria-label={`Remove ${c.name}`}
                          className="p-1 text-[#9CA3AF] hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {c.statusCheckNote && (
                        <div className="text-[11px] text-[#4B5563]">{c.statusCheckNote}</div>
                      )}
                      {updatingSecretId === c.id ? (
                        <div className="flex items-center gap-1.5 pt-1">
                          <input
                            type="password"
                            value={newSecretValue}
                            onChange={(e) => setNewSecretValue(e.target.value)}
                            placeholder="New API key"
                            autoComplete="off"
                            className="flex-1 px-2 py-1 text-xs border border-[#D1D5DB] rounded-md"
                          />
                          <button
                            type="button"
                            onClick={() => handleUpdateConnectorSecret(c.id)}
                            className="px-2 py-1 text-xs bg-[#111827] text-white rounded-md cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setUpdatingSecretId(null);
                              setNewSecretValue('');
                            }}
                            className="text-xs text-[#6B7280] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setUpdatingSecretId(c.id)}
                          className="text-[11px] text-[#6B7280] hover:text-[#111827] underline underline-offset-2 cursor-pointer"
                        >
                          {c.hasSecret ? 'Rotate Vault key' : 'Add Vault key'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Downloadable Workspace Artifacts */}
            <section className="pt-4 border-t border-[#F3F4F6] space-y-2.5">
              <span className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>Artifacts ({artifacts.length})</span>
              </span>

              {artifacts.length === 0 ? (
                <p className="text-xs text-[#6B7280]">
                  Substantial content deliverables and scheduled job reports are saved here as downloadable files.
                </p>
              ) : (
                <div className="divide-y divide-[#F3F4F6]">
                  {artifacts.slice(0, 12).map((art) => (
                    <div key={art.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#111827] truncate">{art.title}</div>
                        <div className="text-[11px] text-[#9CA3AF] font-mono tabular-nums">
                          {(art.sizeBytes / 1024).toFixed(1)} KB · {formatRelativeTime(art.createdAt)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthenticatedFile(art.url, art.filename || 'artifact.md').catch(
                            (e) =>
                              setPanelError(e instanceof Error ? e.message : 'Download failed.')
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:underline shrink-0 cursor-pointer"
                      >
                        <span>Download</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Audit Trail */}
            {auditLog.length > 0 && (
              <section className="pt-4 border-t border-[#F3F4F6] space-y-2">
                <span className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Audit Log</span>
                </span>
                <div className="divide-y divide-[#F3F4F6]">
                  {auditLog.slice(0, 8).map((entry) => (
                    <div key={entry.id} className="py-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#111827] truncate">{entry.action}</span>
                        <span className="text-[11px] text-[#6B7280] capitalize shrink-0">
                          {entry.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6B7280] line-clamp-2">{entry.detail}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

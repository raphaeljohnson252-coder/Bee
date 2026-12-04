import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ApprovalRequest,
  AuditEntry,
  CustomConnector,
  GoalItem,
  MemoryRecord,
  PersonaFiles,
  ScheduledJob,
  WorkspaceArtifact,
  WorkspaceSnapshot,
} from '../src/types.ts';
import { getScopedWorkspaceRoot } from './workspaceScope.ts';

function workspacePaths() {
  const root = getScopedWorkspaceRoot();
  return {
    root,
    memoryDir: path.join(root, 'memory'),
    goalsDir: path.join(root, 'goals'),
    artifactsDir: path.join(root, 'artifacts'),
  };
}

const DEFAULT_IDENTITY_MD = `# IDENTITY.md
Name: Leo
Character: Baby lion cub desk companion wearing studio headphones
Vibe: Sharp, warm, direct, proactive, and dependable
`;

const DEFAULT_SOUL_MD = `# SOUL.md — Operating Rules
1. Short delegation, long execution: when the user approves briefly ("Yes", "Go"), execute the full pipeline without turning one word into ten questions.
2. Report results, not process: report outcomes, live links, and what changed—no tool logs or play-by-play filler.
3. Surface only real decisions: bring a blocker only when it is the user's decision, paired with a recommendation and a safe default.
4. One-off becomes standing rule: when told "for all future X, do Y", save it as a standing rule, confirm once, and apply it silently thereafter.
5. Cadence beats prompting: run scheduled jobs reliably on their cadence without re-negotiating daily.
6. Match the user's register: brief, direct, warm answers matched strictly to what was asked.
`;

const DEFAULT_USER_MD = `# USER.md
Owner: Achievers Ai Workspace Owner
Focus: Link verification, client scouting, high-converting content creation, and automated daily workflows.
`;

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function resolveSafeWorkspacePath(relativePath: string): string {
  const root = getScopedWorkspaceRoot();
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Access outside workspace directory is forbidden.');
  }
  return resolved;
}

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || `item-${Date.now()}`;
}

async function ensureFile(filePath: string, defaultContent: string): Promise<void> {
  try {
    await fs.access(filePath);
  } catch {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, defaultContent, 'utf8');
  }
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile<T>(filePath: string, data: T): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

export async function ensureWorkspaceInitialized(): Promise<void> {
  const { root, memoryDir, goalsDir, artifactsDir } = workspacePaths();
  await fs.mkdir(memoryDir, { recursive: true });
  await fs.mkdir(goalsDir, { recursive: true });
  await fs.mkdir(artifactsDir, { recursive: true });

  await ensureFile(path.join(root, 'IDENTITY.md'), DEFAULT_IDENTITY_MD);
  await ensureFile(path.join(root, 'SOUL.md'), DEFAULT_SOUL_MD);
  await ensureFile(path.join(root, 'USER.md'), DEFAULT_USER_MD);
  await ensureFile(path.join(root, 'MEMORY.md'), '# MEMORY.md — Curated Long-Term Memory\n\n_No long-term entries yet._\n');
  await ensureFile(
    path.join(memoryDir, `${todayDateKey()}.md`),
    `# Daily Notes — ${todayDateKey()}\n`
  );
}

/**
 * Compiles structured curated memory records into human-readable MEMORY.md
 * so the user can inspect, export, or edit everything the agent knows.
 */
export async function syncMemoryMarkdown(records: MemoryRecord[]): Promise<string> {
  const sections: Array<{ type: MemoryRecord['type']; heading: string }> = [
    { type: 'standing_rule', heading: 'Standing Rules' },
    { type: 'fact', heading: 'Facts' },
    { type: 'preference', heading: 'Preferences' },
    { type: 'commitment', heading: 'Commitments' },
    { type: 'unresolved', heading: 'Unresolved Decisions' },
    { type: 'client_lead', heading: 'Scouted Clients' },
  ];

  const lines: string[] = ['# MEMORY.md — Curated Long-Term Memory', ''];

  if (records.length === 0) {
    lines.push('_No long-term memory entries recorded yet._');
  } else {
    for (const sec of sections) {
      const items = records.filter((r) => r.type === sec.type);
      if (items.length === 0) continue;
      lines.push(`## ${sec.heading}`);
      for (const r of items) {
        const dateStr = new Date(r.updatedAt).toISOString().slice(0, 10);
        const meta = [
          r.scope ? `scope: ${r.scope}` : '',
          r.stage ? `stage: ${r.stage}` : '',
          r.website ? r.website : '',
          `source: ${r.source}`,
          `recorded: ${dateStr}`,
          r.replaces ? `replaced: "${r.replaces}"` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        lines.push(`- **${r.title}**: ${r.statement} _(${meta})_`);
      }
      lines.push('');
    }
  }

  const { root } = workspacePaths();
  const content = lines.join('\n').trim() + '\n';
  await fs.writeFile(path.join(root, 'MEMORY.md'), content, 'utf8');
  return content;
}

export async function appendDailyNote(line: string): Promise<void> {
  await ensureWorkspaceInitialized();
  const { memoryDir } = workspacePaths();
  const dateKey = todayDateKey();
  const notePath = path.join(memoryDir, `${dateKey}.md`);
  await ensureFile(notePath, `# Daily Notes — ${dateKey}\n`);
  const timeStr = new Date().toTimeString().slice(0, 5);
  await fs.appendFile(notePath, `- [${timeStr}] ${line.trim()}\n`, 'utf8');
}

export async function readPersonaFiles(): Promise<PersonaFiles> {
  await ensureWorkspaceInitialized();
  const { root, memoryDir } = workspacePaths();
  const dateKey = todayDateKey();
  const dailyPath = path.join(memoryDir, `${dateKey}.md`);
  await ensureFile(dailyPath, `# Daily Notes — ${dateKey}\n`);

  const [identityMd, soulMd, userMd, memoryMd, dailyNoteMd] = await Promise.all([
    fs.readFile(path.join(root, 'IDENTITY.md'), 'utf8'),
    fs.readFile(path.join(root, 'SOUL.md'), 'utf8'),
    fs.readFile(path.join(root, 'USER.md'), 'utf8'),
    fs.readFile(path.join(root, 'MEMORY.md'), 'utf8'),
    fs.readFile(dailyPath, 'utf8'),
  ]);

  return {
    identityMd,
    soulMd,
    userMd,
    memoryMd,
    dailyNoteDate: dateKey,
    dailyNoteMd,
  };
}

export async function updatePersonaFile(
  fileKey: 'identityMd' | 'soulMd' | 'userMd' | 'memoryMd',
  content: string
): Promise<PersonaFiles> {
  await ensureWorkspaceInitialized();
  const fileMap: Record<typeof fileKey, string> = {
    identityMd: 'IDENTITY.md',
    soulMd: 'SOUL.md',
    userMd: 'USER.md',
    memoryMd: 'MEMORY.md',
  };
  const target = resolveSafeWorkspacePath(fileMap[fileKey]);
  await fs.writeFile(target, content, 'utf8');
  return readPersonaFiles();
}

export async function readMemoryRecords(): Promise<MemoryRecord[]> {
  await ensureWorkspaceInitialized();
  const { memoryDir } = workspacePaths();
  return readJsonFile<MemoryRecord[]>(path.join(memoryDir, 'records.json'), []);
}

export async function saveMemoryRecords(records: MemoryRecord[]): Promise<MemoryRecord[]> {
  await ensureWorkspaceInitialized();
  const { memoryDir } = workspacePaths();
  const trimmed = records.slice(0, 200);
  await writeJsonFile(path.join(memoryDir, 'records.json'), trimmed);
  await syncMemoryMarkdown(trimmed);
  return trimmed;
}

export async function upsertMemoryRecords(
  incoming: Array<Omit<MemoryRecord, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<{ added: MemoryRecord[]; all: MemoryRecord[] }> {
  const existing = await readMemoryRecords();
  const now = Date.now();
  const added: MemoryRecord[] = [];
  const next = [...existing];

  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i];
    const matchIdx = next.findIndex(
      (r) =>
        r.type === item.type &&
        r.title.trim().toLowerCase() === item.title.trim().toLowerCase()
    );

    if (matchIdx !== -1) {
      const prev = next[matchIdx];
      if (prev.statement.trim() !== item.statement.trim()) {
        const updated: MemoryRecord = {
          ...prev,
          ...item,
          id: prev.id,
          replaces: prev.statement,
          createdAt: prev.createdAt,
          updatedAt: now,
        };
        next[matchIdx] = updated;
        added.push(updated);
      }
    } else {
      const created: MemoryRecord = {
        ...item,
        id: `mem_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        updatedAt: now,
      };
      next.unshift(created);
      added.push(created);
    }
  }

  const saved = await saveMemoryRecords(next);
  return { added, all: saved };
}

export async function readGoals(): Promise<GoalItem[]> {
  await ensureWorkspaceInitialized();
  const { goalsDir } = workspacePaths();
  return readJsonFile<GoalItem[]>(path.join(goalsDir, 'goals.json'), []);
}

export async function saveGoals(goals: GoalItem[]): Promise<GoalItem[]> {
  await ensureWorkspaceInitialized();
  const { goalsDir } = workspacePaths();
  await writeJsonFile(path.join(goalsDir, 'goals.json'), goals);

  // Maintain human-readable GOAL.md per goal slug (Blueprint Page 6-7)
  for (const goal of goals) {
    const safeSlug = slugify(goal.slug || goal.title);
    const goalFolder = resolveSafeWorkspacePath(path.join('goals', safeSlug));
    await fs.mkdir(goalFolder, { recursive: true });
    const md = [
      `# ${goal.title}`,
      '',
      `- **Status**: ${goal.status}`,
      `- **Outcome**: ${goal.outcome}`,
      `- **Cadence**: ${goal.cadence || 'As needed'}`,
      '',
      '## State So Far',
      goal.storyState || '_No state recorded yet._',
      '',
      '## Progress Log',
      ...(goal.progressLog.length > 0
        ? goal.progressLog.map(
            (p) =>
              `- [${new Date(p.timestamp).toISOString().slice(0, 16)}] ${p.summary}${p.evidenceLink ? ` (${p.evidenceLink})` : ''}`
          )
        : ['_No runs logged yet._']),
      '',
    ].join('\n');
    await fs.writeFile(path.join(goalFolder, 'GOAL.md'), md, 'utf8');
  }

  return goals;
}

export async function readSchedules(): Promise<ScheduledJob[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  return readJsonFile<ScheduledJob[]>(path.join(root, 'schedules.json'), []);
}

export async function saveSchedules(schedules: ScheduledJob[]): Promise<ScheduledJob[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  await writeJsonFile(path.join(root, 'schedules.json'), schedules);
  return schedules;
}

export async function readArtifacts(): Promise<WorkspaceArtifact[]> {
  await ensureWorkspaceInitialized();
  const { artifactsDir } = workspacePaths();
  return readJsonFile<WorkspaceArtifact[]>(path.join(artifactsDir, 'index.json'), []);
}

export async function createArtifact(
  title: string,
  content: string,
  extension: 'md' | 'csv' | 'txt' | 'json' = 'md'
): Promise<WorkspaceArtifact> {
  await ensureWorkspaceInitialized();
  const id = `art_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const filename = `${slugify(title)}-${id.slice(-4)}.${extension}`;
  const fullPath = resolveSafeWorkspacePath(path.join('artifacts', filename));
  await fs.writeFile(fullPath, content, 'utf8');

  const mimeMap: Record<typeof extension, string> = {
    md: 'text/markdown; charset=utf-8',
    csv: 'text/csv; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    json: 'application/json; charset=utf-8',
  };

  const artifact: WorkspaceArtifact = {
    id,
    title: title.trim() || 'Workspace Artifact',
    filename,
    mimeType: mimeMap[extension],
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    url: `/api/artifacts/${encodeURIComponent(id)}`,
    createdAt: Date.now(),
  };

  const { artifactsDir } = workspacePaths();
  const existing = await readArtifacts();
  await writeJsonFile(path.join(artifactsDir, 'index.json'), [artifact, ...existing].slice(0, 60));
  return artifact;
}

export async function readArtifactFile(id: string): Promise<{ artifact: WorkspaceArtifact; content: string } | null> {
  const list = await readArtifacts();
  const found = list.find((a) => a.id === id);
  if (!found) return null;
  const fullPath = resolveSafeWorkspacePath(path.join('artifacts', path.basename(found.filename)));
  try {
    const content = await fs.readFile(fullPath, 'utf8');
    return { artifact: found, content };
  } catch {
    return null;
  }
}

export async function readApprovals(): Promise<ApprovalRequest[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  return readJsonFile<ApprovalRequest[]>(path.join(root, 'approvals.json'), []);
}

export async function saveApprovals(approvals: ApprovalRequest[]): Promise<ApprovalRequest[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  const trimmed = approvals.slice(0, 50);
  await writeJsonFile(path.join(root, 'approvals.json'), trimmed);
  return trimmed;
}

export async function readConnectors(): Promise<CustomConnector[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  return readJsonFile<CustomConnector[]>(path.join(root, 'connectors.json'), []);
}

export async function saveConnectors(connectors: CustomConnector[]): Promise<CustomConnector[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  await writeJsonFile(path.join(root, 'connectors.json'), connectors);
  return connectors;
}

export async function readAuditLog(): Promise<AuditEntry[]> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  return readJsonFile<AuditEntry[]>(path.join(root, 'audit.json'), []);
}

export async function appendAuditEntry(entry: Omit<AuditEntry, 'id' | 'timestamp'>): Promise<AuditEntry> {
  const { root } = workspacePaths();
  const list = await readAuditLog();
  const full: AuditEntry = {
    ...entry,
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
  };
  await writeJsonFile(path.join(root, 'audit.json'), [full, ...list].slice(0, 100));
  return full;
}

export async function readProactiveReports(): Promise<WorkspaceSnapshot['proactiveReports']> {
  await ensureWorkspaceInitialized();
  const { root } = workspacePaths();
  return readJsonFile<WorkspaceSnapshot['proactiveReports']>(
    path.join(root, 'proactive_reports.json'),
    []
  );
}

export async function appendProactiveReport(
  report: WorkspaceSnapshot['proactiveReports'][number]
): Promise<void> {
  const { root } = workspacePaths();
  const existing = await readProactiveReports();
  await writeJsonFile(
    path.join(root, 'proactive_reports.json'),
    [report, ...existing].slice(0, 30)
  );
}

export async function getWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  const [files, memory, goals, schedules, artifacts, approvals, connectors, auditLog, proactiveReports] =
    await Promise.all([
      readPersonaFiles(),
      readMemoryRecords(),
      readGoals(),
      readSchedules(),
      readArtifacts(),
      readApprovals(),
      readConnectors(),
      readAuditLog(),
      readProactiveReports(),
    ]);

  return {
    files,
    memory,
    goals,
    schedules,
    artifacts,
    approvals,
    connectors,
    auditLog,
    proactiveReports,
  };
}

export type CompanionMood =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'checking_link'
  | 'scouting'
  | 'creating'
  | 'celebrating'
  | 'error';

export type MediaAspectRatio = '1:1' | '16:9' | '9:16' | '4:3';

export interface GeneratedImageAsset {
  id: string;
  prompt: string;
  aspectRatio: MediaAspectRatio;
  title: string;
  caption: string;
  imageDataUrl?: string;
  svgMarkup?: string;
  provider?: 'flux' | 'vector';
  createdAt: number;
}

export interface GeneratedVideoScene {
  durationSec: number;
  headline: string;
  subline: string;
  captionText: string;
  bgTop: string;
  bgBottom: string;
  accentColor: string;
  secondaryColor: string;
  motionStyle: 'orbit' | 'waves' | 'grid' | 'rays' | 'particles';
  focalShape: 'sphere' | 'prism' | 'rings' | 'horizon' | 'bars';
}

export interface GeneratedVideoReel {
  id: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  title: string;
  caption: string;
  totalDurationSec: number;
  scenes: GeneratedVideoScene[];
  createdAt: number;
}

export interface CompanionActivity {
  mood: CompanionMood;
  headline: string;
  detail: string;
  updatedAt: number;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface LinkTechnicalProbe {
  requestedUrl: string;
  finalUrl: string;
  reachable: boolean;
  statusCode: number | null;
  statusText: string;
  responseTimeMs: number;
  isHttps: boolean;
  redirectCount: number;
  contentType: string;
  title: string;
  metaDescription: string;
  ogTitle: string;
  ogImage: string;
  h1Primary: string;
  h1Count: number;
  hasViewportMeta: boolean;
  hasCanonical: boolean;
  wordCountApprox: number;
  contactSignals: string[];
  h2Headings?: string[];
  extractedText?: string;
  injectionWarning?: string;
  error?: string;
}

export type MemoryRecordType =
  | 'fact'
  | 'preference'
  | 'standing_rule'
  | 'commitment'
  | 'unresolved'
  | 'client_lead';

export interface MemoryRecord {
  id: string;
  type: MemoryRecordType;
  title: string;
  statement: string;
  source: string;
  scope?: string;
  confidence?: 'high' | 'medium';
  replaces?: string;
  trigger?: string;
  exceptions?: string;
  options?: string[];
  recommendation?: string;
  website?: string;
  service?: string;
  outreachPitch?: string;
  stage?: 'new' | 'qualified' | 'pitched' | 'won';
  status?: 'open' | 'resolved';
  createdAt: number;
  updatedAt: number;
}

export interface GoalItem {
  id: string;
  slug: string;
  title: string;
  outcome: string;
  cadence: string;
  storyState: string;
  status: 'active' | 'paused' | 'completed';
  progressLog: Array<{ timestamp: number; summary: string; evidenceLink?: string }>;
  createdAt: number;
  updatedAt: number;
}

export interface ScheduledJob {
  id: string;
  title: string;
  goalId?: string;
  cadenceLabel: string;
  intervalMinutes: number;
  instruction: string;
  enabled: boolean;
  nextRunAt: number;
  lastRunAt?: number;
  lastRunIdempotencyKey?: string;
  lastOutcome?: string;
  createdAt: number;
}

export interface WorkspaceArtifact {
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  createdAt: number;
}

export interface ApprovalRequest {
  id: string;
  actionType: 'send_email' | 'publish' | 'connector_call' | 'delete_data';
  title: string;
  destination: string;
  previewContent: string;
  connectorId?: string;
  payload?: Record<string, unknown>;
  status: 'pending' | 'approved' | 'declined';
  createdAt: number;
  resolvedAt?: number;
  resultNote?: string;
}

export interface AuditEntry {
  id: string;
  action: string;
  destination: string;
  approvalId?: string;
  status: 'approved' | 'declined' | 'executed' | 'failed';
  detail: string;
  timestamp: number;
}

export interface CustomConnector {
  id: string;
  name: string;
  openApiUrl: string;
  baseUrl: string;
  description: string;
  endpoints: Array<{ method: string; path: string; summary: string }>;
  authHeaderName: string;
  authPrefix: string;
  hasSecret: boolean;
  maskedSecret?: string;
  statusCheckNote?: string;
  standingRuleId?: string;
  createdAt: number;
}

export interface PersonaFiles {
  identityMd: string;
  soulMd: string;
  userMd: string;
  memoryMd: string;
  dailyNoteDate: string;
  dailyNoteMd: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  sources?: GroundingSource[];
  inspectedProbes?: LinkTechnicalProbe[];
  savedMemoryCount?: number;
  artifact?: WorkspaceArtifact;
  approvalId?: string;
  isProactiveReport?: boolean;
  generatedImage?: GeneratedImageAsset;
  generatedVideo?: GeneratedVideoReel;
}

export interface ChatThread {
  id: string;
  title: string;
  isMain?: boolean;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceSnapshot {
  files: PersonaFiles;
  memory: MemoryRecord[];
  goals: GoalItem[];
  schedules: ScheduledJob[];
  artifacts: WorkspaceArtifact[];
  approvals: ApprovalRequest[];
  connectors: CustomConnector[];
  auditLog: AuditEntry[];
  proactiveReports: Array<{
    id: string;
    jobTitle: string;
    content: string;
    artifact?: WorkspaceArtifact;
    createdAt: number;
  }>;
}

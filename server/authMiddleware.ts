import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { runWithWorkspaceScope, type WorkspaceContext } from './workspaceScope.js';

interface FirebaseAppletConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string {
  const __dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dir, '..', 'firebase-applet-config.json'),
    path.resolve(__dir, '..', '..', 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      const pid = (parsed.projectId || '').trim();
      if (pid && pid !== 'remixed-project-id') {
        return pid;
      }
    } catch {
      // Try next candidate
    }
  }
  return (process.env.FIREBASE_PROJECT_ID || '').trim();
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

function getAdminAuth() {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration is missing.');
  }
  const adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID });
  return getAuth(adminApp);
}

// Signing key for isolated local preview sessions (in-memory random fallback if unset)
const LOCAL_SIGNING_SECRET =
  process.env.LOCAL_SESSION_SECRET && process.env.LOCAL_SESSION_SECRET.trim().length >= 24
    ? process.env.LOCAL_SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const LOCAL_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function signLocalPayload(sessionId: string, expiresAt: number): string {
  return crypto
    .createHmac('sha256', LOCAL_SIGNING_SECRET)
    .update(`${sessionId}.${expiresAt}`)
    .digest('hex');
}

export function issueLocalSessionToken(): { token: string; expiresAt: number } {
  const sessionId = crypto.randomBytes(16).toString('hex');
  const expiresAt = Date.now() + LOCAL_SESSION_TTL_MS;
  const sig = signLocalPayload(sessionId, expiresAt);
  return {
    token: `local.${sessionId}.${expiresAt}.${sig}`,
    expiresAt,
  };
}

function verifyLocalSessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'local') return null;
  const [, sessionId, expiresStr, providedSig] = parts;
  if (!/^[a-f0-9]{32}$/.test(sessionId)) return null;
  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
  if (!/^[a-f0-9]{64}$/.test(providedSig)) return null;

  const expectedSig = signLocalPayload(sessionId, expiresAt);
  const a = Buffer.from(providedSig, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return `local_${sessionId}`;
}

export interface AuthenticatedRequest extends Request {
  workspace?: WorkspaceContext;
}

export async function requireWorkspaceAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Please sign in to access your Achievers Ai workspace.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  // 1. Server-signed isolated local workspace session token
  if (token.startsWith('local.')) {
    const workspaceKey = verifyLocalSessionToken(token);
    if (!workspaceKey) {
      res.status(401).json({ error: 'Your local session expired. Please refresh or sign in.' });
      return;
    }
    const ctx: WorkspaceContext = {
      workspaceKey,
      uid: null,
      isGuest: true,
    };
    req.workspace = ctx;
    runWithWorkspaceScope(ctx, () => next());
    return;
  }

  // 2. Cryptographically verified Firebase Auth ID token (no IAM required)
  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    const safeUid = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeUid) {
      res.status(401).json({ error: 'Invalid user identity.' });
      return;
    }
    const ctx: WorkspaceContext = {
      workspaceKey: `u_${safeUid}`,
      uid: safeUid,
      isGuest: false,
    };
    req.workspace = ctx;
    runWithWorkspaceScope(ctx, () => next());
  } catch {
    res.status(401).json({
      error: 'Your sign-in session expired or could not be verified. Please sign in again.',
    });
  }
}

export function requireSignedInAccount(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.workspace || req.workspace.isGuest || !req.workspace.uid) {
    res.status(403).json({
      error: 'Please sign in with Google to save private Vault credentials.',
    });
    return;
  }
  next();
}

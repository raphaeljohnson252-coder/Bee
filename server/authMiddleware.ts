import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import { runWithWorkspaceScope, type WorkspaceContext } from './workspaceScope.js';

interface FirebaseAppletConfig {
  projectId?: string;
}

declare const __EMBEDDED_FIREBASE_PROJECT_ID__: string | undefined;

function loadFirebaseProjectId(): string {
  const fromEnv = (process.env.FIREBASE_PROJECT_ID || '').trim();
  if (fromEnv && fromEnv !== 'remixed-project-id') {
    return fromEnv;
  }

  const candidates = [path.resolve(process.cwd(), 'firebase-applet-config.json')];
  try {
    const __dir = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(
      path.resolve(__dir, '..', 'firebase-applet-config.json'),
      path.resolve(__dir, '..', '..', 'firebase-applet-config.json')
    );
  } catch {
    // Ignore if import.meta.url is not a file URL
  }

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

  if (typeof __EMBEDDED_FIREBASE_PROJECT_ID__ === 'string') {
    const embedded = __EMBEDDED_FIREBASE_PROJECT_ID__.trim();
    if (embedded && embedded !== 'remixed-project-id') {
      return embedded;
    }
  }

  return '';
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

// Official Google public X.509 certificate endpoint for Firebase Auth ID tokens
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAt) {
    return certCache.certs;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(GOOGLE_CERTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Firebase signing keys (HTTP ${res.status}).`);
    }

    const certs = (await res.json()) as Record<string, string>;
    if (!certs || typeof certs !== 'object' || Object.keys(certs).length === 0) {
      throw new Error('Firebase signing key response was empty.');
    }

    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 86400) : 3600;

    certCache = {
      certs,
      expiresAt: now + maxAgeSec * 1000,
    };
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

function decodeBase64UrlJson<T>(segment: string): T {
  const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonStr) as T;
}

interface FirebaseJwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface FirebaseJwtPayload {
  aud?: unknown;
  iss?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  auth_time?: unknown;
  email?: unknown;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email?: string }> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration is missing.');
  }

  const segments = idToken.split('.');
  if (segments.length !== 3) {
    throw new Error('Malformed token.');
  }

  const [headerB64, payloadB64, signatureB64] = segments;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new Error('Malformed token segments.');
  }

  const header = decodeBase64UrlJson<FirebaseJwtHeader>(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new Error('Unsupported token signing algorithm or missing key ID.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    // Handle Google key rotation by refreshing certificates once
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem || typeof certPem !== 'string') {
    throw new Error('Unknown token signing key.');
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(signatureB64, 'base64url');
  const isValidSignature = crypto.verify('RSA-SHA256', signingInput, certPem, signature);
  if (!isValidSignature) {
    throw new Error('Invalid token signature.');
  }

  const payload = decodeBase64UrlJson<FirebaseJwtPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - 60) {
    throw new Error('Token has expired.');
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp is invalid.');
  }
  if (
    typeof payload.auth_time === 'number' &&
    (!Number.isFinite(payload.auth_time) || payload.auth_time > nowSec + 300)
  ) {
    throw new Error('Token auth_time is invalid.');
  }
  if (
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    payload.sub.length > 128 ||
    !/^[a-zA-Z0-9_-]+$/.test(payload.sub)
  ) {
    throw new Error('Invalid token subject.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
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

  // 2. Cryptographically verified Firebase Auth ID token (RS256 against Google public certs)
  try {
    const decoded = await verifyFirebaseIdToken(token);
    const ctx: WorkspaceContext = {
      workspaceKey: `u_${decoded.uid}`,
      uid: decoded.uid,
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

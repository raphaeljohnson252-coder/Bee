import { auth } from '../firebase';

interface LocalSessionState {
  token: string;
  expiresAt: number;
}

// Held strictly in JS memory (never persisted to localStorage/sessionStorage)
let localSession: LocalSessionState | null = null;
let inflightLocalSession: Promise<string> | null = null;

export function clearLocalSession(): void {
  localSession = null;
  inflightLocalSession = null;
}

export async function ensureLocalSession(): Promise<string> {
  if (localSession && Date.now() < localSession.expiresAt - 60_000) {
    return localSession.token;
  }
  if (inflightLocalSession) {
    return inflightLocalSession;
  }

  inflightLocalSession = fetch('/api/session/local', { method: 'POST' })
    .then(async (res) => {
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        expiresAt?: number;
        error?: string;
      };
      if (!res.ok || !data.token || !data.expiresAt) {
        throw new Error(data.error || 'Could not start an isolated local workspace session.');
      }
      localSession = { token: data.token, expiresAt: data.expiresAt };
      return data.token;
    })
    .finally(() => {
      inflightLocalSession = null;
    });

  return inflightLocalSession;
}

async function resolveBearerToken(forceRefresh = false): Promise<string | null> {
  if (auth.currentUser) {
    return auth.currentUser.getIdToken(forceRefresh);
  }
  if (localSession && !forceRefresh && Date.now() < localSession.expiresAt - 60_000) {
    return localSession.token;
  }
  return ensureLocalSession();
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await resolveBearerToken(false);
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(input, { ...init, headers });

  if (res.status === 401) {
    if (auth.currentUser) {
      const refreshed = await resolveBearerToken(true);
      if (refreshed) {
        const retryHeaders = new Headers(init.headers);
        retryHeaders.set('Authorization', `Bearer ${refreshed}`);
        return fetch(input, { ...init, headers: retryHeaders });
      }
    } else {
      clearLocalSession();
      const freshLocal = await ensureLocalSession();
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${freshLocal}`);
      return fetch(input, { ...init, headers: retryHeaders });
    }
  }

  return res;
}

export async function downloadAuthenticatedFile(
  url: string,
  fallbackFilename: string
): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) {
    throw new Error('Could not download file right now.');
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

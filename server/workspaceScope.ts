import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface WorkspaceContext {
  workspaceKey: string;
  uid: string | null;
  isGuest: boolean;
}

const BASE_DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'achievers_workspace')
  : path.resolve(process.cwd(), 'agent_workspace');

export const WORKSPACES_BASE = path.join(BASE_DATA_DIR, 'tenants');

const WORKSPACE_KEY_REGEX = /^(?:u_[a-zA-Z0-9_-]{1,128}|local_[a-f0-9]{24,64})$/;

const workspaceStorage = new AsyncLocalStorage<WorkspaceContext>();

export function isValidWorkspaceKey(key: string): boolean {
  return WORKSPACE_KEY_REGEX.test(key);
}

export function runWithWorkspaceScope<T>(ctx: WorkspaceContext, fn: () => T): T {
  if (!isValidWorkspaceKey(ctx.workspaceKey)) {
    throw new Error('Invalid workspace scope identifier.');
  }
  return workspaceStorage.run(ctx, fn);
}

export function getWorkspaceContext(): WorkspaceContext {
  const ctx = workspaceStorage.getStore();
  if (!ctx || !isValidWorkspaceKey(ctx.workspaceKey)) {
    throw new Error('Workspace request is missing an authenticated user scope.');
  }
  return ctx;
}

export function getScopedWorkspaceRoot(): string {
  const ctx = getWorkspaceContext();
  const resolved = path.resolve(WORKSPACES_BASE, ctx.workspaceKey);
  if (!resolved.startsWith(WORKSPACES_BASE + path.sep)) {
    throw new Error('Workspace path boundary violation.');
  }
  return resolved;
}

export async function listExistingWorkspaceKeys(): Promise<string[]> {
  try {
    const entries = await fs.readdir(WORKSPACES_BASE, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && isValidWorkspaceKey(e.name))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

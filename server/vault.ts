import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getScopedWorkspaceRoot, getWorkspaceContext } from './workspaceScope.js';

const MASTER_VAULT_DIR = process.env.VERCEL
  ? path.join('/tmp', 'achievers_workspace', '.vault_master')
  : path.resolve(process.cwd(), 'agent_workspace', '.vault_master');
const MASTER_KEY_FILE = path.join(MASTER_VAULT_DIR, '.master.key');

let cachedMasterKey: Buffer | null = null;

async function getMasterKey(): Promise<Buffer> {
  if (cachedMasterKey) return cachedMasterKey;

  const envSecret = process.env.VAULT_ENCRYPTION_KEY;
  if (envSecret && envSecret.trim().length >= 16) {
    cachedMasterKey = crypto.createHash('sha256').update(envSecret).digest();
    return cachedMasterKey;
  }

  await fs.mkdir(MASTER_VAULT_DIR, { recursive: true, mode: 0o700 });
  try {
    const rawHex = (await fs.readFile(MASTER_KEY_FILE, 'utf8')).trim();
    if (rawHex.length === 64) {
      cachedMasterKey = Buffer.from(rawHex, 'hex');
      return cachedMasterKey;
    }
  } catch {
    // Generate first-run master key
  }

  const generated = crypto.randomBytes(32);
  await fs.writeFile(MASTER_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  cachedMasterKey = generated;
  return cachedMasterKey;
}

async function getTenantEncryptionKey(): Promise<Buffer> {
  const master = await getMasterKey();
  const { workspaceKey } = getWorkspaceContext();
  return crypto.createHmac('sha256', master).update(`vault:${workspaceKey}`).digest();
}

function getTenantVaultPaths(): { vaultDir: string; vaultFile: string } {
  const root = getScopedWorkspaceRoot();
  const vaultDir = path.join(root, '.vault');
  return {
    vaultDir,
    vaultFile: path.join(vaultDir, 'secrets.enc.json'),
  };
}

interface EncryptedRecord {
  iv: string;
  tag: string;
  ciphertext: string;
  masked: string;
  updatedAt: number;
}

async function readVaultMap(): Promise<Record<string, EncryptedRecord>> {
  const { vaultFile } = getTenantVaultPaths();
  try {
    const raw = await fs.readFile(vaultFile, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeVaultMap(map: Record<string, EncryptedRecord>): Promise<void> {
  const { vaultDir, vaultFile } = getTenantVaultPaths();
  await fs.mkdir(vaultDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(vaultFile, JSON.stringify(map, null, 2), { mode: 0o600 });
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

export async function storeVaultSecret(secretId: string, plaintext: string): Promise<string> {
  const safeId = secretId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid secret identifier.');

  const key = await getTenantEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext.trim(), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const masked = maskSecret(plaintext);

  const map = await readVaultMap();
  map[safeId] = {
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
    masked,
    updatedAt: Date.now(),
  };
  await writeVaultMap(map);
  return masked;
}

export async function readVaultSecret(secretId: string): Promise<string | null> {
  const safeId = secretId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return null;

  const map = await readVaultMap();
  const record = map[safeId];
  if (!record) return null;

  const key = await getTenantEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(record.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(record.tag, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(record.ciphertext, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export async function deleteVaultSecret(secretId: string): Promise<void> {
  const safeId = secretId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  const map = await readVaultMap();
  if (safeId in map) {
    delete map[safeId];
    await writeVaultMap(map);
  }
}

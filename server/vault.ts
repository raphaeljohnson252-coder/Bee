import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const VAULT_DIR = path.resolve(process.cwd(), 'agent_workspace', '.vault');
const VAULT_FILE = path.join(VAULT_DIR, 'secrets.enc.json');
const KEY_FILE = path.join(VAULT_DIR, '.master.key');

let cachedMasterKey: Buffer | null = null;

async function getMasterKey(): Promise<Buffer> {
  if (cachedMasterKey) return cachedMasterKey;

  const envSecret = process.env.VAULT_ENCRYPTION_KEY;
  if (envSecret && envSecret.trim().length >= 16) {
    cachedMasterKey = crypto.createHash('sha256').update(envSecret).digest();
    return cachedMasterKey;
  }

  await fs.mkdir(VAULT_DIR, { recursive: true, mode: 0o700 });
  try {
    const rawHex = (await fs.readFile(KEY_FILE, 'utf8')).trim();
    if (rawHex.length === 64) {
      cachedMasterKey = Buffer.from(rawHex, 'hex');
      return cachedMasterKey;
    }
  } catch {
    // Generate first-run local vault key
  }

  const generated = crypto.randomBytes(32);
  await fs.writeFile(KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  cachedMasterKey = generated;
  return cachedMasterKey;
}

interface EncryptedRecord {
  iv: string;
  tag: string;
  ciphertext: string;
  masked: string;
  updatedAt: number;
}

async function readVaultMap(): Promise<Record<string, EncryptedRecord>> {
  try {
    const raw = await fs.readFile(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeVaultMap(map: Record<string, EncryptedRecord>): Promise<void> {
  await fs.mkdir(VAULT_DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(VAULT_FILE, JSON.stringify(map, null, 2), { mode: 0o600 });
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

export async function storeVaultSecret(secretId: string, plaintext: string): Promise<string> {
  const safeId = secretId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid secret identifier.');

  const key = await getMasterKey();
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

  const key = await getMasterKey();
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

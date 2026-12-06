import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);
let cachedKey: Buffer | null = null;
let warnedWeakKey = false;

function resolveSecretFilePath(): string {
  const dbPath = process.env.CDC_DB_PATH || path.join(process.cwd(), 'data', 'cdc-media.db');
  return path.join(path.dirname(dbPath), '.cdc-server-secret');
}

function getSecretKey(): Buffer {
  const envKey = process.env.CDC_ENCRYPTION_KEY?.trim();
  if (envKey && envKey.length >= 8) {
    if (envKey.length < 16 && !warnedWeakKey) {
      warnedWeakKey = true;
      console.warn('[security] CDC_ENCRYPTION_KEY tiene menos de 16 caracteres; usa una clave aleatoria más robusta en producción.');
    }
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (cachedKey) return cachedKey;

  const secretPath = resolveSecretFilePath();
  try {
    if (fs.existsSync(secretPath)) {
      const hex = fs.readFileSync(secretPath, 'utf8').trim();
      if (/^[a-fA-F0-9]{64}$/.test(hex)) {
        cachedKey = Buffer.from(hex, 'hex');
        return cachedKey;
      }
    }
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(secretPath, generated.toString('hex'), { mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch {
    cachedKey = EPHEMERAL_FALLBACK_KEY;
    return cachedKey;
  }
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function encryptSecret(plaintext: string): string {
  const key = getSecretKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string): string {
  try {
    const parts = payload.split(':');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, encHex] = parts;
    const key = getSecretKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export interface SignedTokenPayload {
  sub: string;
  email: string;
  exp: number;
  jti: string;
}

export function signSessionToken(userId: string, email: string, ttlHours = 24): string {
  const payload: SignedTokenPayload = {
    sub: userId,
    email,
    exp: Date.now() + ttlHours * 3600 * 1000,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSecretKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SignedTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSecretKey())
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedTokenPayload;
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { getEnvConfig } from '../../shared/configs/env-configs';

const ALGORITHM = 'aes-256-gcm';
const VERSION_PREFIX = 'v1:';
const KEY_INFO = 'logdash:ingest-key-encryption:v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface EncryptedIngestKey {
  valueHash: string;
  encryptedValue: string;
}

export function hashIngestKeyValue(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function encryptIngestKeyValue(value: string): EncryptedIngestKey {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, deriveKey(), iv, { authTagLength: AUTH_TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);

  return {
    valueHash: hashIngestKeyValue(value),
    encryptedValue: `${VERSION_PREFIX}${sealed.toString('base64url')}`,
  };
}

export function decryptIngestKeyValue(encryptedValue: string | undefined): string {
  if (!encryptedValue?.startsWith(VERSION_PREFIX)) {
    throw new Error('The ingest key has no readable encrypted value');
  }

  const sealed = Buffer.from(encryptedValue.slice(VERSION_PREFIX.length), 'base64url');
  const key = deriveKey();

  try {
    const decipher = createDecipheriv(ALGORITHM, key, sealed.subarray(0, IV_BYTES), {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + AUTH_TAG_BYTES));

    return Buffer.concat([
      decipher.update(sealed.subarray(IV_BYTES + AUTH_TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new Error('The ingest key cannot be decrypted: wrong secret or changed ciphertext');
  }
}

function deriveKey(): Buffer {
  return Buffer.from(
    hkdfSync('sha256', getEnvConfig().personalApiKey.hmacSecret, '', KEY_INFO, KEY_BYTES),
  );
}

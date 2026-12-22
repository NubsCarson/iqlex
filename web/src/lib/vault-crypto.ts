/**
 * Client-side WebCrypto helper for zero-knowledge encrypted vaults.
 * Uses PBKDF2-SHA256 key derivation and AES-256-GCM authenticated encryption
 * via the standard Web Crypto API (crypto.subtle), wire-compatible with the
 * server's EncryptedVaultEnvelope format.
 */

export const VAULT_KDF_ITERATIONS = 120_000;
export const VAULT_KEY_BITS = 256;
export const VAULT_SALT_BYTES = 16;
export const VAULT_IV_BYTES = 12;
export const VAULT_TAG_BYTES = 16;

export interface VaultCipherPayload {
  cipher: 'aes-256-gcm';
  ivHex: string;
  authTagHex: string;
  ciphertextB64: string;
}

export interface VaultKeyWrapEnvelope {
  saltHex: string;
  iterations: number;
  keyWrapIvHex: string;
  keyWrapTagHex: string;
  wrappedDekB64: string;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle API is unavailable in this environment.');
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return globalThis.btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = globalThis.atob(b64.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function generateSalt(length = VAULT_SALT_BYTES): Uint8Array {
  const salt = new Uint8Array(length);
  globalThis.crypto.getRandomValues(salt);
  return salt;
}

export function generateIv(length = VAULT_IV_BYTES): Uint8Array {
  const iv = new Uint8Array(length);
  globalThis.crypto.getRandomValues(iv);
  return iv;
}

export async function deriveVaultKey(
  passphrase: string,
  salt: Uint8Array | string,
  iterations = VAULT_KDF_ITERATIONS,
  extractable = false,
): Promise<CryptoKey> {
  if (!passphrase) {
    throw new Error('Passphrase is required for vault key derivation.');
  }
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const saltBytes = typeof salt === 'string' ? hexToBytes(salt) : salt;

  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(passphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: VAULT_KEY_BITS,
    },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

export async function importRawAesKey(
  rawKey: Uint8Array,
  extractable = false,
): Promise<CryptoKey> {
  if (rawKey.byteLength !== VAULT_KEY_BITS / 8) {
    throw new Error(`AES-256 key must be exactly ${VAULT_KEY_BITS / 8} bytes.`);
  }
  const subtle = getSubtle();
  return subtle.importKey(
    'raw',
    toArrayBuffer(rawKey),
    { name: 'AES-GCM', length: VAULT_KEY_BITS },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptVaultBytes(
  key: CryptoKey,
  plaintext: Uint8Array,
  aad?: string,
  iv: Uint8Array = generateIv(),
): Promise<VaultCipherPayload> {
  const subtle = getSubtle();
  const params: AesGcmParams = {
    name: 'AES-GCM',
    iv: toArrayBuffer(iv),
    tagLength: VAULT_TAG_BYTES * 8,
  };
  if (aad) {
    params.additionalData = toArrayBuffer(new TextEncoder().encode(aad));
  }

  const sealed = new Uint8Array(await subtle.encrypt(params, key, toArrayBuffer(plaintext)));
  const splitAt = sealed.byteLength - VAULT_TAG_BYTES;
  const ciphertext = sealed.subarray(0, splitAt);
  const authTag = sealed.subarray(splitAt);

  return {
    cipher: 'aes-256-gcm',
    ivHex: bytesToHex(iv),
    authTagHex: bytesToHex(authTag),
    ciphertextB64: bytesToBase64(ciphertext),
  };
}

export async function decryptVaultBytes(
  key: CryptoKey,
  payload: VaultCipherPayload,
  aad?: string,
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const iv = hexToBytes(payload.ivHex);
  const authTag = hexToBytes(payload.authTagHex);
  const ciphertext = base64ToBytes(payload.ciphertextB64);

  const combined = new Uint8Array(ciphertext.byteLength + authTag.byteLength);
  combined.set(ciphertext, 0);
  combined.set(authTag, ciphertext.byteLength);

  const params: AesGcmParams = {
    name: 'AES-GCM',
    iv: toArrayBuffer(iv),
    tagLength: VAULT_TAG_BYTES * 8,
  };
  if (aad) {
    params.additionalData = toArrayBuffer(new TextEncoder().encode(aad));
  }

  const plainBuffer = await subtle.decrypt(params, key, toArrayBuffer(combined));
  return new Uint8Array(plainBuffer);
}

export async function encryptVaultJson<T>(
  key: CryptoKey,
  value: T,
  aad?: string,
): Promise<VaultCipherPayload> {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  return encryptVaultBytes(key, encoded, aad);
}

export async function decryptVaultJson<T>(
  key: CryptoKey,
  payload: VaultCipherPayload,
  aad?: string,
): Promise<T> {
  const plainBytes = await decryptVaultBytes(key, payload, aad);
  const text = new TextDecoder().decode(plainBytes);
  return JSON.parse(text) as T;
}

export async function unwrapVaultDekWithPassphrase(
  passphrase: string,
  envelope: VaultKeyWrapEnvelope,
  serverId: string,
): Promise<CryptoKey> {
  const kek = await deriveVaultKey(passphrase, envelope.saltHex, envelope.iterations);
  const rawDek = await decryptVaultBytes(
    kek,
    {
      cipher: 'aes-256-gcm',
      ivHex: envelope.keyWrapIvHex,
      authTagHex: envelope.keyWrapTagHex,
      ciphertextB64: envelope.wrappedDekB64,
    },
    `iqlex-vault-dek:${serverId}`,
  );
  return importRawAesKey(rawDek);
}

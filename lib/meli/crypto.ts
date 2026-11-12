import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export type EncryptedValue = {
  encrypted: Buffer;
  iv: Buffer;
  tag: Buffer;
  keyVersion: number;
};

function encryptionKey() {
  const raw = process.env.MELI_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("MELI_TOKEN_ENCRYPTION_KEY no configurado.");
  const key = /^[a-f\d]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("MELI_TOKEN_ENCRYPTION_KEY debe contener exactamente 32 bytes.");
  }
  return key;
}

export function encryptSecret(value: string): EncryptedValue {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { encrypted, iv, tag: cipher.getAuthTag(), keyVersion: 1 };
}

export function decryptSecret(encrypted: Buffer, iv: Buffer, tag: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function hashOAuthState(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function createPkcePair() {
  const verifier = randomBytes(64).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  return { verifier, challenge };
}

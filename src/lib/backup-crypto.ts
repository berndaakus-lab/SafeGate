import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

// Encrypts backup files at rest with AES-256-GCM, using the BACKUP_KEY
// environment variable. File layout: "VGB1" + 12-byte IV + 16-byte auth tag +
// ciphertext. Without BACKUP_KEY backups are stored unencrypted (and the
// Backups page says so); a key that is set but too short is an error.
//
// The key is only ever on the server. Downloads are decrypted for the
// logged-in superadmin, so downloaded files are ordinary .json.gz files.
// If BACKUP_KEY is lost or changed, encrypted backups cannot be opened.

const MAGIC = Buffer.from("VGB1");
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const MIN_KEY_LENGTH = 16;

export type EncryptionStatus = "on" | "off" | "weak";

export function encryptionStatus(): EncryptionStatus {
  const secret = process.env.BACKUP_KEY;
  if (!secret) return "off";
  return secret.length < MIN_KEY_LENGTH ? "weak" : "on";
}

let cached: { secret: string; key: Buffer } | null = null;

function getKey(): Buffer | null {
  const secret = process.env.BACKUP_KEY;
  if (!secret) return null;
  if (secret.length < MIN_KEY_LENGTH) {
    throw new Error(`BACKUP_KEY is too short (use at least ${MIN_KEY_LENGTH} characters)`);
  }
  if (cached?.secret !== secret) {
    cached = { secret, key: scryptSync(secret, "verifygate-backup-v1", 32) };
  }
  return cached.key;
}

export function isEncrypted(file: Buffer) {
  return file.length > MAGIC.length && file.subarray(0, MAGIC.length).equals(MAGIC);
}

/** Returns the encrypted bytes, or null when no BACKUP_KEY is set. */
export function encryptBackup(plain: Buffer): Buffer | null {
  const key = getKey();
  if (!key) return null;
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

/** Returns the original bytes of an encrypted backup (throws if the key is missing or wrong). */
export function decryptBackup(file: Buffer): Buffer {
  const key = getKey();
  if (!key) throw new Error("This backup is encrypted but BACKUP_KEY is not set");
  const iv = file.subarray(MAGIC.length, MAGIC.length + IV_LENGTH);
  const tag = file.subarray(MAGIC.length + IV_LENGTH, MAGIC.length + IV_LENGTH + TAG_LENGTH);
  const body = file.subarray(MAGIC.length + IV_LENGTH + TAG_LENGTH);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error("Could not decrypt this backup (is BACKUP_KEY the same one it was made with?)");
  }
}

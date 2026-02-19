import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual
} from "node:crypto";
import type { DailyCommitRecord, EncryptedProfileBlob, ProfileId } from "./types";

export function randomBase64(bytes: number): string {
  return randomBytes(bytes).toString("base64");
}

export function deriveProfileKey(masterKey: Buffer, profileId: ProfileId): Buffer {
  return Buffer.from(
    hkdfSync("sha256", masterKey, Buffer.from(profileId), Buffer.from("profile-key"), 32)
  );
}

export function deriveCommitKey(masterKey: Buffer): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      masterKey,
      Buffer.from("commit"),
      Buffer.from("daily-choice"),
      32
    )
  );
}

export function encryptProfilePayload(
  profileKey: Buffer,
  plaintext: Buffer,
  aad: string
): EncryptedProfileBlob {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", profileKey, nonce);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    version: 1,
    nonce: nonce.toString("base64"),
    aad,
    ciphertext: ciphertext.toString("base64"),
    tag: tag.toString("base64")
  };
}

export function decryptProfilePayload(profileKey: Buffer, blob: EncryptedProfileBlob): Buffer {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    profileKey,
    Buffer.from(blob.nonce, "base64")
  );
  decipher.setAAD(Buffer.from(blob.aad));
  decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, "base64")),
    decipher.final()
  ]);

  return plaintext;
}

function commitInput(day: string, choice: 0 | 1, salt: string): string {
  return `${day}|${choice}|${salt}`;
}

export function signDailyCommit(
  commitKey: Buffer,
  payload: Pick<DailyCommitRecord, "day" | "choice" | "salt">
): string {
  const hmac = createHmac("sha256", commitKey);
  hmac.update(commitInput(payload.day, payload.choice, payload.salt));
  return hmac.digest("hex");
}

export function verifyDailyCommit(commitKey: Buffer, record: DailyCommitRecord): boolean {
  const expected = signDailyCommit(commitKey, record);
  const actual = record.commit;

  if (actual.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex"));
}

export function chooseBitFromRandom(): 0 | 1 {
  const r = randomBytes(32);
  const first = r[0] ?? 0;
  return (first & 1) as 0 | 1;
}

export function stableTextHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

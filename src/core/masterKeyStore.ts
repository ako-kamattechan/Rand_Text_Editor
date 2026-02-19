import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { randomBytes } from "node:crypto";

interface KeytarLike {
  getPassword(service: string, account: string): Promise<string | null>;
  setPassword(service: string, account: string, password: string): Promise<void>;
}

const SERVICE = "DailyLockNotepad/master";
const ACCOUNT = "master";
const FALLBACK_KEY_FILE = "master.key";

export class MasterKeyStore {
  constructor(
    private readonly appDataDir: string,
    private readonly keytarOverride: KeytarLike | null = null
  ) {}

  private async resolveKeytar(): Promise<KeytarLike | null> {
    if (this.keytarOverride) {
      return this.keytarOverride;
    }

    try {
      const imported = (await import("keytar")) as unknown as KeytarLike;
      return imported;
    } catch {
      return null;
    }
  }

  async getOrCreateMasterKey(): Promise<Buffer> {
    const keytar = await this.resolveKeytar();

    if (keytar) {
      const existing = await keytar.getPassword(SERVICE, ACCOUNT);
      if (existing) {
        return Buffer.from(existing, "base64");
      }

      const key = randomBytes(32);
      await keytar.setPassword(SERVICE, ACCOUNT, key.toString("base64"));
      return key;
    }

    await mkdir(this.appDataDir, { recursive: true });
    const fallbackPath = path.join(this.appDataDir, FALLBACK_KEY_FILE);
    try {
      const existing = await readFile(fallbackPath, "utf8");
      return Buffer.from(existing.trim(), "base64");
    } catch {
      const key = randomBytes(32);
      await writeFile(fallbackPath, key.toString("base64"), "utf8");
      return key;
    }
  }
}

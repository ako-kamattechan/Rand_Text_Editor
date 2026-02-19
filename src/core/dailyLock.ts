import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { chooseBitFromRandom, deriveCommitKey, randomBase64, signDailyCommit, verifyDailyCommit } from "./crypto";
import { getMexicoCityDayKey } from "./time";
import type { DailyCommitRecord, ProfileId } from "./types";

const META_FILE = "meta.json";

export interface DailyChoiceResult {
  day: string;
  profileId: ProfileId;
  regenerated: boolean;
}

function choiceToProfile(choice: 0 | 1): ProfileId {
  return choice === 0 ? "p0" : "p1";
}

export class DailyLockService {
  constructor(private readonly appDataDir: string) {}

  private metaPath(): string {
    return path.join(this.appDataDir, META_FILE);
  }

  private async readMeta(): Promise<DailyCommitRecord | null> {
    try {
      const raw = await readFile(this.metaPath(), "utf8");
      const parsed = JSON.parse(raw) as DailyCommitRecord;
      if (
        typeof parsed.day === "string" &&
        (parsed.choice === 0 || parsed.choice === 1) &&
        typeof parsed.salt === "string" &&
        typeof parsed.commit === "string"
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async writeMeta(record: DailyCommitRecord): Promise<void> {
    await mkdir(this.appDataDir, { recursive: true });
    await writeFile(this.metaPath(), JSON.stringify(record, null, 2), "utf8");
  }

  private createRecord(day: string, commitKey: Buffer, warning?: string): DailyCommitRecord {
    const choice = chooseBitFromRandom();
    const salt = randomBase64(16);
    const record: DailyCommitRecord = {
      day,
      choice,
      salt,
      commit: signDailyCommit(commitKey, { day, choice, salt })
    };

    if (warning) {
      record.warning = warning;
    }

    return record;
  }

  async resolve(masterKey: Buffer, now: Date = new Date()): Promise<DailyChoiceResult> {
    const day = getMexicoCityDayKey(now);
    const commitKey = deriveCommitKey(masterKey);
    const existing = await this.readMeta();

    if (existing && existing.day === day && verifyDailyCommit(commitKey, existing)) {
      return {
        day,
        profileId: choiceToProfile(existing.choice),
        regenerated: false
      };
    }

    const warning =
      existing && existing.day === day
        ? "Invalid commit detected. Daily selection regenerated."
        : undefined;

    const next = this.createRecord(day, commitKey, warning);
    await this.writeMeta(next);

    return {
      day,
      profileId: choiceToProfile(next.choice),
      regenerated: Boolean(warning)
    };
  }

  async peekDay(now: Date = new Date()): Promise<string> {
    return getMexicoCityDayKey(now);
  }
}

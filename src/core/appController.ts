import { mkdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { DailyLockService } from "./dailyLock";
import { MasterKeyStore } from "./masterKeyStore";
import { ProfileRepository } from "./profileRepository";
import { getMexicoCityDayKey } from "./time";
import type { AppState, DocumentRecord, DocumentSummary, ProfileId, SessionState, TreeCache } from "./types";

export class AppController {
  private activeProfile: ProfileId | null = null;
  private currentDay: string | null = null;
  private repository: ProfileRepository | null = null;

  constructor(
    private readonly appDataDir: string,
    private readonly masterKeyStore = new MasterKeyStore(appDataDir),
    private readonly dailyLock = new DailyLockService(appDataDir)
  ) {}

  async initialize(now: Date = new Date()): Promise<AppState> {
    await mkdir(this.appDataDir, { recursive: true });

    const masterKey = await this.masterKeyStore.getOrCreateMasterKey();
    const resolved = await this.dailyLock.resolve(masterKey, now);

    this.activeProfile = resolved.profileId;
    this.currentDay = resolved.day;
    this.repository = await ProfileRepository.open(this.appDataDir, resolved.profileId, masterKey);

    return {
      day: resolved.day,
      activeProfile: resolved.profileId,
      lockedMessage: "Profile locked today"
    };
  }

  getState(): AppState {
    if (!this.activeProfile || !this.currentDay) {
      throw new Error("Controller not initialized");
    }

    return {
      day: this.currentDay,
      activeProfile: this.activeProfile,
      lockedMessage: "Profile locked today"
    };
  }

  private repo(): ProfileRepository {
    if (!this.repository) {
      throw new Error("Profile repository not loaded");
    }
    return this.repository;
  }

  assertActiveProfile(profileId: ProfileId): void {
    if (profileId !== this.activeProfile) {
      throw new Error("Inactive profile access blocked");
    }
  }

  listDocuments(): DocumentSummary[] {
    return this.repo().listDocuments();
  }

  getDocument(id: string): DocumentRecord | null {
    return this.repo().getDocument(id);
  }

  getFirstDocument(): DocumentRecord | null {
    return this.repo().getFirstDocument();
  }

  createDocument(title: string): DocumentRecord {
    return this.repo().createDocument(title);
  }

  async saveDocument(doc: Pick<DocumentRecord, "id" | "title" | "bodyText" | "bodyTreeCacheJson">): Promise<DocumentRecord> {
    const saved = this.repo().upsertDocument(doc);
    await this.repo().flush();
    return saved;
  }

  stageDocument(doc: Pick<DocumentRecord, "id" | "title" | "bodyText" | "bodyTreeCacheJson">): DocumentRecord {
    return this.repo().upsertDocument(doc);
  }

  searchWithinDocument(docId: string, query: string): number {
    return this.repo().searchInDocument(docId, query).hits.length;
  }

  getSession(): SessionState {
    return this.repo().getSession();
  }

  async setSession(state: SessionState): Promise<void> {
    this.repo().setSession(state);
    await this.repo().flush();
  }

  async flush(): Promise<void> {
    if (this.repository) {
      await this.repository.flush();
    }
  }

  shouldRollover(now: Date = new Date()): boolean {
    if (!this.currentDay) {
      return false;
    }
    return getMexicoCityDayKey(now) !== this.currentDay;
  }

  async exportDocument(docId: string, outputPath: string): Promise<void> {
    const doc = this.repo().getDocument(docId);
    if (!doc) {
      throw new Error("Document not found");
    }

    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, doc.bodyText, "utf8");
  }

  getTreeCache(docId: string): TreeCache {
    const doc = this.repo().getDocument(docId);
    if (!doc) {
      return { nodes: [], misc: [] };
    }

    try {
      return JSON.parse(doc.bodyTreeCacheJson) as TreeCache;
    } catch {
      return { nodes: [], misc: [] };
    }
  }
}

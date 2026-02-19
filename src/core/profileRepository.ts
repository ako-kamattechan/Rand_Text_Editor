import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { nanoid } from "nanoid";
import { decryptProfilePayload, deriveProfileKey, encryptProfilePayload } from "./crypto";
import type {
  DocumentRecord,
  DocumentSummary,
  EncryptedProfileBlob,
  ProfileId,
  ProfilePayload,
  SearchResult,
  SessionState,
  SnapshotRecord,
  TreeCache
} from "./types";

const PROFILE_DIR = "profiles";
const SNAPSHOT_INTERVAL_MS = 60_000;
const SNAPSHOT_LIMIT = 120;

function nowIso(): string {
  return new Date().toISOString();
}

function defaultTreeCache(): string {
  const cache: TreeCache = { nodes: [], misc: [] };
  return JSON.stringify(cache);
}

function defaultDocument(): DocumentRecord {
  return {
    id: nanoid(),
    title: "Untitled",
    updatedAt: nowIso(),
    bodyText: "",
    bodyTreeCacheJson: defaultTreeCache()
  };
}

function defaultPayload(): ProfilePayload {
  return {
    version: 1,
    documents: [defaultDocument()],
    settings: {
      session: {
        docId: null,
        cursorOffset: 0
      } satisfies SessionState
    },
    snapshots: []
  };
}

function parsePayload(raw: string): ProfilePayload {
  const parsed = JSON.parse(raw) as ProfilePayload;

  if (!Array.isArray(parsed.documents) || !Array.isArray(parsed.snapshots)) {
    throw new Error("Invalid profile payload");
  }

  parsed.settings ??= {};
  parsed.version = 1;

  return parsed;
}

export class ProfileRepository {
  private payload: ProfilePayload;
  private readonly key: Buffer;
  private readonly filePath: string;

  private constructor(
    private readonly baseDir: string,
    private readonly profileId: ProfileId,
    masterKey: Buffer,
    payload: ProfilePayload
  ) {
    this.payload = payload;
    this.key = deriveProfileKey(masterKey, profileId);
    this.filePath = path.join(baseDir, PROFILE_DIR, `${profileId}.db.enc`);
  }

  static async open(
    baseDir: string,
    profileId: ProfileId,
    masterKey: Buffer
  ): Promise<ProfileRepository> {
    const profilePath = path.join(baseDir, PROFILE_DIR);
    await mkdir(profilePath, { recursive: true });

    const filePath = path.join(profilePath, `${profileId}.db.enc`);
    try {
      const raw = await readFile(filePath, "utf8");
      const blob = JSON.parse(raw) as EncryptedProfileBlob;
      const key = deriveProfileKey(masterKey, profileId);
      const plaintext = decryptProfilePayload(key, blob);
      const payload = parsePayload(plaintext.toString("utf8"));
      return new ProfileRepository(baseDir, profileId, masterKey, payload);
    } catch {
      const repo = new ProfileRepository(baseDir, profileId, masterKey, defaultPayload());
      await repo.flush();
      return repo;
    }
  }

  getProfileId(): ProfileId {
    return this.profileId;
  }

  listDocuments(): DocumentSummary[] {
    return [...this.payload.documents]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((doc) => ({ id: doc.id, title: doc.title, updatedAt: doc.updatedAt }));
  }

  getDocument(id: string): DocumentRecord | null {
    const doc = this.payload.documents.find((candidate) => candidate.id === id);
    return doc ? { ...doc } : null;
  }

  getFirstDocument(): DocumentRecord | null {
    const [doc] = this.payload.documents;
    return doc ? { ...doc } : null;
  }

  createDocument(title: string): DocumentRecord {
    const doc: DocumentRecord = {
      id: nanoid(),
      title: title.trim() || "Untitled",
      updatedAt: nowIso(),
      bodyText: "",
      bodyTreeCacheJson: defaultTreeCache()
    };
    this.payload.documents.unshift(doc);
    return { ...doc };
  }

  upsertDocument(input: Pick<DocumentRecord, "id" | "title" | "bodyText" | "bodyTreeCacheJson">): DocumentRecord {
    const existing = this.payload.documents.find((doc) => doc.id === input.id);
    const updatedAt = nowIso();

    if (!existing) {
      const created: DocumentRecord = {
        id: input.id,
        title: input.title.trim() || "Untitled",
        bodyText: input.bodyText,
        bodyTreeCacheJson: input.bodyTreeCacheJson,
        updatedAt
      };
      this.payload.documents.unshift(created);
      this.maybeSnapshot(created.id, created.bodyText, updatedAt);
      return { ...created };
    }

    existing.title = input.title.trim() || existing.title;
    existing.bodyText = input.bodyText;
    existing.bodyTreeCacheJson = input.bodyTreeCacheJson;
    existing.updatedAt = updatedAt;
    this.maybeSnapshot(existing.id, existing.bodyText, updatedAt);
    return { ...existing };
  }

  searchInDocument(id: string, query: string): SearchResult {
    const doc = this.payload.documents.find((candidate) => candidate.id === id);
    if (!doc || !query.trim()) {
      return { query, hits: [] };
    }

    const hits: number[] = [];
    let cursor = 0;
    while (cursor < doc.bodyText.length) {
      const index = doc.bodyText.toLowerCase().indexOf(query.toLowerCase(), cursor);
      if (index < 0) {
        break;
      }
      hits.push(index);
      cursor = index + Math.max(query.length, 1);
    }

    return { query, hits };
  }

  getSession(): SessionState {
    const session = this.payload.settings.session as SessionState | undefined;
    return {
      docId: session?.docId ?? null,
      cursorOffset: session?.cursorOffset ?? 0
    };
  }

  setSession(state: SessionState): void {
    this.payload.settings.session = {
      docId: state.docId,
      cursorOffset: state.cursorOffset
    } satisfies SessionState;
  }

  private maybeSnapshot(docId: string, bodyText: string, tsIso: string): void {
    const last = [...this.payload.snapshots]
      .reverse()
      .find((snapshot) => snapshot.docId === docId);

    const nextTs = Date.parse(tsIso);
    const lastTs = last ? Date.parse(last.ts) : 0;
    if (last && Number.isFinite(lastTs) && nextTs - lastTs < SNAPSHOT_INTERVAL_MS) {
      return;
    }

    const snapshot: SnapshotRecord = {
      docId,
      ts: tsIso,
      bodyText
    };

    this.payload.snapshots.push(snapshot);
    if (this.payload.snapshots.length > SNAPSHOT_LIMIT) {
      this.payload.snapshots = this.payload.snapshots.slice(-SNAPSHOT_LIMIT);
    }
  }

  async flush(): Promise<void> {
    const plain = Buffer.from(JSON.stringify(this.payload), "utf8");
    const aad = `${this.profileId}|v1`;
    const blob = encryptProfilePayload(this.key, plain, aad);
    await mkdir(path.dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(blob), "utf8");
  }
}

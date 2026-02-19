export type ProfileId = "p0" | "p1";

export interface DailyCommitRecord {
  day: string;
  choice: 0 | 1;
  salt: string;
  commit: string;
  warning?: string;
}

export interface EncryptedProfileBlob {
  version: 1;
  nonce: string;
  aad: string;
  ciphertext: string;
  tag: string;
}

export interface BucketSpan {
  lineStart: number;
  lineEnd: number;
}

export interface TreeNode {
  id: string;
  title: string;
  indent: number;
  lineStart: number;
  children: TreeNode[];
  bucket: BucketSpan[];
}

export interface TreeCache {
  nodes: TreeNode[];
  misc: BucketSpan[];
}

export interface DocumentRecord {
  id: string;
  title: string;
  updatedAt: string;
  bodyText: string;
  bodyTreeCacheJson: string;
}

export interface DocumentSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface SnapshotRecord {
  docId: string;
  ts: string;
  bodyText: string;
}

export interface SessionState {
  docId: string | null;
  cursorOffset: number;
}

export interface ProfilePayload {
  version: 1;
  documents: DocumentRecord[];
  settings: Record<string, unknown>;
  snapshots: SnapshotRecord[];
}

export interface AppState {
  day: string;
  activeProfile: ProfileId;
  lockedMessage: string;
}

export interface SearchResult {
  query: string;
  hits: number[];
}